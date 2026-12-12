'use client'
import { formatFechaBogota, formatHoraBogota } from '@/lib/format-date'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { numero, objeto, texto } from '@/lib/valores-de-api'
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh'
import {
  Search,
  Filter,
  User,
  Wallet,
  Banknote,
  Receipt,
  ReceiptText,
  Undo2,
  X
} from 'lucide-react'
import { formatCurrency, cn } from '@/lib/utils'
// El `Pago` de mas abajo es el modelo de vista de ESTA pantalla; este es el
// del dominio, que es lo que llega de la API.
import type { PagoParcial } from '@/types/domain'
import { Portal } from '@/components/dashboards/shared/CobradorElements'
import { ExportButton } from '@/components/ui/ExportButton'
import { pagosService } from '@/services/pagos-service'
import { exportService } from '@/services/export-service'
import { getGastos, type Gasto } from '@/services/contabilidad-service'
import { getOfflineDb } from '@/lib/offline/offlineDb'
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'
import { toast } from 'sonner'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { TimeFilter, TimeFilterPeriod } from '@/components/ui/TimeFilter'
import PagoDetalleModal from '@/components/dashboards/shared/PagoDetalleModal'
import HistorialPagosRevertidos from '@/components/dashboards/shared/HistorialPagosRevertidos'
import { useAuth } from '@/hooks/useAuth'
import FiltroRuta from '@/components/filtros/FiltroRuta'
// Se usa el paginador compartido en vez de uno propio: el de aquí estaba
// declarado dentro del componente, así que React lo trataba como un tipo nuevo
// en cada render y remontaba la tabla entera.
import PaginadorCompartido from '@/components/ui/Paginador'
import { Skeleton, SkeletonTabla } from '@/components/ui/Skeleton'
import { mensajeDeError } from '@/lib/mensaje-de-error'

type EstadoPago = 'completado' | 'pendiente' | 'fallido' | 'en_revision'

interface Pago {
  pagoId: string
  id: string
  fecha: string
  cliente: string
  cobrador: string
  registradoPor?: string
  ruta: string
  rutaId?: string
  monto: number
  capital: number
  interes: number
  mora: number
  metodo: string
  estado: EstadoPago
  fechaOperativaRuta?: string | null
  origenGestion?: string | null
}

/*
 * Cuanto se le pide al servidor de una vez.
 *
 * Eran 500 pagos y 500 gastos, y esta pantalla pagina EN LOCAL de veinte en
 * veinte: con 2.000 pagos en el historial se veian 500, el paginador decia
 * «25 paginas» y no habia manera de llegar al pago 501. Un techo silencioso,
 * y en la pantalla donde se audita el dinero.
 *
 * Los dos endpoints mandan el total del conjunto —`paginacion.total` y
 * `meta.total`— y los dos se tiraban a la basura. Ahora se guardan y el
 * resumen del paginador DICE cuando lo que se ve es un tope.
 *
 * Lo correcto a futuro es paginar en el servidor: hay filtros que esta
 * pantalla calcula en local (busqueda, cobrador, metodo), asi que antes hay
 * que subirlos al backend.
 */
const LIMITE_DE_LA_PETICION = 2000

const formatFechaPago = (fechaRaw: string) => {
  const d = new Date(fechaRaw)
  if (Number.isNaN(d.getTime())) return fechaRaw
  const fecha = formatFechaBogota(d, { day: '2-digit', month: 'short', year: 'numeric' })
  const hora = formatHoraBogota(d, { hour: '2-digit', minute: '2-digit', hour12: true })
  return `${fecha} • ${hora}`
}

const getCategoriaGasto = (gasto: Gasto | null | undefined) => {
  const categoria = String(gasto?.categoria || '').trim()
  return categoria || 'Sin categoría registrada'
}

type GrupoGastosCobrador = { cobradorId: string; cobrador: string; ruta: string; total: number; count: number; gastos: Gasto[] }

function SeccionGastos({ totalGastos, grupos, totalRegistros, totalServidor, cargando, onVerGasto }: Readonly<{
  totalGastos: number
  grupos: GrupoGastosCobrador[]
  totalRegistros: number
  totalServidor: number | null
  cargando: boolean
  onVerGasto: (gasto: Gasto) => void
}>) {
  return (
    <>
      {/* KPI Gastos */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Total Gastos</p>
          <p className="text-xl font-black text-rose-600">{formatCurrency(totalGastos)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Cobradores</p>
          <p className="text-xl font-black text-slate-900">{grupos.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 md:col-span-1">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Registros</p>
          <p className="text-xl font-black text-slate-900">{totalRegistros}</p>
          {/*
            * Si el servidor tiene mas gastos de los que se pidieron, este
            * contador —y el «Total Gastos» de al lado— hablan solo de lo
            * cargado. Decirlo es la diferencia entre una cifra incompleta
            * y una cifra falsa.
            */}
          {(totalServidor ?? 0) > LIMITE_DE_LA_PETICION && (
            <p className="text-[10px] font-bold text-amber-600 mt-0.5">
              de {totalServidor} · acote por ruta para ver el resto
            </p>
          )}
        </div>
      </div>

      {/* Lista de cobradores con gastos */}
      {cargando && (
        <div className="space-y-2" aria-busy="true">
          <span className="sr-only">Cargando…</span>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      )}
      {!cargando && grupos.length === 0 && (
        <div className="flex flex-col items-center justify-center py-12 gap-3">
          <div className="shrink-0 p-4 bg-slate-50 rounded-2xl border border-slate-100">
            <ReceiptText className="h-7 w-7 text-slate-300" />
          </div>
          <p className="text-sm font-bold text-slate-400">No hay gastos registrados</p>
        </div>
      )}
      {!cargando && grupos.length > 0 && (
        <div className="space-y-3">
          {grupos.map((c) => (
            <div
              key={c.cobradorId}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden hover:border-slate-300 transition-all cursor-pointer"
              onClick={() => { if (c.gastos.length === 1) onVerGasto(c.gastos[0]) }}
            >
              <div className="flex items-center gap-3 px-4 py-3">
                <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
                  <User className="h-4 w-4 text-rose-500" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-black text-slate-900 truncate">{c.cobrador}</p>
                  <p className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">
                    {c.ruta} · {c.count} gasto{c.count !== 1 ? 's' : ''}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-black text-rose-600">{formatCurrency(c.total)}</p>
                  <p className="text-[9px] text-rose-400 font-bold uppercase tracking-widest">Gastado</p>
                </div>
              </div>

              {/* Desglose de gastos del cobrador */}
              <div className="border-t border-slate-100 px-4 py-2 bg-slate-50/50 space-y-1.5">
                {c.gastos.slice(0, 5).map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-white transition-colors cursor-pointer"
                    onClick={(e) => { e.stopPropagation(); onVerGasto(g) }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={cn(
                          "text-[8px] font-black uppercase px-1.5 py-0.5 rounded",
                          g.estado === 'APROBADO' ? "bg-emerald-100 text-emerald-700" :
                          g.estado === 'RECHAZADO' ? "bg-rose-100 text-rose-700" :
                          "bg-amber-100 text-amber-700"
                        )}>
                          {g.estado}
                        </span>
                        <span className="text-[10px] font-bold text-slate-600 truncate">{g.descripcion || g.tipo}</span>
                      </div>
                      <p className="text-[9px] text-slate-400 mt-0.5">
                        {getCategoriaGasto(g)} · {formatFechaPago(g.fecha)}
                        {g.registradoPor && `${g.registradoPor.nombres} ${g.registradoPor.apellidos}` !== g.cobrador && (
                          <span className="font-semibold text-indigo-500"> · Reg: {g.registradoPor.nombres} {g.registradoPor.apellidos}</span>
                        )}
                      </p>
                    </div>
                    <span className="text-xs font-black text-rose-600 shrink-0 ml-2">{formatCurrency(g.monto)}</span>
                  </div>
                ))}
                {c.gastos.length > 5 && (
                  <p className="text-[10px] text-slate-400 font-bold text-center py-1">
                    +{c.gastos.length - 5} más...
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

const HistorialPagosPage = () => {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { user } = useAuth()
  const puedeReversar = user?.rol === 'ADMIN' || user?.rol === 'SUPER_ADMINISTRADOR'
  const period = (searchParams.get('period') as TimeFilterPeriod) || 'today'

  const handlePeriodChange = (newPeriod: TimeFilterPeriod) => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('period', newPeriod)
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }

  const [busqueda, setBusqueda] = useState('')
  const [paginaActual, setPaginaActual] = useState(1)
  const [totalPagosServidor, setTotalPagosServidor] = useState<number | null>(null)
  const [totalGastosServidor, setTotalGastosServidor] = useState<number | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [pagos, setPagos] = useState<Pago[]>([])
  const [showDetallePago, setShowDetallePago] = useState(false)
  const [detallePagoId, setDetallePagoId] = useState<string | null>(null)

  // Pestañas y gastos
  const [tabGuardada, setTabGuardada] = useState<'pagos' | 'gastos' | 'revertidos'>('pagos')
  const tab = tabGuardada === 'revertidos' && !puedeReversar ? 'pagos' : tabGuardada
  const [gastos, setGastos] = useState<Gasto[]>([])
  const [isLoadingGastos, setIsLoadingGastos] = useState(true)
  const [gastoDetalle, setGastoDetalle] = useState<Gasto | null>(null)
  const [filtroRutaId, setFiltroRutaId] = useState<string | null>(null)

  const handleExportExcel = async () => {
    try {
      await exportService.exportPayments('excel')
      toast.success('Historial de pagos Excel descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar historial de pagos'))
    }
  }

  const handleExportPDF = async () => {
    try {
      await exportService.exportPayments('pdf')
      toast.success('Historial de pagos PDF descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar historial de pagos'))
    }
  }

  const handleExportGastosExcel = async () => {
    try {
      await exportService.downloadFile('accounting/gastos/export', { format: 'excel' }, 'gastos.xlsx')
      toast.success('Gastos Excel descargado')
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar gastos'))
    }
  }

  const handleExportGastosPDF = async () => {
    try {
      await exportService.downloadFile('accounting/gastos/export', { format: 'pdf' }, 'gastos.pdf')
      toast.success('Gastos PDF descargado')
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar gastos PDF'))
    }
  }

  const loadPagos = useCallback(async () => {
      setIsLoading(true)
      try {
        const resp = await pagosService.obtenerPagos({
          limit: LIMITE_DE_LA_PETICION,
          rutaId: filtroRutaId || undefined,
        })
        // El total del conjunto, que llegaba y se tiraba: es lo unico que
        // permite decir cuando lo que se ve es un tope y no todo.
        setTotalPagosServidor(resp?.paginacion?.total ?? null)
        const data = resp?.pagos || resp || []
        const mapped: Pago[] = (Array.isArray(data) ? data : []).map((p: PagoParcial) => {
          const montoTotal = Number(p?.montoTotal ?? 0)

          // El desglose sale de `detalles`, una fila por cuota cubierta, porque
          // un mismo pago puede repartirse entre varias. El modelo Pago solo
          // guarda `montoTotal`: no tiene capital ni interes propios.
          //
          // Antes esto empezaba leyendo `p.montoCapital`, `p.montoInteres` y
          // `p.montoMora`, que el backend no manda nunca, y caia a `detalles`
          // solo si los tres daban cero. Como siempre daban cero, la rama de
          // respaldo era la unica que se ejecutaba: las cifras salian bien, pero
          // leyendo el codigo parecia que el pago traia su propio desglose.
          const detalles = Array.isArray(p?.detalles) ? p.detalles : []
          const capital = detalles.reduce((acc: number, d) => acc + Number(d?.montoCapital || 0), 0)
          const interes = detalles.reduce((acc: number, d) => acc + Number(d?.montoInteres || 0), 0)
          const mora = detalles.reduce((acc: number, d) => acc + Number(d?.montoInteresMora || 0), 0)

          const monto = montoTotal > 0 ? montoTotal : capital + interes + mora

          return {
            pagoId: p.id || '',
            id: p.numeroPago || p.id || '',
            fecha: p.fechaPago || p.creadoEn || '',
            cliente: p.cliente ? `${p.cliente.nombres} ${p.cliente.apellidos}` : (p.clienteId || ''),
            cobrador: p.cobrador ? `${p.cobrador.nombres} ${p.cobrador.apellidos}` : (p.cobradorId || ''),
            // Quien digito el pago; distinto del cobrador cuando lo registro
            // oficina/coordinador/supervisor en nombre de la ruta.
            registradoPor: p.registradoPor
              ? `${p.registradoPor.nombres} ${p.registradoPor.apellidos}`
              : '',
            rutaId: p.rutaId || p.ruta?.id || undefined,
            // Antes terminaba en `|| p.ruta`: si la ruta llegaba sin `nombre`,
            // esto metia el OBJETO en una columna de texto y la tabla mostraba
            // "[object Object]". El backend siempre manda el nombre, asi que no
            // llego a verse, pero bastaba con que un endpoint lo omitiera.
            ruta: p.ruta?.nombre || '',
            monto,
            capital,
            interes,
            mora,
            metodo: p.metodoPago || 'Efectivo',
            estado: (p.estado || 'completado').toLowerCase() as EstadoPago,
            fechaOperativaRuta: p.fechaOperativaRuta || null,
            origenGestion: p.origenGestion || null,
          }
        })
        setPagos(mapped)
      } catch (err) {
        console.error('Error cargando historial de pagos:', err)
        try {
          const db = await getOfflineDb();
          const offQueue = await db.getAll('offline-queue');
          // `OfflineQueueItem.data` es `unknown` de verdad: en la cola conviven los
          // cuerpos de todas las operaciones. Se lee con los conversores en vez de por
          // un `any`.
          const pagosOffline: Pago[] = offQueue
            .filter((q) => q.type === 'pago')
            .map((q) => {
              const datos = objeto(q.data)
              return {
                pagoId: texto(datos.pagoId) || texto(datos.id) || q.id,
                id: q.id,
                fecha: q.createdAt || toBogotaDateTimeOffsetIso(new Date()),
                cliente: q.description || '',
                cobrador: '',
                ruta: '',
                monto: numero(datos.montoTotal) || 0,
                capital: numero(datos.montoCapital) || 0,
                interes: numero(datos.montoInteres) || 0,
                mora: numero(datos.montoMora) || 0,
                metodo: 'Efectivo',
                estado: (q.status === 'completed' ? 'completado' : 'pendiente') as EstadoPago,
                fechaOperativaRuta: texto(datos.fechaOperativaRuta) || null,
                origenGestion: texto(datos.origenGestion) || null,
              }
            });
          if (pagosOffline.length > 0) setPagos(pagosOffline);
        } catch { /* ignore */ }
      } finally {
        setIsLoading(false)
      }
    }, [filtroRutaId])

  useEffect(() => { loadPagos() }, [loadPagos])

  const loadGastos = useCallback(async () => {
    setIsLoadingGastos(true)
    try {
      const resp = await getGastos({
        limit: LIMITE_DE_LA_PETICION,
        rutaId: filtroRutaId || undefined,
      })
      setGastos(resp.data || [])
      setTotalGastosServidor(resp?.meta?.total ?? null)
    } catch {
      setGastos([])
    } finally {
      setIsLoadingGastos(false)
    }
  }, [filtroRutaId])

  useEffect(() => { loadGastos() }, [loadGastos])
  useRealtimeData(['gastos_actualizados'], loadGastos)

  // Si cambian filtros/búsqueda, volvemos a la página 1 para evitar páginas vacías
  useEffect(() => {
    setPaginaActual(1)
  }, [busqueda, period, filtroRutaId, tab])

  // Tiempo real: escucha nuevos pagos registrados
  useRealtimeData(['pagos_actualizados', 'prestamos_actualizados'], loadPagos)
  usePageFocusRefresh(loadPagos)

  const getDateRangeForPeriod = (p: TimeFilterPeriod) => {
    const ahora = new Date()
    let inicio = new Date(ahora)

    if (p === 'today') {
      inicio.setHours(0, 0, 0, 0)
    } else if (p === 'week') {
      inicio.setDate(ahora.getDate() - 6)
      inicio.setHours(0, 0, 0, 0)
    } else if (p === 'month') {
      inicio.setMonth(ahora.getMonth(), 1)
      inicio.setHours(0, 0, 0, 0)
    } else if (p === 'year') {
      inicio = new Date(ahora.getFullYear(), 0, 1)
      inicio.setHours(0, 0, 0, 0)
    }

    return { start: inicio, end: ahora }
  }

  const { start, end } = getDateRangeForPeriod(period)

  // Gastos agrupados por cobrador (hooks antes de early return)
  const gastosPorCobrador = useMemo(() => {
    const map = new Map<string, { cobradorId: string; cobrador: string; ruta: string; total: number; count: number; gastos: Gasto[] }>()
    for (const g of gastos) {
      const key = g.cobradorId
      const prev = map.get(key) || { cobradorId: g.cobradorId, cobrador: g.cobrador, ruta: g.ruta, total: 0, count: 0, gastos: [] as Gasto[] }
      prev.total += Number(g.monto || 0)
      prev.count += 1
      prev.gastos.push(g)
      map.set(key, prev)
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total)
  }, [gastos])

  const gastosFiltrados = useMemo(() => gastos.filter((g) => {
    if (busqueda && !`${g.cobrador} ${g.ruta} ${g.descripcion} ${g.tipo} ${getCategoriaGasto(g)}`
      .toLowerCase().includes(busqueda.toLowerCase())) return false
    if (g.fecha) {
      const f = new Date(g.fecha)
      if (!Number.isNaN(f.getTime()) && (f < start || f > end)) return false
    }
    return true
  }), [gastos, busqueda, start, end])

  const gastosPorCobradorFiltrado = useMemo(() => {
    const ids = new Set(gastosFiltrados.map(g => g.cobradorId))
    const gastoIds = new Set(gastosFiltrados.map(g => g.id))
    return gastosPorCobrador.filter(c => ids.has(c.cobradorId)).map(c => ({
      ...c,
      gastos: c.gastos.filter(g => gastoIds.has(g.id)),
      total: c.gastos.filter(g => gastoIds.has(g.id)).reduce((s, g) => s + Number(g.monto || 0), 0),
      count: c.gastos.filter(g => gastoIds.has(g.id)).length,
    }))
  }, [gastosPorCobrador, gastosFiltrados])

  const totalGastos = useMemo(() => gastosFiltrados.reduce((s, g) => s + Number(g.monto || 0), 0), [gastosFiltrados])

  if (isLoading) {
    // Antes era una animacion a pantalla completa: tapaba la pantalla entera y
    // al terminar todo aparecia de golpe. El esqueleto mantiene el sitio.
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <Skeleton className="h-8 w-64" />
        <SkeletonTabla filas={8} columnas={6} />
      </div>
    )
  }

  const getEstadoChipClasses = (estado: EstadoPago) => {
    if (estado === 'completado') return 'bg-emerald-50 text-emerald-700 border-emerald-100'
    if (estado === 'pendiente') return 'bg-amber-50 text-amber-700 border-amber-100'
    if (estado === 'fallido') return 'bg-rose-50 text-rose-600 border-rose-100';
    return 'bg-sky-50 text-sky-700 border-sky-100'
  }

  const esPagoRegularizado = (pago: Pago) =>
    String(pago.origenGestion || '').toUpperCase() === 'CIERRE_PENDIENTE'

  const regularizadoBadge = (pago: Pago) => {
    if (!esPagoRegularizado(pago)) return null
    return (
      <span className="mt-1 inline-flex w-fit items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-700">
        Regularizado · Jornada {pago.fechaOperativaRuta || 'sin fecha'}
      </span>
    )
  }

  const pagosFiltrados = pagos.filter((pago) => {
    if (pago.fecha) {
      const fechaPago = new Date(pago.fecha)
      if (!Number.isNaN(fechaPago.getTime())) {
        if (fechaPago < start || fechaPago > end) return false
      }
    }

    if (
      busqueda &&
      !`${pago.id} ${pago.cliente} ${pago.cobrador} ${pago.registradoPor || ''} ${pago.ruta} ${pago.fechaOperativaRuta || ''} ${esPagoRegularizado(pago) ? 'regularizado cierre pendiente' : ''}`
        .toLowerCase()
        .includes(busqueda.toLowerCase())
    ) {
      return false
    }
    if (filtroRutaId && pago.rutaId !== filtroRutaId) return false
    return true
  })

  const ITEMS_PER_PAGE = 20 // Mostrar más ítems ya que es tabla densa
  const totalPages = Math.max(1, Math.ceil(pagosFiltrados.length / ITEMS_PER_PAGE))

  /*
   * El resumen dice la verdad cuando el servidor tiene mas de lo que cabe.
   * Sin esto, 500 de 2.000 se veia igual que 41 de 41.
   */
  const hayTopeDePagos = (totalPagosServidor ?? 0) > LIMITE_DE_LA_PETICION

  const paginaSegura = Math.min(Math.max(1, paginaActual), totalPages)
  const startIdx = (paginaSegura - 1) * ITEMS_PER_PAGE
  const endIdx = startIdx + ITEMS_PER_PAGE
  const pagosPaginados = pagosFiltrados.slice(startIdx, endIdx)

  const resumenDelPaginador = hayTopeDePagos
    ? `Mostrando ${pagosPaginados.length} · se cargaron ${pagosFiltrados.length} de ${totalPagosServidor} pagos · acote por ruta o fecha para ver el resto`
    : `Mostrando ${pagosPaginados.length} de ${pagosFiltrados.length}`

  const kpis = (() => {
    const count = pagosFiltrados.length
    const total = pagosFiltrados.reduce((acc, p) => acc + Number(p.monto || 0), 0)
    const efectivo = pagosFiltrados
      .filter((p) => String(p.metodo || '').toUpperCase() !== 'TRANSFERENCIA')
      .reduce((acc, p) => acc + Number(p.monto || 0), 0)
    const transferencia = pagosFiltrados
      .filter((p) => String(p.metodo || '').toUpperCase() === 'TRANSFERENCIA')
      .reduce((acc, p) => acc + Number(p.monto || 0), 0)
    const promedio = count > 0 ? total / count : 0
    return { count, total, efectivo, transferencia, promedio }
  })()

  const openDetallePago = (pagoId: string) => {
    if (!pagoId) return
    setDetallePagoId(pagoId)
    setShowDetallePago(true)
  }

  return (
    <div className="min-h-screen bg-slate-50 relative" style={{
      backgroundImage: `
        linear-gradient(to right, #e2e8f0 1px, transparent 1px),
        linear-gradient(to bottom, #e2e8f0 1px, transparent 1px)
      `,
      backgroundSize: '24px 24px'
    }}>
      <div className="relative z-10 w-full p-4 md:p-8 space-y-6 md:space-y-8">
        <header className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between mb-8">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 self-start rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600 tracking-wide font-bold border border-slate-200">
              <Banknote className="h-3.5 w-3.5" />
              <span>Historial de Pagos y Gastos</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Historial </span><span className="text-orange-500">de Pagos y Gastos</span>
            </h1>
            <p className="text-sm text-slate-500 font-medium">
              Consulta de recaudos con desglose y gastos por cobrador.
            </p>
          </div>

          {tab !== 'revertidos' && <div className="flex items-start gap-3">
            <TimeFilter activePeriod={period} onPeriodChange={handlePeriodChange} />
            {tab === 'pagos' ? (
              <ExportButton 
                label="Exportar" 
                onExportExcel={handleExportExcel} 
                onExportPDF={handleExportPDF} 
              />
            ) : (
              <ExportButton 
                label="Exportar" 
                onExportExcel={handleExportGastosExcel} 
                onExportPDF={handleExportGastosPDF} 
              />
            )}
          </div>}
        </header>

        {/* Pestañas */}
        <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl w-fit">
          <button
            aria-pressed={tab === 'pagos'}
            onClick={() => { setTabGuardada('pagos'); setPaginaActual(1); }}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold transition-all',
              tab === 'pagos'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            )}
          >
            <Wallet className="h-4 w-4" />
            Pagos
          </button>
          <button
            aria-pressed={tab === 'gastos'}
            onClick={() => { setTabGuardada('gastos'); setPaginaActual(1); }}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold transition-all',
              tab === 'gastos'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
            )}
          >
            <ReceiptText className="h-4 w-4" />
            Gastos
          </button>
          {puedeReversar && (
            <button type="button" aria-pressed={tab === 'revertidos'} onClick={() => setTabGuardada('revertidos')}
              className={cn('flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold',
                tab === 'revertidos' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:bg-slate-50')}>
              <Undo2 className="h-4 w-4" aria-hidden="true" /> Revertidos
            </button>
          )}
        </div>

        {tab === 'revertidos' ? (
          <HistorialPagosRevertidos onVerDetalle={id => {
            setDetallePagoId(id)
            setShowDetallePago(true)
          }} />
        ) : <section className="space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-1 gap-3">
              <div className="relative flex-1 max-w-md">
                <div className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                  <Search className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar recibo, cliente, cobrador..."
                  className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-4 py-2 text-sm font-medium text-slate-700 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all shadow-sm"
                />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-slate-400">
              <Filter className="h-4 w-4" />
              <span>Filtros</span>
            </div>
            <FiltroRuta
              selectedRutaId={filtroRutaId}
              onRutaChange={setFiltroRutaId}
              showAllOption
              layout="wrap"
              hideLabel={false}
            />
          </div>

          {/* TABLA DENSA (DESKTOP) - PAGOS */}
          {tab === 'pagos' && (
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 uppercase tracking-wider font-bold">
                    <th className="px-4 py-2.5 text-left">Recibo / Fecha</th>
                    <th className="px-4 py-2.5 text-left">Cliente</th>
                    <th className="px-4 py-2.5 text-left">Cobrador / Ruta</th>
                    <th className="px-4 py-2.5 text-right">Capital</th>
                    <th className="px-4 py-2.5 text-right">Interés</th>
                    <th className="px-4 py-2.5 text-right">Mora</th>
                    <th className="px-4 py-2.5 text-right bg-blue-50/50">Total Pagado</th>
                    <th className="px-4 py-2.5 text-center">Método</th>
                    <th className="px-4 py-2.5 text-center">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagosPaginados.map((pago) => (
                    <tr
                      key={pago.pagoId}
                      className="hover:bg-slate-50/80 transition-colors cursor-pointer group"
                      onClick={() => openDetallePago(pago.pagoId)}
                    >
                      <td className="px-4 py-2 align-middle">
                        <div className="flex flex-col">
                          <span className="text-xs font-bold text-blue-600">
                            {pago.id}
                          </span>
                          <span className="text-[10px] text-slate-400 font-medium">
                            {formatFechaPago(pago.fecha)}
                          </span>
                          {regularizadoBadge(pago)}
                        </div>
                      </td>
                      <td className="px-4 py-2 align-middle">
                        <span className="text-xs font-bold text-slate-700 truncate block max-w-[150px]">{pago.cliente}</span>
                      </td>
                      <td className="px-4 py-2 align-middle">
                        <div className="flex flex-col">
                          <span className="text-xs font-medium text-slate-700 truncate max-w-[120px]">
                            {pago.cobrador}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {pago.ruta}
                          </span>
                          {pago.registradoPor && pago.registradoPor !== pago.cobrador && (
                            <span className="text-[10px] font-semibold text-indigo-600 truncate max-w-[140px]">
                              Registró: {pago.registradoPor}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2 align-middle text-right">
                        <span className="text-xs font-medium text-slate-600">
                          {formatCurrency(pago.capital)}
                        </span>
                      </td>
                      <td className="px-4 py-2 align-middle text-right">
                        <span className="text-xs font-medium text-slate-600">
                          {formatCurrency(pago.interes)}
                        </span>
                      </td>
                      <td className="px-4 py-2 align-middle text-right">
                        <span className="text-xs font-medium text-slate-600">
                          {pago.mora > 0 ? formatCurrency(pago.mora) : '-'}
                        </span>
                      </td>
                      <td className="px-4 py-2 align-middle text-right bg-blue-50/20">
                        <span className="text-xs font-black text-slate-900">
                          {formatCurrency(pago.monto)}
                        </span>
                      </td>
                      <td className="px-4 py-2 align-middle text-center">
                        <span className="text-[10px] font-bold text-slate-500 uppercase">
                          {pago.metodo}
                        </span>
                      </td>
                      <td className="px-4 py-2 align-middle text-center">
                        <span
                          className={`inline-flex items-center rounded-sm px-1.5 py-0.5 text-[10px] font-bold ${getEstadoChipClasses(
                            pago.estado
                          )}`}
                        >
                          {pago.estado === 'completado' && 'Completado'}
                          {pago.estado === 'pendiente' && 'Pendiente'}
                          {pago.estado === 'fallido' && 'Fallido'}
                          {pago.estado === 'en_revision' && 'En revisión'}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {pagosFiltrados.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-sm font-medium text-slate-500">
                        No se encontraron resultados
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {pagosFiltrados.length > 0 && <PaginadorCompartido pagina={paginaSegura} totalPaginas={totalPages} onCambiar={setPaginaActual} resumen={resumenDelPaginador} className="px-4 py-3" />}
          </div>
          )}

          {/* VISTA CARDS (MOBILE ONLY) - PAGOS */}
          {tab === 'pagos' && (
          <div className="md:hidden space-y-3">
            {pagosPaginados.map((pago) => (
              <div
                key={pago.pagoId}
                className="bg-white border border-slate-200 rounded-xl p-4 active:scale-[0.98] transition-transform"
                onClick={() => openDetallePago(pago.pagoId)}
              >
                <div className="flex justify-between items-start mb-3">
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm text-slate-900 line-clamp-1">{pago.cliente}</h3>
                    <p className="text-[11px] text-slate-500">{pago.id} • {formatFechaPago(pago.fecha)}</p>
                    {regularizadoBadge(pago)}
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${getEstadoChipClasses(pago.estado)}`}>
                    {pago.estado}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 mb-3">
                  <div className="bg-slate-50 p-2 rounded-lg">
                    <p className="text-[10px] text-slate-400 font-bold uppercase">Capital</p>
                    <p className="text-xs font-bold text-slate-700">{formatCurrency(pago.capital)}</p>
                  </div>
                  <div className="bg-slate-50 p-2 rounded-lg">
                    <p className="text-[10px] text-slate-400 font-bold uppercase">Interés + Mora</p>
                    <p className="text-xs font-bold text-slate-700">{formatCurrency(pago.interes + pago.mora)}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                  <div className="text-[11px] text-slate-500">
                    <span className="font-bold text-slate-700">{pago.metodo}</span> • {pago.cobrador}
                    {pago.registradoPor && pago.registradoPor !== pago.cobrador && (
                      <span className="block text-[10px] font-semibold text-indigo-600">
                        Registró: {pago.registradoPor}
                      </span>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] text-blue-600 font-bold uppercase">Total Pagado</p>
                    <p className="text-lg font-black text-slate-900 -mt-1">{formatCurrency(pago.monto)}</p>
                  </div>
                </div>
              </div>
            ))}

            {pagosFiltrados.length === 0 && (
              <div className="py-8 text-center bg-white rounded-xl border border-slate-200">
                <p className="text-sm text-slate-500 font-bold">No hay pagos para mostrar</p>
              </div>
            )}

            {pagosFiltrados.length > 0 && (
              <div className="mt-2 rounded-xl overflow-hidden border border-slate-200">
                <PaginadorCompartido pagina={paginaSegura} totalPaginas={totalPages} onCambiar={setPaginaActual} resumen={resumenDelPaginador} className="px-4 py-3" />
              </div>
            )}
          </div>
          )}

          {/* ==================== PESTAÑA GASTOS ==================== */}
          {tab === 'gastos' && (
            <SeccionGastos
              totalGastos={totalGastos}
              grupos={gastosPorCobradorFiltrado}
              totalRegistros={gastosFiltrados.length}
              totalServidor={totalGastosServidor}
              cargando={isLoadingGastos}
              onVerGasto={setGastoDetalle}
            />
          )}

        </section>}

        <PagoDetalleModal
          isOpen={showDetallePago}
          onClose={() => {
            setShowDetallePago(false)
            setDetallePagoId(null)
          }}
          metadata={{ pagoId: detallePagoId || undefined }}
          onRevertido={puedeReversar && tab === 'pagos' ? () => { void loadPagos() } : undefined}
          puedeCorregirFecha={puedeReversar && tab === 'pagos'}
          onCorregido={() => { void loadPagos() }}
        />

        {/* Modal Detalle Gasto */}
        {gastoDetalle && (
          <Portal>
          <div className="fixed inset-0 capa-modal flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200 motion-reduce:animate-none" onClick={() => setGastoDetalle(null)}>
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 duration-200 ease-out motion-reduce:animate-none" onClick={(e) => e.stopPropagation()}>
              <div className="px-6 pt-6 pb-4 flex items-center justify-between border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-100 flex items-center justify-center">
                    <Receipt className="h-5 w-5 text-rose-500" />
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Detalle Gasto</p>
                    <h3 className="text-sm font-black text-slate-900">{gastoDetalle.numero}</h3>
                  </div>
                </div>
                <button aria-label="Cerrar" onClick={() => setGastoDetalle(null)} className="shrink-0 p-2 hover:bg-slate-100 rounded-full transition-colors">
                  <X className="h-4 w-4 text-slate-400" />
                </button>
              </div>

              <div className="px-6 py-5 space-y-4">
                <div className="flex items-center justify-between p-3 bg-rose-50 rounded-xl border border-rose-100">
                  <span className="text-xs text-rose-600 font-bold">Monto</span>
                  <span className="text-lg font-black text-rose-700">{formatCurrency(gastoDetalle.monto)}</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 bg-slate-50 rounded-xl">
                    <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-1">Cobrador</p>
                    <p className="text-xs font-bold text-slate-700">{gastoDetalle.cobrador}</p>
                  </div>
                  {gastoDetalle.registradoPor && `${gastoDetalle.registradoPor.nombres} ${gastoDetalle.registradoPor.apellidos}` !== gastoDetalle.cobrador && (
                    <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-100">
                      <p className="text-[9px] text-indigo-400 font-bold uppercase tracking-widest mb-1">Registrado por</p>
                      <p className="text-xs font-bold text-indigo-700">{gastoDetalle.registradoPor.nombres} {gastoDetalle.registradoPor.apellidos}</p>
                    </div>
                  )}
                  <div className="p-3 bg-slate-50 rounded-xl">
                    <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-1">Ruta</p>
                    <p className="text-xs font-bold text-slate-700">{gastoDetalle.ruta}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl">
                    <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-1">Tipo</p>
                    <p className="text-xs font-bold text-slate-700">{gastoDetalle.tipo}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl">
                    <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-1">Categoría</p>
                    <p className="text-xs font-bold text-slate-700">{getCategoriaGasto(gastoDetalle)}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl">
                    <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-1">Fecha</p>
                    <p className="text-xs font-bold text-slate-700">{formatFechaPago(gastoDetalle.fecha)}</p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl">
                    <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-1">Estado</p>
                    <span className={cn(
                      "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold",
                      gastoDetalle.estado === 'APROBADO' ? "bg-emerald-50 text-emerald-700" :
                      gastoDetalle.estado === 'RECHAZADO' ? "bg-rose-50 text-rose-700" :
                      "bg-amber-50 text-amber-700"
                    )}>
                      {gastoDetalle.estado}
                    </span>
                  </div>
                </div>

                {gastoDetalle.descripcion && (
                  <div className="p-3 bg-slate-50 rounded-xl">
                    <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mb-1">Descripción</p>
                    <p className="text-xs text-slate-700">{gastoDetalle.descripcion}</p>
                  </div>
                )}
              </div>

              <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/50">
                <button
                  onClick={() => setGastoDetalle(null)}
                  className="w-full py-2.5 text-sm font-bold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-all"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
          </Portal>
        )}
      </div>
    </div>
  )
}

export default HistorialPagosPage
