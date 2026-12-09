/**
 * Lo que HOY se ve en las tres pantallas de reporte operativo.
 *
 * Esta prueba no dice lo que deberia pasar: fija lo que pasa, para que
 * unificar la meta de recaudo no cambie nada por accidente y para que lo que
 * SI tiene que cambiar se vea en el diff de la prueba.
 */
import { screen, waitFor } from '@testing-library/react'

import {
  limpiar,
  metaDelNavegador,
  montar,
  porcentajesEnPantalla,
  reporteOperativo,
  rutaDelReporte,
  servicio,
} from './arnes'

beforeEach(limpiar)

describe('las tres pantallas pintan el reporte del backend', () => {
  it.each(['admin', 'supervisor', 'coordinador'] as const)(
    '%s muestra la ruta y su recaudo',
    async (pantalla) => {
      const { container } = montar(pantalla)
      await waitFor(() => expect(servicio.getOperationalReport).toHaveBeenCalled())
      await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
      expect(container.textContent).toContain('100.000')
    },
  )
})

describe('la pantalla de admin recalcula la meta en el navegador', () => {
  it('cuando el navegador da una meta distinta, GANA la del navegador', async () => {
    metaDelNavegador.mockResolvedValue({ r1: 100_000 })
    const { container } = montar('admin')
    await waitFor(() => expect(metaDelNavegador).toHaveBeenCalled())
    // El backend mando meta 730.000; el navegador dice 100.000 y es la que se
    // imprime. Esta es la contradiccion que hay que quitar.
    await waitFor(() => expect(container.textContent).toContain('100.000'))
    expect(container.textContent).not.toContain('730.000')
  })

  it('el porcentaje de la tarjeta viene del backend y no de las cifras de al lado', async () => {
    metaDelNavegador.mockResolvedValue({ r1: 100_000 })
    const { container } = montar('admin')
    await waitFor(() => expect(metaDelNavegador).toHaveBeenCalled())
    await waitFor(() => expect(container.textContent).toContain('100.000'))
    // La tarjeta de arriba imprime el 13,69 % que calculo el servidor con SU
    // meta de 730.000, y las filas de abajo imprimen el 100 % que sale de la
    // meta de 100.000 que la pantalla acaba de recalcular. Las dos cifras
    // conviven en la misma pantalla y ninguna explica a la otra.
    expect(container.textContent).toContain('13.69')
    expect(porcentajesEnPantalla(container)).toEqual(['100%', '100%', '100%'])
  })

  it('recorta la eficiencia de la fila al 100 % aunque se recaude mas', async () => {
    servicio.getOperationalReport.mockResolvedValue(
      reporteOperativo({
        rendimientoRutas: [rutaDelReporte({ meta: 200_000, recaudado: 300_000, eficiencia: 150 })],
      }),
    )
    const { container } = montar('admin')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    // Se recaudo el 150 % de la meta y la fila dice 100 %. El techo esta en
    // `app/admin/reportes/operativos/page.tsx:181`.
    expect(porcentajesEnPantalla(container)).toContain('100%')
    expect(porcentajesEnPantalla(container).some((p) => p.startsWith('150'))).toBe(false)
  })
})

describe('supervisor y coordinador no recalculan: imprimen lo que llega', () => {
  it.each(['supervisor', 'coordinador'] as const)(
    '%s ensena el 150 %% tal como lo manda el servidor',
    async (pantalla) => {
      servicio.getOperationalReport.mockResolvedValue(
        reporteOperativo({
          rendimientoRutas: [
            rutaDelReporte({ meta: 200_000, recaudado: 300_000, eficiencia: 150 }),
          ],
        }),
      )
      const { container } = montar(pantalla)
      await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
      expect(porcentajesEnPantalla(container).some((p) => p.startsWith('150'))).toBe(true)
      expect(metaDelNavegador).not.toHaveBeenCalled()
    },
  )
})

describe('meta cero: que se ve hoy cuando no habia nada que cobrar', () => {
  const sinNadaQueCobrar = () =>
    servicio.getOperationalReport.mockResolvedValue(
      reporteOperativo({
        rendimientoRutas: [rutaDelReporte({ meta: 0, recaudado: 0, eficiencia: null })],
        porcentajeGlobal: null,
        efectividadPromedio: null,
      }),
    )

  it('admin dice «0 %» tres veces: se lee «no recaudo nada», y no es eso', async () => {
    sinNadaQueCobrar()
    const { container } = montar('admin')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    expect(porcentajesEnPantalla(container)).toEqual(['0%', '0%', '0%'])
  })

  it('coordinador dice «0 %» una vez, por el `|| 0` de la efectividad', async () => {
    sinNadaQueCobrar()
    const { container } = montar('coordinador')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    expect(porcentajesEnPantalla(container)).toEqual(['0%'])
  })

  it('supervisor imprime un «%» suelto, sin numero delante', async () => {
    sinNadaQueCobrar()
    const { container } = montar('supervisor')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    // Ningun elemento es un porcentaje bien formado...
    expect(porcentajesEnPantalla(container)).toEqual([])
    // ...y sin embargo hay signos de porcentaje en pantalla: son `{null}%`.
    const sueltos = [...container.querySelectorAll('*')].filter(
      (e) => e.children.length === 0 && (e.textContent || '').trim() === '%',
    )
    expect(sueltos.length).toBeGreaterThan(0)
  })
})

describe('el reporte no se puede cargar', () => {
  // Cada rol lee un titulo distinto para el mismo fallo. No se unifica aqui:
  // se fija lo que hay, porque arreglarlo es otra decision.
  it.each([
    ['admin', /No se pudo cargar el reporte operativo/i],
    ['supervisor', /No se pudo cargar el reporte operativo/i],
    ['coordinador', /Error al cargar reportes/i],
  ] as const)('%s ensena su panel de error y deja reintentar', async (pantalla, titulo) => {
    servicio.getOperationalReport.mockRejectedValue(new Error('sin red'))
    montar(pantalla)
    await waitFor(() => expect(screen.getByText(titulo)).toBeTruthy())
    expect(screen.getByRole('button', { name: /reintentar/i })).toBeTruthy()
  })
})
