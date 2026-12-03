import { request } from '@playwright/test'
import {
  exigirBackendDePruebas,
  exigirEntornoDePruebasVerificado,
  valorEfectivo,
} from '../lib/backend-de-pruebas'

/**
 * Pide /login una vez antes de que corra la primera prueba.
 *
 * `next dev` compila cada ruta la PRIMERA vez que alguien la pide, y en esta app
 * eso puede pasar del minuto. Sin este calentamiento la primera prueba se come la
 * compilación y falla por eso, no por la pantalla: con el servidor frío fallaban
 * las tres y con el ya caliente pasaban las tres, sobre el mismo código.
 *
 * Se ignora cualquier fallo a propósito: si la app no arranca, que lo diga la
 * prueba con su mensaje y su captura, no este archivo.
 */
export default async function calentar() {
  /*
   * Antes de nada: que el backend configurado no sea el de produccion.
   *
   * `lib/api/baseUrl.ts` cae al backend publico cuando falta
   * `NEXT_PUBLIC_BASE_URL` y `NODE_ENV` es `production`, que es justo como hay
   * que correr las pruebas de PWA. Y estas pruebas entran con los siete roles
   * a la vez y registran pagos. Ver `lib/backend-de-pruebas.ts`.
   */
  exigirBackendDePruebas()

  /*
   * Y la segunda llave: que el backend DIGA que es de pruebas.
   *
   * La comprobación de arriba mira cómo está escrita la URL, y eso no dice
   * nada de la base que hay detrás. Esta le pregunta a `/health`, y sin un
   * `CREDISUR_ENTORNO=pruebas` declarado a mano no deja correr nada. Va aquí y
   * no en la configuración de Playwright porque hay que esperar una respuesta,
   * y la configuración se carga sin poder esperar a nada.
   */
  const api =
    valorEfectivo('NEXT_PUBLIC_BASE_URL')?.valor ?? 'http://127.0.0.1:3001'
  const paraElHealth = await request.newContext()
  try {
    await exigirEntornoDePruebasVerificado(api, async (url) => {
      // En Playwright `ok` es un metodo; la guarda vive en `lib/` y no conoce
      // Playwright, asi que la adaptacion va aqui, que es donde se cruzan.
      const respuesta = await paraElHealth.get(url, { timeout: 30_000 })
      return { ok: respuesta.ok(), json: () => respuesta.json() }
    })
  } finally {
    await paraElHealth.dispose()
  }

  const base = process.env.E2E_BASE_URL || `http://localhost:${process.env.E2E_PUERTO || 3000}`
  const contexto = await request.newContext({ baseURL: base })
  try {
    await contexto.get('/login', { timeout: 180_000 })
  } catch {
    // Silencio deliberado: ver el comentario de arriba.
  } finally {
    await contexto.dispose()
  }
}
