import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import {
  API,
  montarEscenarioFinanciero,
  tokenDe,
  type EscenarioFinanciero,
} from './escenario-financiero'
import { contarCola } from './cola-offline'
import { entrarComo, hayPantallaDeError } from './sesion'

/**
 * La jornada activada por la mañana sigue valiendo sin señal, en producción.
 *
 * `docs/cobrar-sin-senal-con-jornada-activada.md` describe la autorización
 * local de la jornada y dice expresamente qué quedaba pendiente: «el camino
 * completo —`build` + `start`, cortar la red de verdad y sincronizar después—
 * no está cubierto por esta tanda». Esto es ese camino.
 *
 * La prueba trae su propio control negativo, para no pasar por no mirar:
 * ANTES de activar la jornada el botón de Pago tiene que estar APAGADO. Si
 * saliera encendido, la aserción de después —que sigue encendido sin red— no
 * demostraría nada, porque estaría encendido siempre.
 */

const DE_LA_JORNADA = {
  etiqueta: 'JornadaSinSenal',
  monto: 400_000,
  cantidadCuotas: 10,
  frecuenciaPago: 'DIARIO' as const,
  diasAtras: 1,
}

/** La ruta del cobrador del seed, que es la que su pantalla va a abrir. */
async function rutaDelCobrador(pedir: APIRequestContext, tokenCobrador: string) {
  const r = await pedir.fetch(`${API}/routes`, {
    headers: { authorization: `Bearer ${tokenCobrador}` },
    failOnStatusCode: false,
  })
  const cuerpo = (await r.json().catch(() => null)) as unknown
  const lista = (
    Array.isArray(cuerpo)
      ? cuerpo
      : ((cuerpo as { data?: unknown[]; rutas?: unknown[] })?.data ??
        (cuerpo as { rutas?: unknown[] })?.rutas ??
        [])
  ) as { id?: string; nombre?: string }[]
  return lista[0]
}

/*
 * El boton de Pago DE NUESTRO CLIENTE, no el primero de la lista.
 *
 * Todas las pruebas cuelgan sus clientes de la misma ruta -el cobrador del
 * seed tiene una-, asi que en la jornada hay tarjetas de otros fixtures. Con
 * `.first()` se cobraba al cliente de otra prueba y el saldo del nuestro no se
 * movia: la prueba fallaba al final por mirar al sitio equivocado.
 */
function tarjetaDe(page: Page, etiqueta: string) {
  return page
    .locator('div')
    .filter({ has: page.getByRole('button', { name: `Ver detalle de ${etiqueta} Fixture` }) })
    .filter({ has: page.getByRole('button', { name: /^\s*Pago\s*$/ }) })
    .last()
}

function botonPago(page: Page, etiqueta = DE_LA_JORNADA.etiqueta) {
  return tarjetaDe(page, etiqueta).getByRole('button', { name: /^\s*Pago\s*$/ }).first()
}

test.describe('Cobrar sin señal con la jornada activada', () => {
  let escenario: EscenarioFinanciero | null = null
  let motivo = ''
  let tokenCobrador = ''
  let tokenAdmin = ''
  let rutaId = ''

  test.beforeAll(async ({ playwright }) => {
    const pedir = await playwright.request.newContext()
    tokenCobrador = await tokenDe(pedir, 'COBRADOR')
    tokenAdmin = await tokenDe(pedir, 'SUPER_ADMINISTRADOR')
    const ruta = await rutaDelCobrador(pedir, tokenCobrador)
    rutaId = String(ruta?.id ?? '')
    if (!rutaId) {
      motivo = 'el cobrador del seed no tiene ninguna ruta'
    } else {
      const montado = await montarEscenarioFinanciero(pedir, tokenAdmin, {
        ...DE_LA_JORNADA,
        rutaId,
      })
      escenario = montado.escenario
      motivo = montado.motivo
      if (escenario) {
        console.log(
          `[jornada] ruta ${rutaId} (${ruta?.nombre}), cliente ${escenario.clienteId}, ` +
            `credito ${escenario.prestamoId}, cuota ${escenario.valorCuota}, saldo ${escenario.saldoInicial}`,
        )
      }
    }
    await pedir.dispose()
  })

  test('la jornada activada con señal sigue dejando cobrar tras recargar sin red', async ({
    page,
    context,
    playwright,
  }) => {
    test.setTimeout(8 * 60_000)
    expect(escenario, `sin escenario no se mide nada: ${motivo}`).not.toBeNull()
    const esc = escenario as EscenarioFinanciero

    const pedir = await playwright.request.newContext()

    /*
     * ── 0. Control negativo: sin activar, el botón está apagado ─────────
     *
     * Solo se puede comprobar si la jornada NO está activada todavía, y la
     * activación es por día: una vez activada no hay endpoint para deshacerla.
     * Si ya estaba activada se dice y se sigue, en vez de afirmar algo que no
     * se midió.
     */
    const yaActivada = await pedir
      .fetch(`${API}/routes/${rutaId}/activacion-hoy`, {
        headers: { authorization: `Bearer ${tokenCobrador}` },
        failOnStatusCode: false,
      })
      .then(async (r) => (await r.json().catch(() => null)) as { activadaHoy?: boolean } | null)
      .then((c) => c?.activadaHoy === true)

    await entrarComo(page, 'COBRADOR')
    await page.goto('/cobranzas', { timeout: 90_000 })
    await expect(botonPago(page)).toBeVisible({ timeout: 90_000 })
    if (yaActivada) {
      console.log(
        '[jornada] la jornada ya estaba activada hoy: el control negativo no ' +
          'se pudo comprobar en esta corrida',
      )
    } else {
      await expect(
        botonPago(page),
        'Sin la jornada activada el botón de Pago tiene que estar apagado; si ' +
          'sale encendido, el resto de esta prueba no demuestra nada',
      ).toBeDisabled({ timeout: 30_000 })
    }

    /*
     * ── 1. Se activa la jornada, con señal ──────────────────────────────
     *
     * La activa la OFICINA, no el cobrador: medido contra el servidor, el
     * cobrador recibe 403 en `POST /routes/:id/activar-hoy`, y es correcto
     * porque el endpoint declara SUPERVISOR, COORDINADOR, ADMIN y
     * SUPER_ADMINISTRADOR. Eso es justamente lo que hace util la autorizacion
     * local: en la calle el cobrador no puede concedersela a si mismo.
     *
     * Y antes la caja de la ruta, porque sin ella `activacion-hoy` responde
     * 404 «Caja de ruta no encontrada» y la pantalla se queda bloqueada por
     * un motivo que no tiene nada que ver con los permisos.
     */
    await pedir.post(`${API}/accounting/cajas/ruta/${rutaId}/asegurar`, {
      headers: { authorization: `Bearer ${tokenAdmin}` },
      data: {},
      failOnStatusCode: false,
    })
    const activada = await pedir.post(`${API}/routes/${rutaId}/activar-hoy`, {
      headers: { authorization: `Bearer ${tokenAdmin}` },
      data: {},
      failOnStatusCode: false,
    })
    expect(
      [200, 201],
      `no se pudo activar la jornada (${activada.status()})`,
    ).toContain(activada.status())

    await page.reload({ timeout: 90_000 })
    await expect(botonPago(page)).toBeEnabled({ timeout: 90_000 })

    // El service worker tiene que estar al mando antes de cortar la red: sin
    // eso no hay nada offline y la recarga de abajo daría el error del
    // navegador, que es otro fallo distinto del que esta prueba busca.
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
    // La copia local de la ruta y sus créditos baja con la cartera: cuando
    // las tarjetas están en pantalla, la descarga ya terminó.
    await expect(
      page.getByRole('button', { name: /^Ver detalle de / }).first(),
    ).toBeVisible({ timeout: 60_000 })

    /*
     * Una recarga MAS, ya con el service worker al mando.
     *
     * La de arriba pudo correr antes de que el worker tomara el control, y
     * entonces su respuesta no entro a la cache: al recargar sin red el
     * navegador recibia el documento de reserva de next-pwa
     * (`document: '/contingencia'` en next.config.ts) en vez de la ruta, y la
     * prueba fallaba por la cache, no por la autorizacion. Pasa tras cada
     * `next build`, porque el worker es nuevo.
     */
    await page.reload({ timeout: 90_000 })
    await expect(botonPago(page)).toBeEnabled({ timeout: 90_000 })
    await expect(
      page.getByRole('button', { name: /^Ver detalle de / }).first(),
    ).toBeVisible({ timeout: 60_000 })

    const tarjetasConRed = await page
      .getByRole('button', { name: /^Ver detalle de / })
      .count()

    // ── 2. Sin red, y arranque en frío ──────────────────────────────────
    await context.setOffline(true)
    const respuesta = await page.reload({ timeout: 90_000 })
    expect(
      respuesta,
      'La recarga sin red no devolvió nada: el service worker no sirvió el documento',
    ).not.toBeNull()
    expect(await hayPantallaDeError(page)).toBe(false)

    // Esta es la aserción del documento: la autorización guardada por la
    // mañana sigue valiendo, así que el cobrador PUEDE cobrar.
    /*
     * Cualquier tarjeta sirve para esta afirmacion, y tiene que ser asi: sin
     * red la jornada no trae a todos los clientes -medido, 4 de ~15- y exigir
     * el nuestro haria fallar la prueba por un motivo que no es el suyo.
     */
    await expect(
      page.getByRole('button', { name: /^\s*Pago\s*$/ }).first(),
      'Tras recargar sin red el botón de Pago quedó apagado: la autorización ' +
        'local de la jornada no sobrevivió al arranque en frío',
    ).toBeEnabled({ timeout: 90_000 })

    /*
     * ── 3. Y cobra de verdad, sin red ───────────────────────────────────
     *
     * Se cobra a la tarjeta que ESTA visible, no a la de nuestro escenario, y
     * el motivo esta medido: sin red la jornada pinta 4 tarjetas donde con red
     * pinta ~15, teniendo la copia local los 103 clientes y sus 1.010 cuotas.
     * Esa diferencia es un hallazgo aparte -queda anotado en
     * docs/la-jornada-sin-red-no-trae-a-todos.md- y esta prueba no lo tapa:
     * cuenta las dos cifras y afirma que offline hay al menos una.
     *
     * Lo que SI mide esta prueba es la autorizacion: que la jornada activada
     * con señal siga dejando cobrar tras un arranque en frio sin red. El
     * camino del dinero de punta a punta lo cubre
     * `el-pago-sin-senal-sube-al-volver`.
     */
    const tarjetasSinRed = await page
      .getByRole('button', { name: /^Ver detalle de / })
      .count()
    console.log(`[jornada] tarjetas visibles sin red: ${tarjetasSinRed} (con red: ${tarjetasConRed})`)
    expect(tarjetasSinRed, 'sin red no se pinto ninguna tarjeta').toBeGreaterThan(0)

    const enCola = async () => (await contarCola(page)).total
    const antes = await enCola()
    expect(antes, 'no se pudo leer la cola local').toBeGreaterThanOrEqual(0)

    await page.getByRole('button', { name: /^\s*Pago\s*$/ }).first().click()
    const modal = page.getByRole('dialog')
    await expect(modal.getByRole('heading', { name: /registrar pago/i })).toBeVisible({
      timeout: 45_000,
    })
    const guardar = modal
      .getByRole('button', { name: /confirmar pago|registrar pago|guardar/i })
      .first()
    await expect(guardar).toBeEnabled({ timeout: 45_000 })
    await guardar.click()

    await expect
      .poll(enCola, { timeout: 60_000 })
      .toBeGreaterThan(antes)

    // ── 4. Vuelve la señal: la cola se vacia y nada queda fallido ───────
    await context.setOffline(false)
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    await page.evaluate(() => window.dispatchEvent(new Event('online'))).catch(() => {})

    await expect
      .poll(async () => (await contarCola(page)).pendientes, { timeout: 150_000 })
      .toBe(0)
    const cola = await contarCola(page)
    expect(cola.fallidas, 'el pago hecho sin red quedo como fallido').toBe(0)

    await pedir.dispose()
  })
})
