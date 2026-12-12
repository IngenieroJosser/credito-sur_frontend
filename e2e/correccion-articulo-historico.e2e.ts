import { createHmac, randomBytes } from 'node:crypto'
import { expect, test } from '@playwright/test'

for (const { rol, ancho, alto, articulo } of [
  { rol: 'ADMIN', ancho: 1440, alto: 1000, articulo: true },
  { rol: 'SUPER_ADMINISTRADOR', ancho: 390, alto: 844, articulo: true },
  { rol: 'SUPER_ADMINISTRADOR', ancho: 1440, alto: 1000, articulo: false },
  { rol: 'ADMIN', ancho: 390, alto: 844, articulo: false },
  { rol: 'ADMIN', ancho: 768, alto: 1024, articulo: false },
]) {
  test(`edita ${articulo ? 'artículo' : 'préstamo'} con pagos como ${rol} (${ancho}px)`, async ({ page, context, baseURL }, info) => {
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
    await page.clock.setFixedTime(new Date('2026-12-10T17:00:00.000Z'))
    await page.addInitScript(({ token, usuario }) => {
      localStorage.setItem('user', JSON.stringify(usuario))
      localStorage.setItem('token', token)
    }, { token, usuario })

    let confirmada = false
    const requiereAjuste = !articulo && ancho === 390
    const id = '5ea6f7d4-1b83-4d5e-93aa-babc90ce0012'
    const fichaAntes = { precio: 370000, inicial: 70000, monto: 300000, saldo: 270000, pagado: 30000 }
    const fichaDespues = { precio: 300000, inicial: 50000, monto: 250000, saldo: 230000, pagado: 20000 }
    const datos = articulo ? { precio: 300000, inicial: 50000, abonosPosterioresALaInicial: 0, version: 2 }
      : { tasaInteres: 4, fechaSiguienteCuota: '2027-01-05', version: 2,
          ...(requiereAjuste ? { monto: 320000 } : {}) }
    const motivo = 'Cotejo con la tarjeta de prueba'
    const huella = 'a'.repeat(64)
    const revision = { huella, estadoAnterior: 'ACTIVO', estadoNuevo: 'ACTIVO', plan: {
      antes: fichaAntes, despues: fichaDespues, abonadoHistoricoAntes: 10000,
      abonadoHistoricoDespues: 0, pagosPosterioresConservados: 20000,
      cambios: [{ antes: { id: 'cuota-1', numero: 1, monto: 300000, pagado: 30000, vence: '2027-03-08' },
        despues: { id: 'cuota-1', numero: 1, monto: 250000, pagado: 20000, vence: '2027-03-08' } }],
    } }
    const saldoNuevo = requiereAjuste ? 314000 : 294000
    const planAdministrativo = { huella, interesTotal: 24000, totalFinal: saldoNuevo + 30000, saldoPendiente: saldoNuevo,
      ...(requiereAjuste ? { ajusteCartera: { diferenciaCapital: 20000 } } : {}),
      cuotaProyectada: requiereAjuste ? 182000 : 162000, plazoInteresMeses: 2, cuotasConservadas: 1,
      cuotas: [
        { numeroCuota: 1, monto: 162000, montoCapital: 150000, montoInteres: 12000, fechaVencimiento: '2026-12-05' },
        { numeroCuota: 2, monto: requiereAjuste ? 182000 : 162000, montoCapital: requiereAjuste ? 170000 : 150000,
          montoInteres: 12000, fechaVencimiento: '2027-01-05' },
      ],
    }
    const endpoint = articulo ? 'correccion-articulo-historico' : 'plan-administrativo'
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.includes('/api-credisur/')) {
        if (url.pathname.endsWith('/auth/perfil')) return route.fulfill({ json: usuario })
        if (url.pathname.endsWith(`/loans/${id}/${endpoint}/simular`)) {
          expect(route.request().method()).toBe('POST')
          expect(route.request().postDataJSON()).toEqual(datos)
          return route.fulfill({ json: articulo ? revision : planAdministrativo })
        }
        if (url.pathname.endsWith(`/loans/${id}/${endpoint}`)) {
          expect(route.request().method()).toBe('PATCH')
          expect(route.request().postDataJSON()).toEqual({ ...datos, motivo, huella, tipoCambio: 'CORRECCION',
            ...(requiereAjuste ? { autorizaAjusteCartera: true } : {}) })
          confirmada = true
          return route.fulfill({ json: articulo ? revision : planAdministrativo })
        }
        const ficha = articulo ? (confirmada ? fichaDespues : fichaAntes) : {
          precio: null, inicial: 0, monto: confirmada && requiereAjuste ? 320000 : 300000,
          saldo: confirmada ? saldoNuevo : 306000, pagado: 30000,
        }
        const cuotas = articulo ? [{ id: 'cuota-1', numeroCuota: 1, monto: ficha.monto, montoCapital: ficha.monto,
          montoInteres: 0, fechaVencimiento: '2027-03-08T05:00:00Z', estado: 'PARCIAL' }]
          : planAdministrativo.cuotas.map((c, i) => ({
            ...c, id: `cuota-${i + 1}`, estado: i === 0 ? 'PARCIAL' : 'PENDIENTE',
            ...(i === 1 && !confirmada ? { monto: 174000, montoInteres: 24000, fechaVencimiento: '2027-01-01' } : {}),
          }))
        if (url.pathname.endsWith(`/loans/${id}/cuotas`)) return route.fulfill({ json: cuotas })
        if (url.pathname.endsWith('/loans')) return route.fulfill({ json: {
          prestamos: [{ id, cliente: 'Cliente de prueba', numeroPrestamo: 'ART-PRUEBA-123',
            producto: 'Nevera de prueba', tipoProducto: 'electrodomestico', tipoPrestamo: 'ARTICULO',
            montoTotal: ficha.monto, montoPendiente: ficha.saldo, estado: 'ACTIVO' }],
          paginacion: { total: 1, totalPaginas: 1 },
        } })
        if (url.pathname.endsWith(`/loans/${id}`)) return route.fulfill({ json: {
          id, numeroPrestamo: articulo ? 'ART-PRUEBA-123' : 'PRES-PRUEBA-123', tipoPrestamo: articulo ? 'ARTICULO' : 'EFECTIVO', version: confirmada ? 3 : 2,
          clienteId: 'prueba', cliente: { id: 'prueba', nombres: 'Cliente', apellidos: 'de prueba', dni: '111222333' },
          cargaHistoricaEn: articulo ? '2026-10-01T05:00:00Z' : null, articuloHistorico: articulo ? 'Nevera de prueba' : null,
          monto: ficha.monto, precioVentaArticulo: ficha.precio, cuotaInicial: ficha.inicial, saldoPendiente: ficha.saldo,
          interesTotal: articulo ? 0 : (confirmada ? 24000 : 36000), tasaInteres: articulo ? 0 : 6,
          tipoAmortizacion: 'INTERES_SIMPLE', totalPagado: ficha.pagado,
          frecuenciaPago: 'MENSUAL', plazoMeses: articulo ? 1 : 2, cantidadCuotas: cuotas.length,
          fechaInicio: '2026-09-08T05:00:00Z', fechaPrimerCobro: cuotas[0].fechaVencimiento, fechaFin: cuotas[0].fechaVencimiento,
          cuotas, estado: 'ACTIVO', estadoAprobacion: 'APROBADO', motivoBloqueoPlan: 'El crédito ya tiene pagos.',
        } })
        return route.fulfill({ json: [] })
      }
      return url.origin === origen.origin ? route.continue() : route.abort()
    })
    await page.goto(articulo ? '/creditos-articulos' : `/admin/prestamos/${id}`)
    const expediente = page.getByRole('dialog', { name: 'Detalle del crédito' })
    if (articulo) {
      const abrir = ancho < 640 ? 'Ver el crédito de Cliente de prueba' : 'Ver detalle'
      await page.getByRole('button', { name: abrir, exact: true }).first().click()
      await expect(expediente.getByRole('region', { name: 'Resumen de la Cuenta' })).toContainText('370.000')
      await expediente.getByRole('button', { name: 'Editar crédito' }).click()
    } else {
      await page.getByRole('button', { name: 'Editar préstamo' }).click()
    }
    const modal = page.getByRole('dialog', { name: articulo ? 'Editar crédito de artículo' : 'Editar préstamo' })
    if (articulo) {
      await modal.getByLabel('Precio pactado (COP)').fill('300000')
      await modal.getByRole('textbox', { name: 'Cuota inicial (COP)' }).fill('50000')
      await modal.getByLabel(/Abonos anteriores/).fill('0')
    } else {
      await modal.getByRole('button', { name: 'Primer vencimiento del tramo futuro' }).click()
      await page.getByRole('button', { name: 'Mes siguiente' }).click()
      await page.getByRole('button', { name: '5 de enero de 2027', exact: true }).click()
      await modal.getByLabel('Tasa mensual (%)').fill('4')
      if (requiereAjuste) await modal.getByLabel('Capital (COP)').fill('320000')
    }
    const comparacion = modal.getByRole('region', { name: 'Comparación de cuotas' })
    await expect(comparacion.getByRole('row', { name: articulo ? /Valor de cuota/ : /Siguiente cuota ajustada/ }))
      .toContainText(articulo ? '250.000' : requiereAjuste ? '182.000' : '162.000')
    if (!articulo) await expect(comparacion.getByRole('row', { name: /Último vencimiento/ })).toContainText('01/01/2027')
    await expect(modal.getByRole('region', { name: 'Resumen financiero' }))
      .toContainText(articulo ? '230.000' : requiereAjuste ? '314.000' : '294.000')
    await modal.getByLabel('Motivo del cambio').fill(motivo)
    if (requiereAjuste) {
      const autorizacion = modal.getByRole('checkbox', { name: /soportes justifican/ })
      await expect(modal.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
      await autorizacion.check()
      await page.screenshot({ path: info.outputPath('autorizacion-ajuste-movil.png') })
    }
    await comparacion.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`correccion-${ancho}.png`) })
    expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
    const guardar = modal.getByRole('button', { name: 'Guardar cambios' })
    await expect(guardar).toHaveCount(1)
    expect((await guardar.boundingBox())!.y + (await guardar.boundingBox())!.height).toBeLessThanOrEqual(alto)
    await guardar.click()
    await expect(modal).toHaveCount(0)
    if (!articulo) await expect(page.getByText(requiereAjuste ? /\$\s*314\.000/ : /\$\s*294\.000/).first()).toBeVisible()
    expect(confirmada).toBe(true)
    if (articulo) {
      await expect(expediente.getByRole('region', { name: 'Resumen de la Cuenta' })).toContainText('230.000')
      await expediente.getByRole('button', { name: 'Cerrar', exact: true }).click()
      await expect(expediente).toHaveCount(0)
      await expect(page).toHaveURL(/\/creditos-articulos$/)

      await page.goto(`/creditos-articulos/${id}`)
      await expect(page).toHaveURL(new RegExp(`/creditos-articulos\\?credito=${id}$`))
      await expect(expediente.getByRole('region', { name: 'Resumen de la Cuenta' })).toContainText('230.000')
    }
  })
}
