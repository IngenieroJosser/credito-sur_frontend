import type { Page } from '@playwright/test'

/**
 * La cola local de operaciones sin senal, leida desde el navegador.
 *
 * Vive aqui y no dentro de una prueba porque ya hacen falta tres: el pago sin
 * senal, el de la jornada activada y el de varias pestanas. La base se llama
 * `creditsur-offline` y el almacen `offline-queue` -los nombres importan: con
 * otro nombre esto devuelve -1 y la prueba se queda sin medir nada-.
 */
export type ConteoDeCola = {
  total: number
  pendientes: number
  completadas: number
  fallidas: number
}

const VACIO: ConteoDeCola = { total: -1, pendientes: -1, completadas: -1, fallidas: -1 }

const leer = (page: Page): Promise<ConteoDeCola> =>
  page.evaluate(
    () =>
      new Promise<{
        total: number
        pendientes: number
        completadas: number
        fallidas: number
      }>((resolver) => {
        const fallo = { total: -1, pendientes: -1, completadas: -1, fallidas: -1 }
        const pedido = indexedDB.open('creditsur-offline')
        pedido.onerror = () => resolver(fallo)
        pedido.onsuccess = () => {
          try {
            const tx = pedido.result.transaction('offline-queue', 'readonly')
            const todo = tx.objectStore('offline-queue').getAll()
            todo.onsuccess = () => {
              const filas = todo.result as { status?: string }[]
              resolver({
                total: filas.length,
                pendientes: filas.filter(
                  (f) => f.status === 'pending' || f.status === 'syncing',
                ).length,
                completadas: filas.filter((f) => f.status === 'completed').length,
                fallidas: filas.filter((f) => f.status === 'failed').length,
              })
            }
            todo.onerror = () => resolver(fallo)
          } catch {
            resolver(fallo)
          }
        }
      }),
  )

/**
 * Cuantas operaciones hay en la cola, por estado.
 *
 * La pantalla navega al guardar, y eso destruye el contexto a mitad de la
 * lectura. No es un fallo: se reintenta una vez asentada.
 */
export const contarCola = async (page: Page): Promise<ConteoDeCola> =>
  leer(page).catch(async () => {
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    return leer(page).catch(() => VACIO)
  })
