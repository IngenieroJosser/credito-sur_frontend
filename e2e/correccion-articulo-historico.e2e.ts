import { createHmac, randomBytes } from 'node:crypto'
import { expect, test } from '@playwright/test'

for (const { rol, ancho, alto } of [
  { rol: 'ADMIN', ancho: 1440, alto: 1000 },
  { rol: 'SUPER_ADMINISTRADOR', ancho: 390, alto: 844 },
]) {
  test(`corrige un artículo desde su expediente como ${rol} (${ancho}px)`, async ({ page, context, baseURL }, info) => {
    const origen = new URL(baseURL!)
    if (!['localhost', '127.0.0.1'].includes(origen.hostname)) throw new Error('Se requiere un frontend local')
    const usuario = { id: 'cartera-prueba', nombres: 'Admin', apellidos: 'Prueba', rol, permisos: [] }
    const cuerpo = [
      Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: usuario.id, rol, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url'),
    ].join('.')
    const token = cuerpo + '.' + createHmac('sha256', randomBytes(32)).update(cuerpo).digest('base64url')
    await context.addCookies([
      { name: 'token', value: token, url: origen.origin },
      { name: 'user_role', value: rol, url: origen.origin },
    ])
    await page.setViewportSize({ width: ancho, height: alto })
    await page.addInitScript(({ token, usuario }) => {
      localStorage.setItem('user', JSON.stringify(usuario))
      localStorage.setItem('token', token)
    }, { token, usuario })

    let confirmada = false
    const id = '5ea6f7d4-1b83-4d5e-93aa-babc90ce0012'
    const fichaAntes = { precio: 370000, inicial: 70000, monto: 300000, saldo: 270000 }
    const fichaDespues = { precio: 300000, inicial: 50000, monto: 250000, saldo: 230000 }
    const datos = { precio: 300000, inicial: 50000, abonosPosterioresALaInicial: 0 }
    const motivo = 'Cotejo con la tarjeta de prueba'
    const huella = 'a'.repeat(64)
    const revision = { huella, estadoAnterior: 'ACTIVO', estadoNuevo: 'ACTIVO', plan: {
      antes: fichaAntes, despues: fichaDespues, abonadoHistoricoAntes: 10000,
      abonadoHistoricoDespues: 0, pagosPosterioresConservados: 20000,
      cambios: [{ antes: { id: 'cuota-1', numero: 1, monto: 300000, pagado: 30000 },
        despues: { id: 'cuota-1', numero: 1, monto: 250000, pagado: 20000 } }],
    } }
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.includes('/api-credisur/')) {
        if (url.pathname.endsWith('/auth/perfil')) return route.fulfill({ json: usuario })
        if (url.pathname.endsWith(`/loans/${id}/correccion-articulo-historico/simular`)) {
          expect(route.request().method()).toBe('POST')
          expect(route.request().postDataJSON()).toEqual(datos)
          return route.fulfill({ json: revision })
        }
        if (url.pathname.endsWith(`/loans/${id}/correccion-articulo-historico`)) {
          expect(route.request().method()).toBe('PATCH')
          expect(route.request().postDataJSON()).toEqual({ ...datos, motivo, huella })
          confirmada = true
          return route.fulfill({ json: revision })
        }
        const ficha = confirmada ? fichaDespues : fichaAntes
        const cuotas = [{ id: 'cuota-1', numeroCuota: 1, monto: ficha.monto, montoCapital: ficha.monto,
          montoInteres: 0, fechaVencimiento: '2027-03-08T05:00:00Z', estado: 'PARCIAL' }]
        if (url.pathname.endsWith(`/loans/${id}/cuotas`)) return route.fulfill({ json: cuotas })
        if (url.pathname.endsWith(`/loans/${id}`)) return route.fulfill({ json: {
          id, numeroPrestamo: 'ART-PRUEBA-123', tipoPrestamo: 'ARTICULO', version: confirmada ? 3 : 2,
          clienteId: 'prueba', cliente: { id: 'prueba', nombres: 'Cliente', apellidos: 'de prueba', dni: '111222333' },
          cargaHistoricaEn: '2026-10-01T05:00:00Z', articuloHistorico: 'Nevera de prueba',
          monto: ficha.monto, cuotaInicial: ficha.inicial, saldoPendiente: ficha.saldo, interesTotal: 0,
          totalPagado: ficha.monto - ficha.saldo, frecuenciaPago: 'MENSUAL', plazoMeses: 1, cantidadCuotas: 1,
          fechaInicio: '2026-09-08T05:00:00Z', fechaPrimerCobro: cuotas[0].fechaVencimiento, fechaFin: cuotas[0].fechaVencimiento,
          cuotas, estado: 'ACTIVO', estadoAprobacion: 'APROBADO', motivoBloqueoPlan: 'El crédito ya tiene pagos.',
        } })
        return route.fulfill({ json: [] })
      }
      return url.origin === origen.origin ? route.continue() : route.abort()
    })
    await page.goto(`/creditos-articulos/${id}`)
    await page.getByRole('button', { name: 'Editar crédito' }).click()
    const modal = page.getByRole('dialog', { name: 'Editar crédito de artículo' })
    await modal.getByText('Corregir importes del crédito histórico').click()
    const panel = modal.locator('details').filter({ hasText: 'Corregir importes del crédito histórico' })
    await panel.getByLabel('Precio de venta pactado (COP)').fill('300000')
    await panel.getByLabel('Cuota inicial (COP)').fill('50000')
    await panel.getByLabel(/Abonos históricos/).fill('0')
    await panel.getByRole('button', { name: 'Simular corrección' }).click()
    await expect(panel.getByRole('row', { name: 'Saldo pendiente' })).toContainText('230.000')
    await expect(panel.getByRole('row', { name: 'Pagos posteriores conservados' })).toContainText('20.000')
    await panel.getByLabel('Motivo de la corrección').fill(motivo)
    await panel.getByRole('table', { name: 'Comparación de la corrección' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`correccion-${ancho}.png`) })
    await panel.getByRole('button', { name: 'Confirmar corrección' }).click()
    await expect(modal).toHaveCount(0)
    await expect(page.getByText(/\$\s*230\.000/).first()).toBeVisible()
    expect(confirmada).toBe(true)
  })
}
