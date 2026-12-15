'use client'

import ContenidoPorPeriodo from '@/components/ui/ContenidoPorPeriodo'
import PanelDeError from '@/components/ui/PanelDeError'
import { useReportesCoordinador } from '@/hooks/useReportesCoordinador'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { BarChart3, DollarSign, FilePlus, MapPin, TrendingUp, Users, Eye } from 'lucide-react'
import MenuAcciones from '@/components/ui/MenuAcciones'
import { cn, formatCurrency } from '@/lib/utils'
import { ExportButton } from '@/components/ui/ExportButton'
import { TimeFilter, TimeFilterPeriod } from '@/components/ui/TimeFilter'
import { SkeletonTablero } from '@/components/ui/Skeleton'
import Tooltip from '@/components/ui/Tooltip'
import Cifra from '@/components/ui/Cifra'
import VolverAtras from '@/components/ui/VolverAtras'
import {
  anchoDeBarraDeEficiencia,
  nivelDeEficiencia,
  textoDeEficiencia,
} from '@/lib/eficiencia-de-recaudo'

/**
 * Los colores de cada nivel. Los CORTES ya no estan aqui: viven en
 * `lib/eficiencia-de-recaudo`, compartidos con las pantallas de admin y
 * coordinador, que tenian los mismos 80 y 60 escritos por su cuenta.
 */
const COLOR_DE_ETIQUETA: Record<string, string> = {
  buena: 'text-emerald-700 bg-emerald-50 border-emerald-100',
  regular: 'text-yellow-700 bg-yellow-50 border-yellow-100',
  baja: 'text-red-700 bg-red-50 border-red-100',
  'sin-meta': 'text-slate-600 bg-slate-50 border-slate-200',
}

const COLOR_DE_BARRA: Record<string, string> = {
  buena: 'bg-emerald-500',
  regular: 'bg-yellow-500',
  baja: 'bg-red-500',
  'sin-meta': 'bg-slate-300',
}

const ReportesOperativosSupervisorPage = () => {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const period = (searchParams.get('period') as TimeFilterPeriod) || 'today'

  const handlePeriodChange = (newPeriod: TimeFilterPeriod) => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('period', newPeriod)
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }

  const { loading, error, reportData, periodoCargado, recargar, exportReport } = useReportesCoordinador(period)
  const handleExportExcel = () => exportReport({ period }, 'excel')
  const handleExportPDF = () => exportReport({ period }, 'pdf')

  useRealtimeData(
    ['dashboards_actualizados', 'pagos_actualizados', 'prestamos_actualizados'],
    recargar,
  )

  if (error && !reportData) {
    return <PanelDeError titulo="No se pudo cargar el reporte operativo" mensaje={error} onReintentar={recargar} />
  }
  if (!reportData) return <div className="p-4 sm:p-6"><SkeletonTablero /></div>

  const {
    rendimientoRutas,
    totalRecaudo,
    totalMeta: totalObjetivo,
    porcentajeGlobal,
    totalPrestamosNuevos: prestamosNuevos,
    totalMontoPrestamosNuevos: montoPrestamosNuevos,
    totalAfiliaciones: clientesNuevos,
  } = reportData

  return (
    <div className="min-h-screen bg-slate-50 relative">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-slate-400 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 w-full space-y-8 p-8">
        <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between animate-in fade-in slide-in-from-bottom-4 duration-700">
          <div className="space-y-4">
            {/*
              * A esta pantalla se llega desde otra y no esta en el menu
              * lateral de ningun rol, asi que sin esto solo se sale con el
              * boton atras del navegador, que en la app instalada no
              * siempre esta a la vista.
              */}
            <VolverAtras destino="/supervisor" texto="Volver al panel" className="-ml-3 mb-1" />
            <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 tracking-wide font-bold border border-slate-200">
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Reportes Operativos</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Rendimiento </span>
              <span className="text-orange-500">Operativo</span>
            </h1>
            <p className="text-lg text-slate-500 mt-2 max-w-2xl font-medium leading-relaxed">
              Consolidado de cobranza, colocación de créditos y captación de
              clientes.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <TimeFilter activePeriod={period} onPeriodChange={handlePeriodChange} />
            <ExportButton
              label="Exportar"
              onExportExcel={loading || error ? undefined : handleExportExcel}
              onExportPDF={loading || error ? undefined : handleExportPDF}
            />
          </div>
        </header>

        <ContenidoPorPeriodo periodoMostrado={periodoCargado} periodo={period} cargando={loading} error={error} recargar={recargar}>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="group relative overflow-hidden bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300">
            <div className="mb-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="shrink-0 p-1.5 bg-emerald-50 group-hover:scale-110 transition-transform border border-emerald-100 rounded-lg">
                  <DollarSign className="h-4 w-4 text-emerald-600" />
                </div>
                <p className="min-w-0 truncate text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Recaudo Total
                </p>
              </div>
              <Cifra
                valor={totalRecaudo}
                tamano="grande"
                className="font-bold text-slate-900 mt-2"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-1 rounded-full border border-emerald-100">
                <TrendingUp className="h-3 w-3" />
                {textoDeEficiencia(porcentajeGlobal)} eficiencia
              </span>
            </div>
          </div>

          <div className="group relative overflow-hidden bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300">
            <div className="mb-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="shrink-0 p-1.5 bg-blue-50 group-hover:scale-110 transition-transform border border-blue-100 rounded-lg">
                  <FilePlus className="h-4 w-4 text-blue-600" />
                </div>
                <p className="min-w-0 truncate text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Préstamos Nuevos
                </p>
              </div>
              <h3 className="whitespace-nowrap text-[clamp(1.35rem,2.6vw,1.5rem)] font-bold text-slate-900 mt-2 leading-tight">
                {prestamosNuevos}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-slate-500">
                Total colocado:{' '}
                <span className="text-slate-900 font-bold">
                  {formatCurrency(montoPrestamosNuevos)}
                </span>
              </span>
            </div>
          </div>

          <div className="group relative overflow-hidden bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300">
            <div className="mb-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="shrink-0 p-1.5 bg-purple-50 group-hover:scale-110 transition-transform border border-purple-100 rounded-lg">
                  <Users className="h-4 w-4 text-purple-600" />
                </div>
                <p className="min-w-0 truncate text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Clientes Nuevos
                </p>
              </div>
              <h3 className="whitespace-nowrap text-[clamp(1.35rem,2.6vw,1.5rem)] font-bold text-slate-900 mt-2 leading-tight">
                {clientesNuevos}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-medium">
                {/* «En 2 rutas diferentes» estaba escrito a mano. El número de
                    rutas no viene en este reporte, así que se dice lo que sí
                    se sabe. */}
                En las rutas que supervisas
              </span>
            </div>
          </div>

          <div className="group relative overflow-hidden bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300">
            <div className="mb-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="shrink-0 p-1.5 bg-amber-50 group-hover:scale-110 transition-transform border border-amber-100 rounded-lg">
                  <TrendingUp className="h-4 w-4 text-amber-600" />
                </div>
                <p className="min-w-0 truncate text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Efectividad Global
                </p>
              </div>
              <h3 className="whitespace-nowrap text-[clamp(1.35rem,2.6vw,1.5rem)] font-bold text-slate-900 mt-2 leading-tight">
                {textoDeEficiencia(porcentajeGlobal)}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-medium">Promedio rutas</span>
            </div>
          </div>
        </div>

        <section className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden mb-8">
          <div className="px-6 py-5 border-b border-slate-200 flex justify-between items-center bg-white/50">
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              <div className="p-1.5 bg-white rounded-lg shadow-sm border border-slate-200">
                <MapPin className="h-4 w-4 text-slate-500" />
              </div>
              Desglose por Ruta
            </h3>
          </div>
          <div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 font-bold">
                <tr>
                  <th className="px-6 py-4 tracking-wider">Ruta</th>
                  <th className="px-6 py-4 tracking-wider">Cobrador</th>
                  <th className="px-6 py-4 tracking-wider text-right">Meta</th>
                  <th className="px-6 py-4 tracking-wider text-right">Recaudado</th>
                  <th className="px-6 py-4 tracking-wider text-center">Eficiencia</th>
                  <th className="px-6 py-4 tracking-wider text-center">Nuevos Prést.</th>
                  <th className="px-6 py-4 tracking-wider text-center">Nuevos Clientes</th>
                  <th className="px-6 py-4 tracking-wider text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rendimientoRutas.map((item, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/50 transition-colors bg-white/0">
                    <td className="px-6 py-4 font-bold text-slate-900">{item.ruta}</td>
                    <td className="px-6 py-4 text-slate-600 font-medium">{item.cobrador}</td>
                    <td className="px-6 py-4 text-right text-slate-500 font-medium">
                      {formatCurrency(item.meta)}
                    </td>
                    <td className="px-6 py-4 text-right font-bold text-slate-900">
                      {formatCurrency(item.recaudado)}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        <span
                          className={cn(
                            'text-xs font-bold px-2 py-0.5 rounded-full border',
                            COLOR_DE_ETIQUETA[nivelDeEficiencia(item.eficiencia)],
                          )}
                        >
                          {textoDeEficiencia(item.eficiencia)}
                        </span>
                        <div className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all duration-500',
                              COLOR_DE_BARRA[nivelDeEficiencia(item.eficiencia)],
                            )}
                            style={{
                              width: `${anchoDeBarraDeEficiencia(item.eficiencia)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-center text-slate-600 font-medium">
                      {item.nuevosPrestamos}
                    </td>
                    <td className="px-6 py-4 text-center text-slate-600 font-medium">
                      {item.nuevosClientes}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <Tooltip texto="Ver Detalles">
                        <button aria-label="Ver detalle"
                          onClick={() => router.push(`/supervisor/rutas/${item.id}`)}
                          className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Móvil: cada ruta es una tarjeta; el detalle va en el menú */}
          <div className="md:hidden divide-y divide-slate-100">
            {rendimientoRutas.map((item, idx) => (
              <TarjetaRutaOperativa
                key={item.id ?? idx}
                item={item}
                onVer={() => router.push(`/supervisor/rutas/${item.id}`)}
              />
            ))}
          </div>
          </div>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
            <h3 className="font-bold text-slate-900 mb-6 text-lg">
              Comparativa de Recaudo vs Meta
            </h3>
            <div className="space-y-6">
              {rendimientoRutas.map((item, idx) => (
                <div key={idx} className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="font-bold text-slate-700">{item.ruta}</span>
                    <span className="text-slate-500 font-medium">
                      <span className="text-slate-900 font-bold">
                        {formatCurrency(item.recaudado)}
                      </span>
                      <span className="mx-1 text-slate-300">/</span>
                      {formatCurrency(item.meta)}
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-slate-900 h-2 rounded-full transition-all duration-1000 ease-out"
                      style={{
                        width: `${anchoDeBarraDeEficiencia(item.eficiencia)}%`,
                      }}
                    ></div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all flex flex-col justify-between relative overflow-hidden group">
            <div className="relative z-10">
              <h3 className="font-bold text-xl mb-3 text-slate-900">Resumen</h3>
              <p className="text-slate-500 text-sm mb-8 leading-relaxed font-medium">
                La operación de hoy muestra un rendimiento sólido en la Ruta Centro. Se recomienda
                revisar la Ruta Sur que está por debajo del 70% de cumplimiento.
              </p>

              <div className="space-y-4">
                <div className="flex items-center gap-4 bg-slate-50 p-3 rounded-xl border border-slate-100">
                  <div className="w-10 h-10 rounded-full bg-emerald-50 flex items-center justify-center border border-emerald-100">
                    <TrendingUp className="h-5 w-5 text-emerald-600" />
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 uppercase tracking-wider font-bold">
                      Mejor Ruta
                    </p>
                    <p className="font-bold text-slate-900">Ruta Centro (83%)</p>
                  </div>
                </div>
                <div className="flex items-center gap-4 bg-slate-50 p-3 rounded-xl border border-slate-100">
                  <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center border border-slate-200">
                    <Users className="h-5 w-5 text-slate-600" />
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 uppercase tracking-wider font-bold">
                      Clientes Atendidos
                    </p>
                    <p className="font-bold text-slate-900">95 visitas realizadas</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
        </ContenidoPorPeriodo>
      </div>
    </div>
  )
}

export default ReportesOperativosSupervisorPage

/**
 * Tarjeta móvil del desglose por ruta: ruta y cobrador arriba, badge de
 * eficiencia con su barra, recaudado/meta y nuevos siempre visibles; la
 * acción va en el menú de tres puntos.
 */
function TarjetaRutaOperativa({
  item, onVer,
}: {
  item: import('@/services/reportes-coordinador-service').RoutePerformance
  onVer: () => void
}) {
  return (
    <article className="px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold text-slate-900 truncate">{item.ruta}</div>
          <div className="text-xs text-slate-500 truncate">{item.cobrador}</div>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <span className={cn(
            'text-xs font-bold px-2 py-0.5 rounded-full border',
            COLOR_DE_ETIQUETA[nivelDeEficiencia(item.eficiencia)],
          )}>
            {textoDeEficiencia(item.eficiencia)}
          </span>
          <MenuAcciones
            etiqueta={`Acciones de ${item.ruta}`}
            acciones={[{ etiqueta: 'Ver detalles', icono: <Eye className="h-4 w-4" />, onClick: onVer }]}
          />
        </div>
      </div>

      <div className="mt-3 w-full bg-slate-100 rounded-full h-2 overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-all duration-500', COLOR_DE_BARRA[nivelDeEficiencia(item.eficiencia)])}
          style={{ width: `${anchoDeBarraDeEficiencia(item.eficiencia)}%` }}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="bg-slate-50 p-3 rounded-xl min-w-0">
          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Recaudado</p>
          <p className="font-black text-slate-900 tabular-nums">{formatCurrency(item.recaudado)}</p>
        </div>
        <div className="bg-slate-50 p-3 rounded-xl min-w-0">
          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Meta</p>
          <p className="font-black text-slate-700 tabular-nums">{formatCurrency(item.meta)}</p>
        </div>
      </div>

      <div className="mt-2 flex gap-4 text-xs text-slate-600 font-medium">
        <span>Préstamos nuevos: <b className="text-slate-800">{item.nuevosPrestamos}</b></span>
        <span>Clientes nuevos: <b className="text-slate-800">{item.nuevosClientes}</b></span>
      </div>
    </article>
  )
}
