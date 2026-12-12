/**
 * Lo que HOY se ve en las tres pantallas de reporte operativo.
 *
 * Esta prueba no dice lo que deberia pasar: fija lo que pasa, para que
 * unificar la meta de recaudo no cambie nada por accidente y para que lo que
 * SI tiene que cambiar se vea en el diff de la prueba.
 */
import { screen, waitFor } from '@testing-library/react'

import * as fs from 'fs'
import * as path from 'path'

import {
  limpiar,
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

describe('la pantalla de admin ya no recalcula la meta', () => {
  it('imprime la meta del backend, 730.000, y no otra', async () => {
    // Antes la pantalla volvia a pedir la meta con
    // `computeOperationalMetaByRouteIdsForTimeFilter` y su cifra tapaba la del
    // servidor: 730.000 se imprimian como 100.000.
    const { container } = montar('admin')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    expect(container.textContent).toContain('730.000')
  })

  it('el modulo que recalculaba la meta en el navegador ya no existe', () => {
    // Borrarlo es lo que impide que vuelva. Si alguien lo recrea, esta prueba
    // se pone roja antes de que una pantalla lo importe.
    const raiz = process.cwd()
    expect(fs.existsSync(path.join(raiz, 'lib', 'dashboard-operational-meta.ts'))).toBe(false)
    const pantallas = [
      'app/admin/reportes/operativos/page.tsx',
      'app/supervisor/reportes/operativos/page.tsx',
      'app/coordinador/reportes/page.tsx',
    ]
    for (const pantalla of pantallas) {
      const fuente = fs.readFileSync(path.join(raiz, pantalla), 'utf8')
      expect(fuente).not.toContain('dashboard-operational-meta')
      expect(fuente).not.toContain('computeMontoExigibleHastaHoyFromCuotas')
    }
  })

  it('la tarjeta y las filas salen de las MISMAS cifras', async () => {
    const { container } = montar('admin')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    // 100.000 sobre 730.000 es el 13,7 %, y es lo que dicen las dos.
    const porcentajes = porcentajesEnPantalla(container)
    expect(porcentajes.filter((p) => p === '13,7%').length).toBeGreaterThan(0)
    expect(porcentajes).not.toContain('100%')
  })

  it('ya no recorta la eficiencia de la fila al 100 %', async () => {
    servicio.getOperationalReport.mockResolvedValue(
      reporteOperativo({
        rendimientoRutas: [rutaDelReporte({ meta: 200_000, recaudado: 300_000, eficiencia: 150 })],
      }),
    )
    const { container } = montar('admin')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    expect(porcentajesEnPantalla(container)).toContain('150%')
  })

  it('la BARRA si se recorta, porque no cabe en su carril', async () => {
    servicio.getOperationalReport.mockResolvedValue(
      reporteOperativo({
        rendimientoRutas: [rutaDelReporte({ meta: 200_000, recaudado: 300_000, eficiencia: 150 })],
      }),
    )
    const { container } = montar('admin')
    await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
    const anchos = [...container.querySelectorAll<HTMLElement>('[style*="width"]')]
      .map((e) => e.style.width)
      .filter((w) => w.endsWith('%'))
    expect(anchos.length).toBeGreaterThan(0)
    expect(anchos.every((w) => parseFloat(w) <= 100)).toBe(true)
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
    },
  )
})

describe('meta cero: los tres roles dicen lo mismo, y no es «0 %»', () => {
  const sinNadaQueCobrar = () =>
    servicio.getOperationalReport.mockResolvedValue(
      reporteOperativo({
        rendimientoRutas: [rutaDelReporte({ meta: 0, recaudado: 0, eficiencia: null })],
        porcentajeGlobal: null,
        efectividadPromedio: null,
      }),
    )

  it.each(['admin', 'supervisor', 'coordinador'] as const)(
    '%s escribe «Sin meta» y ningun porcentaje',
    async (pantalla) => {
      sinNadaQueCobrar()
      const { container } = montar(pantalla)
      await waitFor(() => expect(container.textContent).toContain('Ruta Centro'))
      expect(container.textContent).toContain('Sin meta')
      // Ni un «0 %», que se leia como «no recaudo nada», ni un «%» suelto,
      // que es lo que imprimia la de supervisor.
      expect(porcentajesEnPantalla(container)).toEqual([])
      const sueltos = [...container.querySelectorAll('*')].filter(
        (e) => e.children.length === 0 && (e.textContent || '').trim() === '%',
      )
      expect(sueltos).toEqual([])
    },
  )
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
