import { expect, test } from '@playwright/test'
import { entrarComo } from './sesion'
import { valorEfectivo } from '../lib/backend-de-pruebas'
import {
  estadoDelCredito,
  montarEscenarioFinanciero,
  tokenDe,
  type EscenarioFinanciero,
} from './escenario-financiero'

/**
 * Un pago hecho sin señal se guarda y SUBE cuando vuelve la señal.
 *
 * ── Por qué existe ────────────────────────────────────────────────────────
 *
 * El dueño lo pidió con el caso vivido: nueve horas sin señal y sin luz. Ya
 * estaban probadas la copia local y el arranque en frío sin red; faltaba el
 * viaje de vuelta, que es el que de verdad decide si el dinero cobrado en la
 * calle llega a la cartera o se pierde.
 *
 * La prueba anterior de offline lo decía explícitamente: «Lo que NO comprueba
 * […]: que un pago hecho sin señal se sincronice al volver». Esta cubre eso.
 *
 * ── Lo que hace ───────────────────────────────────────────────────────────
 *
 * El camino real y completo, por la pantalla, sin tocar la cola a mano:
 *
 *   1. entra con señal y abre el cobro en la oficina de un cliente con
 *      crédito;
 *   2. corta la red y registra un pago;
 *   3. comprueba en IndexedDB que quedó UNA operación en cola —y que la
 *      pantalla lo dice, porque un cobrador que cree que el pago entró no
 *      vuelve a intentarlo—;
 *   4. devuelve la red y comprueba que la cola se vacía.
 *
 * Corre sobre `next build` + `next start`: en desarrollo el PWA está apagado.
 */
/*
 * Esta prueba ya NO cobra sobre un cliente con el id escrito a mano.
 *
 * Medido el 09-12-2026: pagaba una cuota en cada corrida, asi que gastaba su
 * propio fixture; a las veinte el credito quedo PAGADO con saldo 0 y empezo a
 * fallar con «element(s) not found» sobre el campo del importe, que parece un
 * fallo de la pantalla y no lo es. Ahora monta su propio cliente y su propio
 * credito -ver `escenario-financiero.ts`- y puede correr seguido sin agotar
 * nada ni depender del orden de las demas.
 */

/** Cuántas operaciones hay en la cola local, por estado. */
const contarCola = async (
  page: import('@playwright/test').Page,
): Promise<{
  total: number
  pendientes: number
  completadas: number
  fallidas: number
}> =>
  // La pantalla navega al guardar, y eso destruye el contexto a mitad de la
  // lectura. No es un fallo: se reintenta una vez ya asentada.
  page.evaluate(
    () =>
      new Promise<{
  total: number
  pendientes: number
  completadas: number
  fallidas: number
}>((resolve) => {
        const req = indexedDB.open('creditsur-offline')
        req.onerror = () => resolve({ total: -1, pendientes: -1, completadas: -1, fallidas: -1 })
        req.onsuccess = () => {
          try {
            const db = req.result
            const tx = db.transaction('offline-queue', 'readonly')
            const todo = tx.objectStore('offline-queue').getAll()
            todo.onsuccess = () => {
              const filas = todo.result as { status?: string }[]
              resolve({
                total: filas.length,
                pendientes: filas.filter(
                  (f) => f.status === 'pending' || f.status === 'syncing',
                ).length,
                completadas: filas.filter((f) => f.status === 'completed')
                  .length,
                fallidas: filas.filter((f) => f.status === 'failed').length,
              })
            }
            todo.onerror = () => resolve({ total: -1, pendientes: -1, completadas: -1, fallidas: -1 })
          } catch {
            resolve({ total: -1, pendientes: -1, completadas: -1, fallidas: -1 })
          }
        }
      }),
  ).catch(async () => {
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    return page
      .evaluate(
        () =>
          new Promise<{
  total: number
  pendientes: number
  completadas: number
  fallidas: number
}>((resolve) => {
            const req = indexedDB.open('creditsur-offline')
            req.onerror = () => resolve({ total: -1, pendientes: -1, completadas: -1, fallidas: -1 })
            req.onsuccess = () => {
              try {
                const tx = req.result.transaction('offline-queue', 'readonly')
                const todo = tx.objectStore('offline-queue').getAll()
                todo.onsuccess = () => {
                  const filas = todo.result as { status?: string }[]
                  resolve({
                    total: filas.length,
                    pendientes: filas.filter(
                      (f) => f.status === 'pending' || f.status === 'syncing',
                    ).length,
                    completadas: filas.filter(
                      (f) => f.status === 'completed',
                    ).length,
                    fallidas: filas.filter((f) => f.status === 'failed')
                      .length,
                  })
                }
                todo.onerror = () => resolve({ total: -1, pendientes: -1, completadas: -1, fallidas: -1 })
              } catch {
                resolve({ total: -1, pendientes: -1, completadas: -1, fallidas: -1 })
              }
            }
          }),
      )
      .catch(() => ({ total: -1, pendientes: -1, completadas: -1, fallidas: -1 }))
  })

/**
 * Cuantos conflictos de sincronizacion tiene registrados el BACKEND.
 *
 * Esta es la senal que de verdad separa «el pago subio» de «el pago se
 * rechazo», y esta medida: `syncManager` trata un 400/403/404/409 como fallo
 * definitivo, lo manda a POST /sync-conflicts/report-failed con el payload
 * entero y SOLO entonces lo borra de la cola local. Asi que un pago rechazado
 * deja la cola igual de limpia que uno aceptado, pero suma una fila aqui.
 *
 * Se lee por la API y no por la base para no meter un segundo cliente de
 * Postgres en la suite. El rol de la prueba (SUPER_ADMINISTRADOR) puede verla.
 */
const contarConflictos = async (
  page: import('@playwright/test').Page,
): Promise<number> => {
  const api = valorEfectivo('NEXT_PUBLIC_BASE_URL')?.valor
  if (!api) return -1
  return page.evaluate(async (base) => {
    try {
      const token = localStorage.getItem('token')
      const r = await fetch(`${base}/api-credisur/sync-conflicts`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!r.ok) return -1
      const cuerpo = (await r.json()) as unknown
      const filas = Array.isArray(cuerpo)
        ? cuerpo
        : ((cuerpo as { data?: unknown[] })?.data ?? [])
      return Array.isArray(filas) ? filas.length : -1
    } catch {
      return -1
    }
  }, api)
}

test.describe('Sin señal', () => {
  let escenario: EscenarioFinanciero | null = null
  let motivoSinEscenario = 'todavia no se intento'
  let token = ''

  test.beforeEach(async ({ playwright }) => {
    /*
     * Uno nuevo por prueba, no por archivo: lo que esta prueba hace es GASTAR
     * una cuota, asi que compartirlo entre corridas devolveria el problema que
     * se acaba de arreglar.
     */
    const pedir = await playwright.request.newContext()
    token = await tokenDe(pedir)
    const r = await montarEscenarioFinanciero(pedir, token, {
      etiqueta: 'PagoSinSenal',
    })
    escenario = r.escenario
    motivoSinEscenario = r.motivo
    await pedir.dispose()
    // En voz alta: una prueba que se salta sin decir por que es un agujero
    // silencioso, y aqui el agujero seria «el dinero sin senal no se probo».
    console.log(
      escenario
        ? `[pago-sin-senal] escenario listo: cliente ${escenario.clienteId}, credito ${escenario.prestamoId}, cuota ${escenario.valorCuota}, saldo ${escenario.saldoInicial}`
        : `[pago-sin-senal] SIN ESCENARIO -> ${motivoSinEscenario}`,
    )
  })

  test('un pago hecho sin red queda en cola y sube al volver', async ({
    page,
    context,
    playwright,
  }) => {
    test.setTimeout(6 * 60_000)

    // Precondicion, comprobada y no supuesta.
    expect(
      escenario,
      `sin escenario financiero no se mide nada: ${motivoSinEscenario}`,
    ).not.toBeNull()
    const esc = escenario as EscenarioFinanciero

    // ── 1. Con señal ────────────────────────────────────────────────────
    await entrarComo(page, 'SUPER_ADMINISTRADOR')
    await page.goto(`/pagos/registrar/${esc.clienteId}`, {
      timeout: 60_000,
    })

    /*
     * El campo por su etiqueta, y NO `locator('input').first()`.
     *
     * Esta prueba se escribio el 26-11-2026 y entonces el primer `input` de la
     * pantalla era el del importe. El 04-12-2026 entro el abono libre
     * (74f0aed0): ahora hay un selector Pago/Abono delante, y en modo PAGO el
     * importe va READONLY con la cuota del credito, a proposito -el pago cubre
     * la cuota; el abono es el importe libre-. Con el locator viejo la prueba
     * fallaba con «element is not editable» por mirar otro campo, no porque la
     * pantalla se hubiera roto.
     */
    const campoMonto = page.getByRole('textbox', {
      name: /monto recibido/i,
    })
    await expect(campoMonto).toBeVisible({ timeout: 45_000 })
    // En modo PAGO el importe lo pone la pantalla: si llega vacio, no hay
    // credito cargado y lo que siga no mediria el camino offline.
    await expect(campoMonto).not.toHaveValue('', { timeout: 45_000 })

    const antes = await contarCola(page)
    const conflictosAntes = await contarConflictos(page)
    expect(
      conflictosAntes,
      'No se pudo leer /sync-conflicts: sin eso no se distingue un pago ' +
        'subido de uno rechazado',
    ).toBeGreaterThanOrEqual(0)
    expect(
      antes.total,
      'No se pudo leer la cola local: sin eso la prueba no mide nada',
    ).toBeGreaterThanOrEqual(0)

    // ── 2. Sin señal: cobrar ────────────────────────────────────────────
    await context.setOffline(true)

    /*
     * No se teclea importe: en modo PAGO es la cuota del credito y el campo
     * esta bloqueado. Se cobra lo que la pantalla ya propone, que es
     * exactamente lo que hace el cobrador en la calle.
     */
    const guardar = page
      .getByRole('button', { name: /registrar|guardar|confirmar/i })
      .first()
    await expect(guardar).toBeEnabled({ timeout: 20_000 })
    await guardar.click()

    // ── 3. Quedó en cola, y la pantalla lo dice ─────────────────────────
    await expect
      .poll(async () => (await contarCola(page)).total, { timeout: 45_000 })
      .toBeGreaterThan(antes.total)

    /*
     * Que lo DIGA importa tanto como que lo guarde: un cobrador que cree que
     * el pago entró no vuelve a intentarlo, y el dinero se queda sin
     * registrar.
     */
    await expect(
      page.getByText(/sin conexión|sin conexion|se sincroniz|en cola/i).first(),
    ).toBeVisible({ timeout: 30_000 })

    // ── 4. Vuelve la señal: la cola se vacía ────────────────────────────
    await context.setOffline(false)
    /*
     * La pantalla navega tras guardar, asi que puede estar cambiando de
     * contexto justo aqui. Se espera a que se asiente y el aviso de `online`
     * se manda sin exigir que llegue: el navegador lo dispara por su cuenta
     * al recuperar la red, y el sondeo de 30 s tambien lo acabaria viendo.
     */
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    await page
      .evaluate(() => window.dispatchEvent(new Event('online')))
      .catch(() => {})

    await expect
      .poll(async () => (await contarCola(page)).pendientes, {
        timeout: 120_000,
      })
      .toBe(0)

    /*
     * ── «Sin pendientes» NO significa que el dinero llegara ─────────────
     *
     * Medido el 09-12-2026: esta prueba daba «1 passed» mientras el backend
     * respondia 400 dos veces y en la base no habia NI UN pago. La cola tiene
     * cuatro estados -pending, syncing, completed, failed- y mirar solo los
     * dos primeros deja pasar el caso peor: la operacion que el servidor
     * RECHAZA sale de «pendiente» igual que la que sube bien.
     *
     * Lo que si separa los dos casos, medido leyendo `syncManager`: al subir
     * bien se marca `completed` y se BORRA de la cola tres segundos despues;
     * al fallar se queda con `failed` y ahi sigue. Entonces:
     *
     *   subio  -> la fila desaparece y el total vuelve al de partida
     *   fallo  -> la fila se queda, fallidas >= 1 y el total no baja
     *
     * No se comprueba `completed` directamente a proposito: vive tres
     * segundos y cualquier aserccion sobre el seria una carrera.
     */
    await expect
      .poll(async () => (await contarCola(page)).total, { timeout: 30_000 })
      .toBe(antes.total)

    const cola = await contarCola(page)
    expect(
      cola.fallidas,
      'Una operacion quedo en «failed»: el cobrador cobro y el sistema no ' +
        'tiene el pago. Que no haya pendientes no basta como prueba.',
    ).toBe(0)

    /*
     * Y la comprobacion que de verdad cierra el agujero: el backend no
     * registro ningun conflicto nuevo. Si hubiera rechazado el pago, la cola
     * local se veria igual de limpia -se borra tras reportar- pero aqui habria
     * una fila mas con el payload del pago y su codigo de estado.
     *
     * Comprobado al reves el 09-12-2026 borrando la cuenta contable 1.2.1.E,
     * con la que el backend responde 400: sin esta linea la prueba pasaba con
     * el pago rechazado y cero pagos en la base.
     */
    await expect
      .poll(async () => await contarConflictos(page), { timeout: 30_000 })
      .toBe(conflictosAntes)

    /*
     * ── Y el dinero, en el credito ──────────────────────────────────────
     *
     * La comprobacion que cierra el asunto de verdad: el saldo del credito
     * BAJO exactamente una cuota, y una sola cuota quedo PAGADA. Se mide por
     * la API contra el credito que esta prueba creo, asi que no la puede
     * contaminar ninguna otra.
     *
     * Esto tambien vigila el doble envio por el otro lado: si llegaran dos
     * pagos buenos, el saldo bajaria dos cuotas y esto fallaria.
     */
    const pedir = await playwright.request.newContext()
    const despues = await estadoDelCredito(pedir, token, esc.prestamoId)
    await pedir.dispose()

    expect(
      esc.saldoInicial - despues.saldoPendiente,
      'El saldo del credito no bajo exactamente una cuota',
    ).toBe(esc.valorCuota)
    expect(
      despues.cuotasPagadas,
      'Deberia haber exactamente UNA cuota pagada por este cobro',
    ).toBe(1)
  })
})
