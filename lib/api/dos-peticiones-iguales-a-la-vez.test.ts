/**
 * Dos GET iguales a la vez se sirven con UNA sola petición.
 *
 * ── Lo medido ───────────────────────────────────────────────────────────────
 *
 * El 09-12-2026, en el navegador y con una compilación de producción: el
 * arranque en frío de la jornada del cobrador hacía 25 peticiones al API y
 * cinco endpoints se pedían dos veces en menos de dos segundos, entre ellos
 * `/clients` y `/loans`, que son las dos respuestas más grandes del sistema.
 * La pantalla pide sus datos mientras `downloadAll` baja la copia local.
 *
 * El cache no lo evitaba: es asíncrono y las dos peticiones lo fallan antes de
 * que la primera guarde nada.
 *
 * ── Comprobada al revés ─────────────────────────────────────────────────────
 *
 * Quitando el `Map` de peticiones en vuelo de `api.ts`, la primera prueba de
 * aquí falla con 2 llamadas donde espera 1.
 *
 * Nota de mecánica: `apiRequest` consulta el cache ANTES de salir a la red, y
 * eso son microtareas; por eso cada aserción espera un turno del bucle de
 * eventos (`dejarCorrer`) antes de contar.
 */
type Peticion = { method?: string; url?: string }

const peticiones: Peticion[] = []
const pendientes: Array<{
  resolver: (valor: unknown) => void
  rechazar: (motivo: unknown) => void
}> = []

jest.mock('./apiClient', () => ({
  apiClient: {
    request: jest.fn((config: Peticion) => {
      peticiones.push({ method: config.method, url: config.url })
      return new Promise((resolve, reject) => {
        pendientes.push({
          resolver: (valor) => resolve({ data: valor }),
          rechazar: reject,
        })
      })
    }),
  },
}))

jest.mock('./apiCache', () => ({
  getCacheKey: (metodo: string, url: string, params?: unknown) =>
    `${metodo}:${url}:${JSON.stringify(params ?? null)}`,
  getCached: async () => null,
  setCache: async () => undefined,
  invalidateCache: async () => undefined,
}))

import { apiRequest } from './api'

const dejarCorrer = () => new Promise((r) => setTimeout(r, 0))

/** Resuelve todas las peticiones que el doble dejó pendientes. */
const responderATodas = (valor: unknown = []) => {
  while (pendientes.length > 0) pendientes.shift()?.resolver(valor)
}

beforeEach(() => {
  peticiones.length = 0
  pendientes.length = 0
})

describe('dos peticiones iguales a la vez', () => {
  it('dos GET al mismo endpoint en el aire hacen UNA llamada, y las dos reciben el dato', async () => {
    const a = apiRequest<{ ok: number }>('GET', '/clients')
    const b = apiRequest<{ ok: number }>('GET', '/clients')
    await dejarCorrer()

    expect(peticiones).toHaveLength(1)

    responderATodas({ ok: 1 })
    await expect(a).resolves.toEqual({ ok: 1 })
    await expect(b).resolves.toEqual({ ok: 1 })
  })

  it('un `cacheTTL: 0` se une a la petición en curso: es más fresca que cualquier cache', async () => {
    const a = apiRequest('GET', '/loans')
    const b = apiRequest('GET', '/loans', undefined, { cacheTTL: 0 })
    await dejarCorrer()

    expect(peticiones).toHaveLength(1)
    responderATodas()
    await Promise.all([a, b])
  })

  it('terminada la petición, la siguiente vuelve a pedir: no se guarda nada', async () => {
    const a = apiRequest('GET', '/routes')
    await dejarCorrer()
    responderATodas()
    await a

    const b = apiRequest('GET', '/routes')
    await dejarCorrer()
    expect(peticiones).toHaveLength(2)
    responderATodas()
    await b
  })

  it('endpoints distintos no se comparten', async () => {
    const a = apiRequest('GET', '/clients')
    const b = apiRequest('GET', '/loans')
    await dejarCorrer()

    expect(peticiones).toHaveLength(2)
    responderATodas()
    await Promise.all([a, b])
  })

  it('los mismos parámetros se comparten y unos distintos NO', async () => {
    const a = apiRequest('GET', '/clients', undefined, { params: { page: 1 } })
    const b = apiRequest('GET', '/clients', undefined, { params: { page: 1 } })
    await dejarCorrer()
    expect(peticiones).toHaveLength(1)

    const c = apiRequest('GET', '/clients', undefined, { params: { page: 2 } })
    await dejarCorrer()
    expect(peticiones).toHaveLength(2)

    responderATodas()
    await Promise.all([a, b, c])
  })

  it('un POST repetido llega dos veces: de no cobrar dos veces se encarga el backend', async () => {
    const a = apiRequest('POST', '/payments', { monto: 1 })
    const b = apiRequest('POST', '/payments', { monto: 1 })
    await dejarCorrer()

    expect(peticiones).toHaveLength(2)
    responderATodas({})
    await Promise.all([a, b])
  })

  it('una petición con su propio `signal` no se comparte', async () => {
    const control = new AbortController()
    const a = apiRequest('GET', '/clients', undefined, { signal: control.signal })
    const b = apiRequest('GET', '/clients')
    await dejarCorrer()

    expect(peticiones).toHaveLength(2)
    responderATodas()
    await Promise.all([a, b])
  })

  it('si la petición compartida falla, las dos reciben el fallo y la siguiente reintenta', async () => {
    const a = apiRequest('GET', '/clients')
    const b = apiRequest('GET', '/clients')
    await dejarCorrer()
    expect(peticiones).toHaveLength(1)

    pendientes.shift()?.rechazar({
      response: { status: 500, data: { message: 'boom' } },
    })

    await expect(a).rejects.toMatchObject({ statusCode: 500 })
    await expect(b).rejects.toMatchObject({ statusCode: 500 })

    // La clave quedó libre: el fallo no deja la petición pegada.
    const c = apiRequest('GET', '/clients')
    await dejarCorrer()
    expect(peticiones).toHaveLength(2)
    responderATodas()
    await c
  })
})
