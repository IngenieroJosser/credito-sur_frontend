import { syncManager } from '@/lib/offline/syncManager'
import { act, renderHook } from '@testing-library/react'
import { useOffline } from '@/hooks/useOffline'
import { checkRealConnectivity, checkRealConnectivityForce } from '@/lib/offline/connectivity'
import { offlineQueue } from '@/lib/offline/offlineQueue'
import { apiClient } from '@/lib/api/apiClient'
import type { OfflineQueueItem } from '@/lib/offline/offlineDb'

/**
 * El candado contra el doble envio no puede bloquear un reintento legitimo.
 *
 * -- Por que existe --------------------------------------------------------
 *
 * Medido el 09-12-2026 con el E2E del pago sin senal: un clic del cobrador
 * producia DOS POST /payments, porque `processQueue` no tenia guarda de
 * reentrada y tiene tres llamadores -el efecto de reconexion y el sondeo de
 * `use-auto-sync`, mas `useOffline`-. El dinero no se duplicaba, pero el 409
 * de la guarda del servidor quedaba como conflicto PENDIENTE falso.
 *
 * Al poner el candado aparece el riesgo contrario, y es el que de verdad
 * cuesta dinero: que una operacion que FALLO por red no se vuelva a intentar
 * nunca y el pago del cobrador se quede sin subir. Esta prueba fija las dos
 * mitades a la vez:
 *
 *   1. dos llamadas SIMULTANEAS mandan UNA sola peticion;
 *   2. una operacion fallida SI se reintenta en la llamada siguiente;
 *   3. el reintento lleva la MISMA clave de idempotencia, que es lo que hace
 *      que un reintento legitimo no cobre dos veces.
 *
 * La garantia que se persigue no es «una sola peticion HTTP», es «un solo
 * efecto financiero por operacion logica».
 */

jest.mock('@/lib/offline/connectivity', () => ({
  checkRealConnectivity: jest.fn(),
  checkRealConnectivityForce: jest.fn(),
  setConnectivityResult: jest.fn(),
}))

jest.mock('@/lib/api/apiClient', () => ({
  apiClient: { request: jest.fn() },
}))

jest.mock('@/lib/offline/offlineQueue', () => ({
  offlineQueue: {
    getPending: jest.fn(),
    getFailed: jest.fn(),
    updateStatus: jest.fn(),
    remove: jest.fn(),
    countPending: jest.fn(async () => 0),
    countFailed: jest.fn(async () => 0),
    countSyncing: jest.fn(async () => 0),
    countCompleted: jest.fn(async () => 0),
  },
}))

jest.mock('@/lib/offline/offlineAnalytics', () => ({
  trackOfflineEvent: jest.fn(async () => {}),
}))

const pedir = apiClient.request as jest.Mock
const cola = offlineQueue as unknown as {
  getPending: jest.Mock
  getFailed: jest.Mock
  updateStatus: jest.Mock
  remove: jest.Mock
}

/** Un token cuyo `sub` es el usuario: `getCurrentUserId` lo lee del payload. */
function tokenDe(usuarioId: string): string {
  const payload = Buffer.from(JSON.stringify({ sub: usuarioId })).toString(
    'base64url',
  )
  return `cabecera.${payload}.firma`
}

const USUARIO = 'u-cobrador'
const CLAVE = 'idem-0001'

function pagoEnCola(sobre: Partial<OfflineQueueItem> = {}): OfflineQueueItem {
  return {
    id: 'op-1',
    type: 'pago',
    endpoint: '/payments',
    method: 'POST',
    data: { montoTotal: 30000, idempotencyKey: CLAVE },
    description: 'Pago de prueba',
    createdAt: new Date().toISOString(),
    status: 'pending',
    retries: 0,
    priority: 'high',
    userId: USUARIO,
    ...sobre,
  }
}

/** La clave de idempotencia que viajo en cada peticion, en orden. */
function clavesEnviadas(): unknown[] {
  return pedir.mock.calls.map(
    ([args]) => (args?.data as { idempotencyKey?: unknown })?.idempotencyKey,
  )
}

describe('el candado de subida no bloquea reintentos legitimos', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.setItem('token', tokenDe(USUARIO))
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      configurable: true,
    })
    cola.getPending.mockResolvedValue([])
    cola.getFailed.mockResolvedValue([])
    cola.updateStatus.mockResolvedValue(undefined)
    cola.remove.mockResolvedValue(undefined)
  })

  it('recupera un cliente sin evento online y reintenta solo hasta que se confirma', async () => {
    jest.useFakeTimers()
    const cliente = pagoEnCola({
      type: 'cliente_create', endpoint: '/clients', tempId: 'temp-1',
      data: { nombres: 'Ana', idempotencyKey: CLAVE },
    })
    jest.mocked(checkRealConnectivity).mockResolvedValueOnce(false).mockResolvedValue(true)
    jest.mocked(offlineQueue.countPending).mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValue(0)
    cola.getPending.mockResolvedValueOnce([cliente]).mockResolvedValue([])
    pedir.mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce({ data: { id: 'cliente-real' } })
    const vista = renderHook(() => useOffline())
    const avanzar = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
    try {
      await avanzar(0)
      expect(pedir).not.toHaveBeenCalled()
      await avanzar(30000)
      expect(cola.updateStatus).toHaveBeenCalledWith(cliente.id, 'failed', 'Sin conexión', 1)
      cola.getFailed.mockResolvedValue([{ ...cliente, status: 'failed', retries: 1 }])
      await avanzar(30000)
      expect(cola.updateStatus).toHaveBeenCalledWith(cliente.id, 'completed')
      cola.getFailed.mockResolvedValue([])
      await avanzar(30000)
      expect(clavesEnviadas()).toEqual([CLAVE, CLAVE])
      expect(pedir.mock.calls.map(([args]) => args.url)).toEqual(['/clients', '/clients'])
    } finally {
      vista.unmount()
      jest.useRealTimers()
    }
  })

  it('al volver la red comprueba la conexión sin caché y respeta el límite de reintentos', async () => {
    jest.mocked(checkRealConnectivity).mockResolvedValue(false)
    jest.mocked(checkRealConnectivityForce).mockResolvedValue(true)
    cola.getFailed.mockResolvedValue([pagoEnCola({ status: 'failed', retries: 3 })])
    const vista = renderHook(() => useOffline())
    try {
      await act(async () => { window.dispatchEvent(new Event('offline')) })
      await act(async () => { window.dispatchEvent(new Event('online')) })
      expect(checkRealConnectivityForce).toHaveBeenCalledTimes(1)
      expect(pedir).not.toHaveBeenCalled()
      expect(vista.result.current.failedOps).toBe(1)
      cola.getFailed.mockResolvedValue([pagoEnCola({ status: 'failed', retries: 1 })])
      pedir.mockResolvedValue({ data: { id: 'pago-real' } })
      await act(async () => { window.dispatchEvent(new Event('online')) })
      expect(pedir).toHaveBeenCalledTimes(1)
    } finally {
      vista.unmount()
    }
  })

  it('dos llamadas simultaneas mandan UNA sola peticion', async () => {
    cola.getPending.mockResolvedValue([pagoEnCola()])
    // Una respuesta que tarda: sin eso las dos llamadas no se solapan y la
    // prueba pasaria sin ejercitar el candado.
    pedir.mockImplementation(
      () =>
        new Promise((listo) =>
          setTimeout(() => listo({ data: { id: 'pago-real' } }), 30),
        ),
    )

    const [a, b] = await Promise.all([
      syncManager.processQueue(),
      syncManager.processQueue(),
    ])

    expect(pedir).toHaveBeenCalledTimes(1)
    // La segunda llamada no se queda sin respuesta: recibe la de la primera.
    expect(b).toBe(a)
    expect(a.succeeded).toBe(1)
  })

  it('una operacion fallida SI se reintenta en la llamada siguiente', async () => {
    /*
     * El caso que el candado podria haber roto. La operacion fallo por red
     * -sin `status`, que es como se ve un corte- asi que sigue en la cola como
     * `failed` con un reintento gastado, y la proxima subida debe mandarla.
     */
    cola.getPending.mockResolvedValue([])
    cola.getFailed.mockResolvedValue([
      pagoEnCola({ status: 'failed', retries: 1 }),
    ])
    pedir.mockResolvedValue({ data: { id: 'pago-real' } })

    const r = await syncManager.processQueue()

    expect(pedir).toHaveBeenCalledTimes(1)
    expect(r.succeeded).toBe(1)
  })

  it('el reintento lleva la MISMA clave de idempotencia', async () => {
    /*
     * Lo que impide el doble cobro cuando el reintento SI es necesario: la
     * respuesta se perdio, el pago quizas ya esta persistido, y la clave
     * repetida hace que el servidor lo reconozca en vez de cobrarlo otra vez.
     */
    cola.getPending.mockResolvedValue([pagoEnCola()])
    pedir.mockRejectedValueOnce(new Error('Network Error'))
    await syncManager.processQueue()

    cola.getPending.mockResolvedValue([])
    cola.getFailed.mockResolvedValue([
      pagoEnCola({ status: 'failed', retries: 1 }),
    ])
    pedir.mockResolvedValue({ data: { id: 'pago-real' } })
    await syncManager.processQueue()

    expect(pedir).toHaveBeenCalledTimes(2)
    expect(clavesEnviadas()).toEqual([CLAVE, CLAVE])
  })

  it('tras una subida, la siguiente vuelve a entrar (el candado se suelta)', async () => {
    cola.getPending.mockResolvedValue([pagoEnCola()])
    pedir.mockResolvedValue({ data: { id: 'pago-real' } })

    await syncManager.processQueue()
    await syncManager.processQueue()

    expect(pedir).toHaveBeenCalledTimes(2)
  })

  it('sin red no manda nada y no gasta reintentos', async () => {
    Object.defineProperty(navigator, 'onLine', {
      value: false,
      configurable: true,
    })
    cola.getPending.mockResolvedValue([pagoEnCola()])

    const r = await syncManager.processQueue()

    expect(pedir).not.toHaveBeenCalled()
    expect(r.processed).toBe(0)
    expect(cola.updateStatus).not.toHaveBeenCalled()
  })
})
