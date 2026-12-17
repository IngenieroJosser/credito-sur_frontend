'use client'
import Buscador from '@/components/ui/Buscador'
import { formatFechaBogota, formatHoraBogota } from '@/lib/format-date'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { numero, objeto, texto } from '@/lib/valores-de-api'
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh'
import {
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
import {
  getGastosPorCobrador,
  type Gasto,
  type GrupoGastosCobrador,
} from '@/services/contabilidad-service'
import { getOfflineDb } from '@/lib/offline/offlineDb'
import { toBogotaDateTimeOffsetIso, getBogotaDateKey } from '@/lib/rutas-core'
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
import Cifra from '@/components/ui/Cifra'
import { Skeleton, SkeletonTabla } from '@/components/ui/Skeleton'
import { mensajeDeError } from '@/lib/mensaje-de-error'

type EstadoPago = 'completado' | 'pendiente' | 'fallido' | 'en_revision'

interface Pago {
  pagoId: string
  id: string
  fecha: string
  cliente: string
  /** "P-2024-00125 · Efectivo": a que credito aplico el abono. */
  credito: string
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
 * La paginación es del SERVIDOR: búsqueda, período y ruta filtran en la
 * base de datos antes de cortar la página, y los totales (count, suma,
 * efectivo/transferencia) se calculan sobre el conjunto filtrado completo.
 * Ya no se descargan miles de registros al navegador para paginar en local.
 */
const ITEMS_POR_PAGINA = 20
const GRUPOS_POR_PAGINA = 10

/*
 * De `PagoParcial` (lo que devuelve la API) al `Pago` de vista de esta
 * pantalla.
 */
const mapearPago = (p: PagoParcial): Pago => {
  const montoTotal = Number(p?.montoTotal ?? 0)

  // El desglose sale de `detalles`, una fila por cuota cubierta, porque
  // un mismo pago puede repartirse entre varias. El modelo Pago solo
  // guarda `montoTotal`: no tiene capital ni interes propios.
  const detalles = Array.isArray(p?.detalles) ? p.detalles : []
  const capital = detalles.reduce((acc: number, d) => acc + Number(d?.montoCapital || 0), 0)
  const interes = detalles.reduce((acc: number, d) => acc + Number(d?.montoInteres || 0), 0)
  const mora = detalles.reduce((acc: number, d) => acc + Number(d?.montoInteresMora || 0), 0)

  const monto = montoTotal > 0 ? montoTotal : capital + interes + mora

  // El credito al que aplico el abono: sin el, un cliente con varios creditos
  // dejaba filas indistinguibles en el historial.
  const numeroPrestamo = texto(p?.prestamo?.numeroPrestamo)
  const tipoCredito =
    p?.prestamo?.tipoPrestamo === 'ARTICULO' ? 'Artículo' : 'Efectivo'
  const credito = numeroPrestamo
    ? `${numeroPrestamo} · ${tipoCredito}`
    : ''

  return {
    pagoId: p.id || '',
    id: p.numeroPago || p.id || '',
    fecha: p.fechaPago || p.creadoEn || '',
    cliente: p.cliente ? `${p.cliente.nombres} ${p.cliente.apellidos}` : (p.clienteId || ''),
    credito,
    cobrador: p.cobrador ? `${p.cobrador.nombres} ${p.cobrador.apellidos}` : (p.cobradorId || ''),
    // Quien digito el pago; distinto del cobrador cuando lo registro
    // oficina/coordinador/supervisor en nombre de la ruta.
    registradoPor: p.registradoPor
      ? `${p.registradoPor.nombres} ${p.registradoPor.apellidos}`
      : '',
    rutaId: p.rutaId || p.ruta?.id || undefined,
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
}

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

function SeccionGastos({ totalGastos, totalCobradores, totalRegistros, grupos, cargando, pagina, totalPaginas, onCambiarPagina, onVerGasto }: Readonly<{
  totalGastos: number
  totalCobradores: number
  totalRegistros: number
  grupos: GrupoGastosCobrador[]
  cargando: boolean
  pagina: number
  totalPaginas: number
  onCambiarPagina: (pagina: number) => void
  onVerGasto: (gasto: Gasto) => void
}>) {
  return (
    <>
      {/* KPI Gastos: todas las cifras son del conjunto filtrado completo */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Total Gastos</p>
          <Cifra valor={Number(totalGastos)} tamano="grande" as="p" className="font-black text-rose-600" />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Cobradores</p>
          <p className="text-xl font-black text-slate-900">{totalCobradores}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 md:col-span-1">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Registros</p>
          <p className="text-xl font-black text-slate-900">{totalRegistros}</p>
        </div>
      </div>

      {/* Lista de cobradores con gastos */}
      {cargando && grupos.length === 0 && (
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
      {grupos.length > 0 && (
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
                {c.count > Math.min(c.gastos.length, 5) && (
                  <p className="text-[10px] text-slate-400 font-bold text-center py-1">
                    +{c.count - Math.min(c.gastos.length, 5)} más...
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {grupos.length > 0 && (
        <PaginadorCompartido
          pagina={pagina}
          totalPaginas={totalPaginas}
          onCambiar={onCambiarPagina}
          resumen={`Mostrando ${grupos.length} de ${totalCobradores} cobradores`}
          className="px-1"
        />
      )}
    </>
  )
}

/*
 * El período se traduce a claves de día Bogotá (YYYY-MM-DD) sin tocar la
 * zona horaria del navegador: se parte de la clave de "hoy" en Bogotá y se
 * retrocede en UTC, que no tiene horario de verano ni cambios.
 */
const clavesDelPeriodo = (period: TimeFilterPeriod): { fechaInicio: string; fechaFin: string } => {
  const fin = getBogotaDateKey(new Date())
  const [anio, mes, dia] = fin.split('-').map(Number)
  const atras = (dias: number) => {
    const d = new Date(Date.UTC(anio, mes - 1, dia - dias))
    return d.toISOString().slice(0, 10)
  }
  if (period === 'week') return { fechaInicio: atras(6), fechaFin: fin }
  if (period === 'month') return { fechaInicio: `${anio}-${String(mes).padStart(2, '0')}-01`, fechaFin: fin }
  if (period === 'year') return { fechaInicio: `${anio}-01-01`, fechaFin: fin }
  return { fechaInicio: fin, fechaFin: fin }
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
  /*
   * La búsqueda viaja al servidor con debounce: el historial completo
   * vive en la base de datos y el servidor busca en campos que la fila
   * ni siquiera muestra (referencia, n° de préstamo, producto). Mientras
   * el debounce no alcanza al texto, `busquedaServidor` sigue siendo el
   * término anterior y la tabla no mezcla dos búsquedas.
   */
  const [busquedaServidor, setBusquedaServidor] = useState('')
  const busquedaPeticionRef = useRef(0)
  const [paginaActual, setPaginaActual] = useState(1)
  const [paginaGastos, setPaginaGastos] = useState(1)

  const [isLoading, setIsLoading] = useState(true)
  const [consultandoPagos, setConsultandoPagos] = useState(false)
  const [pagos, setPagos] = useState<Pago[]>([])
  const [totalPagos, setTotalPagos] = useState(0)
  const [totalPaginasPagos, setTotalPaginasPagos] = useState(1)
  const [showDetallePago, setShowDetallePago] = useState(false)
  const [detallePagoId, setDetallePagoId] = useState<string | null>(null)

  // Pestañas y gastos
  const [tabGuardada, setTabGuardada] = useState<'pagos' | 'gastos' | 'revertidos'>('pagos')
  const tab = tabGuardada === 'revertidos' && !puedeReversar ? 'pagos' : tabGuardada
  const [gruposGastos, setGruposGastos] = useState<GrupoGastosCobrador[]>([])
  const [totalCobradores, setTotalCobradores] = useState(0)
  const [totalPaginasGastos, setTotalPaginasGastos] = useState(1)
  const [totalesGastos, setTotalesGastos] = useState({ montoTotal: 0, registros: 0 })
  const [isLoadingGastos, setIsLoadingGastos] = useState(true)
  const [gastoDetalle, setGastoDetalle] = useState<Gasto | null>(null)
  const [filtroRutaId, setFiltroRutaId] = useState<string | null>(null)

  const { fechaInicio, fechaFin } = clavesDelPeriodo(period)

  const filtrosComunes = {
    rutaId: filtroRutaId || undefined,
    fechaInicio,
    fechaFin,
    search: busquedaServidor || undefined,
  }

  const handleExportExcel = async () => {
    try {
      await exportService.exportPayments('excel', {
        startDate: fechaInicio,
        endDate: fechaFin,
        rutaId: filtroRutaId || undefined,
        search: busqueda.trim() || undefined,
      })
      toast.success('Historial de pagos Excel descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar historial de pagos'))
    }
  }

  const handleExportPDF = async () => {
    try {
      await exportService.exportPayments('pdf', {
        startDate: fechaInicio,
        endDate: fechaFin,
        rutaId: filtroRutaId || undefined,
        search: busqueda.trim() || undefined,
      })
      toast.success('Historial de pagos PDF descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar historial de pagos'))
    }
  }

  const handleExportGastosExcel = async () => {
    try {
      const params: Record<string, string> = {
        format: 'excel',
        fechaInicio,
        fechaFin,
      }
      if (filtroRutaId) params.rutaId = filtroRutaId
      if (busqueda.trim()) params.search = busqueda.trim()
      await exportService.downloadFile('accounting/gastos/export', params, 'gastos.xlsx')
      toast.success('Gastos Excel descargado')
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar gastos'))
    }
  }

  const handleExportGastosPDF = async () => {
    try {
      const params: Record<string, string> = {
        format: 'pdf',
        fechaInicio,
        fechaFin,
      }
      if (filtroRutaId) params.rutaId = filtroRutaId
      if (busqueda.trim()) params.search = busqueda.trim()
      await exportService.downloadFile('accounting/gastos/export', params, 'gastos.pdf')
      toast.success('Gastos PDF descargado')
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar gastos PDF'))
    }
  }

  // Debounce: el texto viaja al servidor 350 ms después de la última tecla.
  useEffect(() => {
    const t = setTimeout(() => {
      setPaginaActual(1)
      setPaginaGastos(1)
      setBusquedaServidor(busqueda.trim())
    }, 350)
    return () => clearTimeout(t)
  }, [busqueda])

  /*
   * Si cambian filtros/búsqueda/período/pestaña, volvemos a la página 1
   * para evitar páginas vacías o fuera de rango.
   */
  useEffect(() => {
    setPaginaActual(1)
    setPaginaGastos(1)
  }, [period, filtroRutaId, tab])

  const loadPagos = useCallback(async (pagina: number) => {
    const peticion = ++busquedaPeticionRef.current
    // Solo el esqueleto de la primera carga tapa la pantalla; al cambiar
    // de página o de filtro los datos anteriores quedan hasta que llega
    // la respuesta, sin parpadeo.
    setConsultandoPagos(true)
    try {
      const resp = await pagosService.obtenerPagos({
        page: pagina,
        limit: ITEMS_POR_PAGINA,
        ...filtrosComunes,
      })
      // Una respuesta vieja nunca pisa a una más reciente (cambios rápidos
      // de búsqueda, de página o recargas por WebSocket).
      if (peticion !== busquedaPeticionRef.current) return
      setTotalPagos(resp?.paginacion?.total ?? 0)
      // Si el conjunto se redujo (filtro nuevo, pago revertido) la página
      // actual puede quedar fuera de rango: se corrige a la última válida.
      const totalPaginas = Math.max(1, resp?.paginacion?.totalPaginas ?? 1)
      setTotalPaginasPagos(totalPaginas)
      if (pagina > totalPaginas) setPaginaActual(totalPaginas)
      const data = resp?.pagos || []
      setPagos((Array.isArray(data) ? data : []).map(mapearPago))
    } catch (err) {
      if (peticion !== busquedaPeticionRef.current) return
      console.error('Error cargando historial de pagos:', err)
      // Respaldo sin conexión solo en la vista inicial sin filtros: la
      // cola offline no se puede paginar en el servidor.
      if (pagina === 1 && !busquedaServidor && !filtroRutaId) {
        try {
          const db = await getOfflineDb();
          const offQueue = await db.getAll('offline-queue');
          const pagosOffline: Pago[] = offQueue
            .filter((q) => q.type === 'pago')
            .map((q) => {
              const datos = objeto(q.data)
              return {
                pagoId: texto(datos.pagoId) || texto(datos.id) || q.id,
                id: q.id,
                fecha: q.createdAt || toBogotaDateTimeOffsetIso(new Date()),
                cliente: q.description || '',
                credito: '',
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
          if (peticion === busquedaPeticionRef.current && pagosOffline.length > 0) setPagos(pagosOffline);
        } catch { /* ignore */ }
      } else {
        toast.error(mensajeDeError(err, 'Error al cargar el historial de pagos'))
      }
    } finally {
      if (peticion === busquedaPeticionRef.current) {
        setIsLoading(false)
        setConsultandoPagos(false)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busquedaServidor, filtroRutaId, fechaInicio, fechaFin])

  const gastosPeticionRef = useRef(0)
  const loadGastos = useCallback(async (pagina: number) => {
    const peticion = ++gastosPeticionRef.current
    setIsLoadingGastos(true)
    try {
      const resp = await getGastosPorCobrador({
        page: pagina,
        limit: GRUPOS_POR_PAGINA,
        rutaId: filtroRutaId || undefined,
        fechaInicio,
        fechaFin,
        search: busquedaServidor || undefined,
      })
      if (peticion !== gastosPeticionRef.current) return
      setGruposGastos(resp.data || [])
      setTotalCobradores(resp?.meta?.total ?? 0)
      const totalPaginas = Math.max(1, resp?.meta?.totalPages ?? 1)
      setTotalPaginasGastos(totalPaginas)
      if (pagina > totalPaginas) setPaginaGastos(totalPaginas)
      setTotalesGastos(resp?.totales ?? { montoTotal: 0, registros: 0 })
    } catch {
      if (peticion !== gastosPeticionRef.current) return
      setGruposGastos([])
      setTotalCobradores(0)
      setTotalPaginasGastos(1)
      setTotalesGastos({ montoTotal: 0, registros: 0 })
    } finally {
      if (peticion === gastosPeticionRef.current) setIsLoadingGastos(false)
    }
  }, [busquedaServidor, filtroRutaId, fechaInicio, fechaFin])

  // La página de cada pestaña viaja como argumento: los efectos de abajo
  // la disparan cuando cambia cualquiera de los filtros.
  useEffect(() => {
    if (tab === 'pagos') void loadPagos(paginaActual)
    if (tab === 'gastos') void loadGastos(paginaGastos)
  }, [tab, loadPagos, loadGastos, paginaActual, paginaGastos])

  // Tiempo real: escucha nuevos pagos y gastos
  useRealtimeData(['pagos_actualizados', 'prestamos_actualizados'], () => {
    if (tab === 'pagos') void loadPagos(paginaActual)
  })
  useRealtimeData(['gastos_actualizados'], () => {
    if (tab === 'gastos') void loadGastos(paginaGastos)
  })
  usePageFocusRefresh(() => {
    if (tab === 'pagos') void loadPagos(paginaActual)
    if (tab === 'gastos') void loadGastos(paginaGastos)
  })

  const openDetallePago = (pagoId: string) => {
    if (!pagoId) return
    setDetallePagoId(pagoId)
    setShowDetallePago(true)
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
            onClick={() => { setTabGuardada('gastos'); setPaginaGastos(1); }}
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
                <Buscador
                  etiqueta={tab === 'pagos' ? 'Buscar recibo, cliente, cobrador...' : 'Buscar gasto, responsable, ruta...'}
                  valor={busqueda} cambiar={setBusqueda}
                  buscando={busqueda.trim() !== busquedaServidor || (tab === 'pagos' ? consultandoPagos : isLoadingGastos)}
                  opciones={tab === 'pagos' ? pagos.flatMap(p => [p.cliente, p.id, p.cobrador]) : gruposGastos.flatMap(g => [g.cobrador, ...g.gastos.map(x => x.descripcion)])}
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
                    <th className="px-4 py-2.5 text-left">Crédito</th>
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
                  {pagos.map((pago) => (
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
                        <span className="text-xs font-medium text-slate-600 truncate block max-w-[130px]">
                          {pago.credito || '—'}
                        </span>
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
                  {totalPagos === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-sm font-medium text-slate-500">
                        No se encontraron resultados
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {totalPagos > 0 && (
              <PaginadorCompartido
                pagina={paginaActual}
                totalPaginas={totalPaginasPagos}
                onCambiar={setPaginaActual}
                resumen={`Mostrando ${pagos.length} de ${totalPagos} pagos`}
                className="px-4 py-3"
              />
            )}
          </div>
          )}

          {/* VISTA CARDS (MOBILE ONLY) - PAGOS */}
          {tab === 'pagos' && (
          <div className="md:hidden space-y-3">
            {pagos.map((pago) => (
              <div
                key={pago.pagoId}
                className="bg-white border border-slate-200 rounded-xl p-4 active:scale-[0.98] transition-transform"
                onClick={() => openDetallePago(pago.pagoId)}
              >
                <div className="flex justify-between items-start mb-3">
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm text-slate-900 line-clamp-1">{pago.cliente}</h3>
                    <p className="text-[11px] text-slate-500">{pago.id} • {formatFechaPago(pago.fecha)}</p>
                    {pago.credito && (
                      <p className="text-[10px] font-semibold text-slate-400 truncate">{pago.credito}</p>
                    )}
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

            {totalPagos === 0 && (
              <div className="py-8 text-center bg-white rounded-xl border border-slate-200">
                <p className="text-sm text-slate-500 font-bold">No hay pagos para mostrar</p>
              </div>
            )}

            {totalPagos > 0 && (
              <div className="mt-2 rounded-xl overflow-hidden border border-slate-200">
                <PaginadorCompartido
                  pagina={paginaActual}
                  totalPaginas={totalPaginasPagos}
                  onCambiar={setPaginaActual}
                  resumen={`Mostrando ${pagos.length} de ${totalPagos} pagos`}
                  className="px-4 py-3"
                />
              </div>
            )}
          </div>
          )}

          {/* ==================== PESTAÑA GASTOS ==================== */}
          {tab === 'gastos' && (
            <SeccionGastos
              totalGastos={totalesGastos.montoTotal}
              totalCobradores={totalCobradores}
              totalRegistros={totalesGastos.registros}
              grupos={gruposGastos}
              cargando={isLoadingGastos}
              pagina={paginaGastos}
              totalPaginas={totalPaginasGastos}
              onCambiarPagina={setPaginaGastos}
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
          onRevertido={puedeReversar && tab === 'pagos' ? () => { void loadPagos(paginaActual) } : undefined}
          puedeCorregirFecha={puedeReversar && tab === 'pagos'}
          onCorregido={() => { void loadPagos(paginaActual) }}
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
