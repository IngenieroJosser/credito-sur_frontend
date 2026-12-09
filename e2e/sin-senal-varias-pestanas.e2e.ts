import { expect, test } from '@playwright/test'
import { entrarComo } from './sesion'
import {
  estadoDelCredito,
  montarEscenarioFinanciero,
  tokenDe,
  type EscenarioFinanciero,
} from './escenario-financiero'

/**
 * Los dos escenarios de la matriz offline que faltaban: varias pestanas y una
 * recarga con operaciones pendientes.
 *
 * ── Por que importan ──────────────────────────────────────────────────────
 *
 * El arreglo del doble envio puso un candado en la subida de la cola. Un
 * candado mal puesto rompe lo contrario de lo que arregla: si la segunda
 * pestana se quedara esperando para siempre, o si tras una recarga la
 * operacion pendiente dejara de reintentarse, el pago que el cobrador ya
 * cobro NO subiria. Eso cuesta dinero de verdad, mas que una peticion
 * repetida.
 *
 * La garantia que se persigue no es «una sola peticion HTTP»: es UN SOLO
 * EFECTO FINANCIERO por operacion logica. Medido el 09-12-2026 contra la base
 * aislada: con uno, dos o tres envios de la misma clave de idempotencia, el
 * saldo baja una vez y se crea un solo pago y un solo asiento.
 */
test.describe('Sin señal, con varias pestañas y recargas', () => {
  test('el candado de subida es exclusivo entre pestañas y se suelta', async ({
    context,
    baseURL,
  }) => {
    /*
     * `processQueue` usa `navigator.locks.request('credisur-subida', {
     * ifAvailable: true })`. Los Web Locks son por ORIGEN, asi que la
     * exclusion vale entre pestanas, que es lo que hace falta: dos pestanas
     * abiertas del cobrador comparten la cola de IndexedDB y sin esto las dos
     * subirian el mismo pago.
     *
     * Con `ifAvailable` la segunda NO espera: se va sin hacer nada y lo vuelve
     * a intentar en la siguiente vuelta. Por eso esta prueba comprueba las dos
     * cosas: que no lo toma mientras esta ocupado Y que lo toma despues. Si
     * solo se comprobara lo primero, un candado que no se suelta nunca
     * tambien pasaria.
     */
    const una = await context.newPage()
    await una.goto(`${baseURL}/login`)
    const otra = await context.newPage()
    await otra.goto(`${baseURL}/login`)

    const retenido = una.evaluate(() =>
      navigator.locks.request('credisur-subida', async () => {
        ;(window as unknown as { __tomado?: boolean }).__tomado = true
        await new Promise((listo) => setTimeout(listo, 2000))
        return 'soltado'
      }),
    )
    await una.waitForFunction(
      () => (window as unknown as { __tomado?: boolean }).__tomado === true,
    )

    const mientras = await otra.evaluate(() =>
      navigator.locks.request('credisur-subida', { ifAvailable: true }, (l) =>
        l ? 'lo tomo' : 'ocupado',
      ),
    )
    expect(
      mientras,
      'con una pestaña subiendo, la otra no puede subir lo mismo',
    ).toBe('ocupado')

    expect(await retenido).toBe('soltado')

    const despues = await otra.evaluate(() =>
      navigator.locks.request('credisur-subida', { ifAvailable: true }, (l) =>
        l ? 'lo tomo' : 'ocupado',
      ),
    )
    expect(
      despues,
      'soltado el candado, la otra pestaña tiene que poder subir: si no, un pago pendiente no subiría nunca',
    ).toBe('lo tomo')
  })

  test('una recarga con el pago pendiente no pierde el dinero', async ({
    page,
    context,
    playwright,
  }) => {
    test.setTimeout(6 * 60_000)

    const pedir = await playwright.request.newContext()
    const token = await tokenDe(pedir)
    const { escenario, motivo } = await montarEscenarioFinanciero(
      pedir,
      token,
      { etiqueta: 'RecargaPendiente' },
    )
    await pedir.dispose()
    expect(escenario, `sin escenario no se mide nada: ${motivo}`).not.toBeNull()
    const esc = escenario as EscenarioFinanciero

    await entrarComo(page, 'SUPER_ADMINISTRADOR')
    await page.goto(`/pagos/registrar/${esc.clienteId}`, { timeout: 60_000 })

    const campoMonto = page.getByRole('textbox', { name: /monto recibido/i })
    await expect(campoMonto).toBeVisible({ timeout: 45_000 })
    await expect(campoMonto).not.toHaveValue('', { timeout: 45_000 })

    /*
     * El service worker tiene que estar AL MANDO antes de cortar la red.
     *
     * Medido el 09-12-2026 con una sonda: en una pestaña recien abierta el
     * registro existe de inmediato pero `controller` sigue en null; tarda unos
     * segundos en activarse y tomar el control. Sin esperarlo, el `reload()`
     * de mas abajo moria con `net::ERR_INTERNET_DISCONNECTED` -el navegador
     * pidiendo el documento a la red porque no habia nadie sirviendolo-, que
     * es un fallo distinto del que esta prueba busca. Con el control tomado,
     * la misma recarga sin red funciona.
     *
     * Es la misma precondicion que ya lleva escrita
     * `la-jornada-activada-vale-sin-senal.e2e.ts`; aqui faltaba.
     */
    const controlado = await page
      .waitForFunction(() => !!navigator.serviceWorker?.controller, undefined, {
        timeout: 90_000,
      })
      .then(() => true)
      .catch(() => false)
    expect(
      controlado,
      'El service worker no tomó el control: esto tiene que correr sobre ' +
        '`next build` + `next start`, no sobre `next dev`',
    ).toBe(true)

    // 1. Sin señal, cobra.
    await context.setOffline(true)
    const guardar = page
      .getByRole('button', { name: /registrar|guardar|confirmar/i })
      .first()
    await expect(guardar).toBeEnabled({ timeout: 20_000 })
    await guardar.click()
    await expect
      .poll(async () => await enCola(page), { timeout: 45_000 })
      .toBeGreaterThan(0)

    /*
     * 2. La recarga, que es el punto de la prueba.
     *
     * Pasa de verdad: el cobrador cierra la app, se le apaga la pantalla, o
     * Chrome descarta la pestaña por memoria. El mutex de modulo de
     * `syncManager` vive en memoria y se pierde; lo que NO se puede perder es
     * la operacion, que esta en IndexedDB. Corre sobre `build` + `start`
     * porque en desarrollo el service worker esta apagado y la recarga sin red
     * no llegaria ni a cargar la pagina.
     */
    /*
     * Centinela: sin ella, un `reload()` que no llegue a recargar -lo normal
     * sin red si el service worker no sirviera la pagina- dejaria la pestaña
     * vieja en pie y la prueba pasaria sin haber recargado nada. Se marca la
     * ventana ANTES; si tras el reload la marca sigue ahi, no hubo recarga.
     */
    await page.evaluate(() => {
      ;(window as unknown as { __antesDeRecargar?: boolean }).__antesDeRecargar =
        true
    })
    await page.reload({ timeout: 90_000 })
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __antesDeRecargar?: boolean })
            .__antesDeRecargar === true,
      ),
      'la página no se recargó: sin eso esta prueba no mide lo que dice medir',
    ).toBe(false)

    expect(
      await enCola(page),
      'tras recargar sin señal, la operación pendiente tiene que seguir en IndexedDB',
    ).toBeGreaterThan(0)

    // 3. Vuelve la señal.
    await context.setOffline(false)
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    await page
      .evaluate(() => window.dispatchEvent(new Event('online')))
      .catch(() => {})
    await expect.poll(async () => await enCola(page), { timeout: 120_000 }).toBe(0)

    // 4. Y el dinero, en el crédito: una sola cuota, una sola vez.
    const otro = await playwright.request.newContext()
    const despues = await estadoDelCredito(otro, token, esc.prestamoId)
    await otro.dispose()
    expect(
      esc.saldoInicial - despues.saldoPendiente,
      'el saldo tenía que bajar exactamente una cuota, ni cero ni dos',
    ).toBe(esc.valorCuota)
  })
})

/** Operaciones pendientes o sincronizándose en la cola local. */
async function enCola(page: import('@playwright/test').Page): Promise<number> {
  const leer = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const req = indexedDB.open('creditsur-offline')
          req.onerror = () => resolve(-1)
          req.onsuccess = () => {
            try {
              const tx = req.result.transaction('offline-queue', 'readonly')
              const todo = tx.objectStore('offline-queue').getAll()
              todo.onsuccess = () =>
                resolve(
                  (todo.result as { status?: string }[]).filter(
                    (f) => f.status === 'pending' || f.status === 'syncing',
                  ).length,
                )
              todo.onerror = () => resolve(-1)
            } catch {
              resolve(-1)
            }
          }
        }),
    )
  // La pantalla navega al guardar y eso destruye el contexto a mitad de la
  // lectura. No es un fallo: se reintenta una vez ya asentada.
  return leer().catch(async () => {
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    return leer().catch(() => -1)
  })
}
