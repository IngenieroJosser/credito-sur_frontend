import { request } from '@playwright/test'
import { exigirBackendDePruebas } from '../lib/backend-de-pruebas'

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
