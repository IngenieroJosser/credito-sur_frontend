/**
 * Arnes para las tres pantallas de reporte operativo: admin, supervisor y
 * coordinador.
 *
 * Caracterizacion, no diseno: se monta la pantalla de verdad y solo se doblan
 * sus fronteras con el mundo —el servicio HTTP, el socket, el enrutador y, en
 * la de admin, el calculo de meta que hace en el navegador—. Lo que se afirma
 * son las cifras RENDERIZADAS, no el codigo fuente.
 *
 * Por que `require` dentro de `montar` y no un import arriba: las factorias de
 * `jest.mock` se izan por encima de los imports pero se ejecutan tarde, asi que
 * un import estatico de la pantalla revienta con «Cannot access 'servicio'
 * before initialization». Medido en el arnes de VistaCobrador.
 */
import { render } from '@testing-library/react'
import React from 'react'

export const servicio = {
  getOperationalReport: jest.fn(),
  exportReport: jest.fn().mockResolvedValue(new Blob()),
}

export const navegacion = {
  replace: jest.fn(),
  push: jest.fn(),
  parametros: new URLSearchParams('period=month'),
}

/** El calculo de meta que la pantalla de admin hace en el navegador. */
export const metaDelNavegador = jest.fn()

jest.mock('@/services/reportes-coordinador-service', () => ({
  reportesCoordinadorService: {
    getOperationalReport: (...args: unknown[]) => servicio.getOperationalReport(...args),
    exportReport: (...args: unknown[]) => servicio.exportReport(...args),
  },
}))

jest.mock('@/lib/dashboard-operational-meta', () => ({
  computeOperationalMetaByRouteIdsForTimeFilter: (...args: unknown[]) => metaDelNavegador(...args),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => {},
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navegacion.replace, push: navegacion.push }),
  usePathname: () => '/admin/reportes/operativos',
  useSearchParams: () => navegacion.parametros,
}))

/** Una ruta del reporte, con los nueve campos que manda el backend. */
export function rutaDelReporte(parcial: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    ruta: 'Ruta Centro',
    cobrador: 'Ana Perez',
    cobradorId: 'u1',
    meta: 730_000,
    recaudado: 100_000,
    eficiencia: 13.6986,
    nuevosPrestamos: 0,
    nuevosClientes: 0,
    montoNuevosPrestamos: 0,
    ...parcial,
  }
}

/** La respuesta de `/reports/operational`, con los siete totales. */
export function reporteOperativo(parcial: Record<string, unknown> = {}) {
  const rendimientoRutas = (parcial.rendimientoRutas as unknown[]) ?? [rutaDelReporte()]
  const totalRecaudo = rendimientoRutas.reduce(
    (s: number, r) => s + Number((r as { recaudado?: number })?.recaudado || 0),
    0,
  )
  const totalMeta = rendimientoRutas.reduce(
    (s: number, r) => s + Number((r as { meta?: number })?.meta || 0),
    0,
  )
  return {
    totalRecaudo,
    totalMeta,
    porcentajeGlobal: totalMeta > 0 ? (totalRecaudo / totalMeta) * 100 : null,
    totalPrestamosNuevos: 0,
    totalAfiliaciones: 0,
    efectividadPromedio: null,
    totalMontoPrestamosNuevos: 0,
    periodo: 'month',
    fechaInicio: new Date('2026-03-01T05:00:00.000Z'),
    fechaFin: new Date('2026-04-01T04:59:59.999Z'),
    ...parcial,
    rendimientoRutas,
  }
}

export function limpiar() {
  jest.clearAllMocks()
  navegacion.parametros = new URLSearchParams('period=month')
  servicio.getOperationalReport.mockResolvedValue(reporteOperativo())
  servicio.exportReport.mockResolvedValue(new Blob())
  // Sin metas del navegador: el `then` no llega a correr y la pantalla se
  // queda con lo que mando el backend.
  metaDelNavegador.mockResolvedValue({})
  window.localStorage.setItem('user', JSON.stringify({ rol: 'ADMIN' }))
}

export type Pantalla = 'admin' | 'supervisor' | 'coordinador'

const RUTAS: Record<Pantalla, string> = {
  admin: '@/app/admin/reportes/operativos/page',
  supervisor: '@/app/supervisor/reportes/operativos/page',
  coordinador: '@/app/coordinador/reportes/page',
}

export function montar(pantalla: Pantalla) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const modulo = require(RUTAS[pantalla])
  const Componente = modulo.default
  return render(<Componente />)
}

/**
 * Los porcentajes que la pantalla IMPRIME, en orden de aparicion.
 *
 * Se recorren los elementos y se toman los que SON un porcentaje, no se busca
 * el patron en `textContent` del contenedor: ahi las cifras de celdas vecinas
 * salen pegadas y «100.000» + «13,69 %» se leia como un solo numero. Medido.
 */
export function porcentajesEnPantalla(contenedor: HTMLElement): string[] {
  const salida: string[] = []
  contenedor.querySelectorAll('*').forEach((elemento) => {
    if (elemento.children.length > 0) return
    const texto = (elemento.textContent || '').trim()
    if (/^-?[\d.,]*\d\s?%$/.test(texto)) salida.push(texto)
  })
  return salida
}
