'use client'

import { useState } from 'react'
import ContenidoPorPeriodo from '@/components/ui/ContenidoPorPeriodo'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { BarChart3, Eye, Loader2 } from 'lucide-react'
import { formatCurrency, cn } from '@/lib/utils'
import { ExportButton } from '@/components/ui/ExportButton'
import FiltroRuta from '@/components/filtros/FiltroRuta'
import DetalleReporteOperativoModal from '@/components/reportes/DetalleReporteOperativoModal'
import { TimeFilter, TimeFilterPeriod } from '@/components/ui/TimeFilter'
import { useReportesCoordinador } from '@/hooks/useReportesCoordinador'
import { toast } from 'sonner'
import { Skeleton, SkeletonTabla } from '@/components/ui/Skeleton'

import { mensajeDeError } from '@/lib/mensaje-de-error'
import {
  nivelDeEficiencia,
  textoDeEficiencia,
} from '@/lib/eficiencia-de-recaudo'

import Cifra from '@/components/ui/Cifra'
import MenuAcciones from '@/components/ui/MenuAcciones'
/**
 * Los colores de cada nivel. Los cortes 80 y 60 estaban escritos aqui y en las
 * otras dos pantallas de reporte; ahora salen de `lib/eficiencia-de-recaudo`.
 */
const COLOR_DE_ETIQUETA: Record<string, string> = {
  buena: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  regular: 'bg-amber-50 text-amber-700 border-amber-100',
  baja: 'bg-rose-50 text-rose-700 border-rose-100',
  'sin-meta': 'bg-slate-50 text-slate-600 border-slate-200',
}

const ReportesCoordinador = () => {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  
  const period = (searchParams.get('period') as TimeFilterPeriod) || 'today'
  const routeId = searchParams.get('rutaId') || undefined
  
  const { loading, error, reportData, periodoCargado, recargar, exportReport } = useReportesCoordinador(period, routeId)
  const [reporteAVisualizar, setReporteAVisualizar] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const handlePeriodChange = (newPeriod: TimeFilterPeriod) => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('period', newPeriod)
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }

  const handleRutaChange = (rutaId: string | null) => {
    const params = new URLSearchParams(searchParams.toString())
    if (rutaId) {
      params.set('rutaId', rutaId)
    } else {
      params.delete('rutaId')
    }
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }

  const handleExportExcel = async () => {
    setExporting(true)
    try {
      await exportReport({ period, routeId }, 'excel')
      toast.success('Reporte Excel exportado correctamente')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar el reporte en Excel'))
    } finally {
      setExporting(false)
    }
  }

  const handleExportPDF = async () => {
    setExporting(true)
    try {
      await exportReport({ period, routeId }, 'pdf')
      toast.success('Reporte PDF exportado correctamente')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar el reporte en PDF'))
    } finally {
      setExporting(false)
    }
  }

  useRealtimeData(
    ['dashboards_actualizados', 'pagos_actualizados', 'prestamos_actualizados'],
    recargar,
  )

  if (error && !reportData) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
        <div className="max-w-md text-center">
          <div className="text-red-600 mb-4 text-lg font-semibold">Error al cargar reportes</div>
          <p className="text-slate-600 mb-6">{error}</p>
          <button
            onClick={recargar}
            className="px-6 py-2 bg-accion text-white rounded-lg hover:bg-accion-fuerte transition-colors"
          >
            Reintentar
          </button>
        </div>
      </div>
    )
  }

  if (!reportData) {
    return (
      <div className="space-y-4 p-4 sm:p-6" aria-busy="true">
        <span className="sr-only">Cargando reportes operativos…</span>
        <Skeleton className="h-8 w-72" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <SkeletonTabla filas={6} columnas={5} />
      </div>
    )
  }

  const rendimientoRutas = reportData?.rendimientoRutas || []
  const totalRecaudo = reportData?.totalRecaudo || 0
  const totalMeta = reportData?.totalMeta || 0
  // Sin `|| 0`: un cero aqui se lee como «no recaudo nada».
  const porcentajeGlobal = reportData?.porcentajeGlobal ?? null
  const totalPrestamosNuevos = reportData?.totalPrestamosNuevos || 0
  const totalAfiliaciones = reportData?.totalAfiliaciones || 0
  const efectividadPromedio = reportData?.efectividadPromedio ?? null

  return (
    <div className="min-h-screen bg-slate-50 relative text-slate-900">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-blue-400 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 w-full p-8 space-y-8">
        <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 border border-slate-200 mb-2">
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Análisis de Operaciones</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Reportes </span><span className="text-orange-500">Operativos</span>
            </h1>
            <p className="text-slate-500 mt-2 font-medium">Consolidado de cobranza, préstamos y clientes captados.</p>
          </div>
          <div className="flex border-b border-slate-200 pb-4">
            <div className="flex items-center gap-3 ml-auto">
              {!loading && !error && (exporting ? (
                <div className="px-4 py-2 bg-blue-100 text-blue-600 rounded-lg flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Exportando...</span>
                </div>
              ) : (
                <ExportButton label="Exportar" onExportExcel={handleExportExcel} onExportPDF={handleExportPDF} />
              ))}
            </div>
          </div>
        </header>

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4 bg-white p-4 rounded-2xl border border-slate-200">
          <h3 className="text-xl font-bold text-slate-800">Desglose por Ruta</h3>
          <div className="flex flex-col md:flex-row items-start md:items-center gap-4">
            <FiltroRuta
              onRutaChange={handleRutaChange}
              selectedRutaId={routeId || null}
              showAllOption={true}
            />
            <TimeFilter activePeriod={period} onPeriodChange={handlePeriodChange} />
          </div>
        </div>

        <ContenidoPorPeriodo periodoMostrado={periodoCargado} periodo={period} cargando={loading} error={error} recargar={recargar}>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm transition-all hover:shadow-md">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Recaudo Total</p>
            <Cifra
              valor={totalRecaudo}
              tamano="grande"
              className="font-bold text-slate-900 mt-1"
            />
            <div className="mt-2 flex items-center gap-2">
              <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 text-[10px] font-bold rounded-full">{textoDeEficiencia(porcentajeGlobal)} eficiencia</span>
            </div>
          </div>
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm transition-all hover:shadow-md">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Préstamos Nuevos</p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">{totalPrestamosNuevos}</h3>
            <p className="text-xs text-slate-500 mt-2">Nuevos préstamos otorgados</p>
          </div>
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm transition-all hover:shadow-md">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Afiliaciones</p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">{totalAfiliaciones}</h3>
            <p className="text-xs text-slate-500 mt-2">Nuevos clientes captados</p>
          </div>
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm transition-all hover:shadow-md">
            <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Efectividad</p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">{textoDeEficiencia(efectividadPromedio)}</h3>
            <p className="text-xs text-slate-500 mt-2">Promedio de rutas</p>
          </div>
        </div>


        <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200">
            <h3 className="font-bold text-slate-800">Rendimiento Detallado de Cobradores</h3>
          </div>
          <div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50/50 text-xs text-slate-400 uppercase font-bold">
                <tr>
                  <th className="px-6 py-4">Ruta / Cobrador</th>
                  <th className="px-6 py-4 text-right">Meta</th>
                  <th className="px-6 py-4 text-right">Recaudo</th>
                  <th className="px-6 py-4 text-center">Eficiencia</th>
                  <th className="px-6 py-4 text-center">Nuevos</th>
                  <th className="px-6 py-4 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                {rendimientoRutas.length > 0 ? (
                  rendimientoRutas.map(r => (
                    <tr key={r.id} className="hover:bg-slate-50/50">
                      <td className="px-6 py-4">
                        <p className="font-bold text-slate-900">{r.ruta}</p>
                        <p className="text-xs text-slate-500">{r.cobrador}</p>
                      </td>
                      <td className="px-6 py-4 text-right">{formatCurrency(r.meta)}</td>
                      <td className="px-6 py-4 text-right font-bold text-slate-900">{formatCurrency(r.recaudado)}</td>
                      <td className="px-6 py-4 text-center">
                        <span className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-bold border",
                          COLOR_DE_ETIQUETA[nivelDeEficiencia(r.eficiencia)]
                        )}>
                          {textoDeEficiencia(r.eficiencia)}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <div className="flex flex-col text-[10px]">
                          <span>Préstamos: {r.nuevosPrestamos}</span>
                          <span>Clientes: {r.nuevosClientes}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button 
                          onClick={() => setReporteAVisualizar(r.id)} 
                          className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                          aria-label={`Ver detalles de ${r.ruta}`}
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-slate-500">
                      No hay datos disponibles para el período seleccionado
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {/* Móvil: cada ruta es una tarjeta; el detalle va en el menú */}
          {rendimientoRutas.length > 0 && (
            <div className="md:hidden divide-y divide-slate-100">
              {rendimientoRutas.map((r) => (
                <TarjetaRendimientoRuta
                  key={r.id}
                  ruta={r}
                  onVer={() => setReporteAVisualizar(r.id)}
                />
              ))}
            </div>
          )}
          </div>
        </section>
        </ContenidoPorPeriodo>

        {reporteAVisualizar && (
          <DetalleReporteOperativoModal
            id={reporteAVisualizar}
            onClose={() => setReporteAVisualizar(null)}
          />
        )}
      </div>
    </div>
  )
}

export default ReportesCoordinador

/**
 * Tarjeta móvil del rendimiento de una ruta: ruta y cobrador arriba, badge de
 * eficiencia con color, recaudado y meta siempre visibles; el detalle va en
 * el menú de tres puntos.
 */
function TarjetaRendimientoRuta({
  ruta, onVer,
}: {
  ruta: import('@/services/reportes-coordinador-service').RoutePerformance
  onVer: () => void
}) {
  return (
    <article className="px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold text-slate-900 truncate">{ruta.ruta}</div>
          <div className="text-xs text-slate-500 truncate">{ruta.cobrador}</div>
        </div>
        <span className={cn(
          "px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0",
          COLOR_DE_ETIQUETA[nivelDeEficiencia(ruta.eficiencia)]
        )}>
          {textoDeEficiencia(ruta.eficiencia)}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="bg-slate-50 p-3 rounded-xl min-w-0">
          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Recaudado</p>
          <p className="font-black text-slate-900 tabular-nums">{formatCurrency(ruta.recaudado)}</p>
        </div>
        <div className="bg-slate-50 p-3 rounded-xl min-w-0">
          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Meta</p>
          <p className="font-black text-slate-700 tabular-nums">{formatCurrency(ruta.meta)}</p>
        </div>
      </div>

      <div className="mt-2 flex gap-4 text-xs text-slate-600 font-medium">
        <span>Préstamos nuevos: <b className="text-slate-800">{ruta.nuevosPrestamos}</b></span>
        <span>Clientes nuevos: <b className="text-slate-800">{ruta.nuevosClientes}</b></span>
      </div>

      {ruta.montoNuevosPrestamos > 0 && (
        <div className="mt-2 text-xs text-slate-600 font-medium">
          Monto préstamos nuevos: <b className="text-slate-800 tabular-nums">{formatCurrency(ruta.montoNuevosPrestamos)}</b>
        </div>
      )}

      <div className="mt-3 flex justify-end">
        <MenuAcciones
          etiqueta={`Acciones de ${ruta.ruta}`}
          acciones={[{ etiqueta: 'Ver detalles', icono: <Eye className="h-4 w-4" />, onClick: onVer }]}
        />
      </div>
    </article>
  )
}
