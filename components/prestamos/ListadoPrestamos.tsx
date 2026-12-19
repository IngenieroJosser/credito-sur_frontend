'use client'

import Buscador from '@/components/ui/Buscador'
import Tooltip from '@/components/ui/Tooltip'
import { humanizeEnumLabel } from '@/lib/display-labels'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import Paginador from '@/components/ui/Paginador'
import { useFiltrosDeCredito } from '@/hooks/use-filtros-de-credito'
import React, { useState, useEffect, useCallback, useRef } from 'react'
import { logger } from '@/lib/logger'
import { usePathname, useRouter } from 'next/navigation'
import {
  Search,
  TrendingUp,
  Clock,
  AlertCircle,
  CheckCircle,
  ChevronLeft,
  ChevronRight as ChevronRightIcon,
  Plus,
  CreditCard,
  Package,
  Zap,
  Ban,
  DollarSign,
  Filter,
  Eye,
  Edit2,
  Trash2,
  RefreshCw,
  Loader2,
  FileDown,
  Banknote,
} from 'lucide-react'
import { formatCurrency, cn } from '@/lib/utils'
import { useNotificaciones } from '@/components/providers/NotificacionesProvider'
import FiltroRuta from '@/components/filtros/FiltroRuta'
import EditarPrestamoModal from '@/components/prestamos/EditarPrestamoModal'
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal'
import { PagoOficinaModal } from '@/components/cobranza/PagoOficina'
import { puedeCobrarEnOficina } from '@/lib/pagos/cobro-en-oficina'
import { clientesService } from '@/services/clientes-service'
import CrearCreditoModal from '@/components/dashboards/shared/CrearCreditoModal'
import { useNotification } from '@/components/providers/NotificationProvider'
import { loansServiceExt as loansService, type LoansFilters } from '@/services/loans-service'
import { formatErrorForComponent } from '@/lib/api/api'
import { usePermission } from '@/hooks/usePermission'
import { ExportButton } from '@/components/ui/ExportButton'
import { exportService } from '@/services/export-service'
import { offlineStore } from '@/lib/offline/offlineDb'

import { mapearPrestamoDescargado } from '@/lib/offline/syncManager'
import { prestamosService } from '@/services/prestamos-service'
import { buildCrearPrestamoPayload } from '@/lib/creditos/crear-prestamo-payload'
import { WifiOff } from 'lucide-react'
import ConfirmModal from '@/components/ui/ConfirmModal'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh'
import type { PrestamoDelListado } from '@/types/domain'
import { idDelPrestamoCreado } from '@/lib/creditos/prestamo-creado'

import Tooltip from '@/components/ui/Tooltip'
import MenuAcciones from '@/components/ui/MenuAcciones'
import Cifra from '@/components/ui/Cifra'

import GrupoDeFiltros from '@/components/filtros/GrupoDeFiltros'
import BarraDeFiltros from '@/components/filtros/BarraDeFiltros'
import AyudaContextual from '@/components/ui/AyudaContextual'
interface Filtros {
  estado: string
  frecuencia: string
  cliente: string
  fechaDesde: string
  fechaHasta: string
  riesgo: string
  busqueda: string
  ruta: string
}

const ListadoPrestamosElegante = () => {
  const { showNotification } = useNotification()
  const router = useRouter()
  const pathname = usePathname()
  const { can, canForPath, rol } = usePermission()

  const isCoordinador = pathname?.includes('/coordinador')
  const isSupervisor = pathname?.includes('/supervisor')
  const baseRoute = isCoordinador
    ? '/coordinador/creditos'
    : isSupervisor
      ? '/supervisor/creditos'
      : '/creditos'
  const permitido = can('CREDITOS_VIEW') || can('LOANS_VIEW') || canForPath(baseRoute)
  const puedeCrear = can('CREDITOS_CREATE') || can('LOANS_CREATE') || canForPath(baseRoute)

  // Son filas del LISTADO, no modelos: `Loan` es un alias de `Prestamo` y esa
  // no es la forma que devuelve GET /loans.
  const [prestamos, setPrestamos] = useState<PrestamoDelListado[]>([])
  const [estadisticas, setEstadisticas] = useState({
    total: 0,
    activos: 0,
    atrasados: 0,
    morosos: 0,
    pagados: 0,
    cancelados: 0,
    montoTotal: 0,
    montoPrestado: 0,
    interesTotal: 0,
    montoPendiente: 0,
    moraTotal: 0,
  })
  const [filtros, setFiltros] = useState<Filtros>({
    estado: 'todos',
    frecuencia: 'todos',
    cliente: 'todos',
    fechaDesde: '',
    fechaHasta: '',
    riesgo: 'todos',
    busqueda: '',
    ruta: 'todas',
  })
  const [paginaActual, setPaginaActual] = useState(1)
  const [prestamosPorPagina] = useState(8)
  const [cargando, setCargando] = useState(true)
  const [mounted, setMounted] = useState(false)
  useFiltrosDeCredito(mounted, filtros, paginaActual, setFiltros, setPaginaActual)
  const [idPrestamoAEditar, setIdPrestamoAEditar] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [showCrearCreditoModal, setShowCrearCreditoModal] = useState(false)
  const [totalPrestamos, setTotalPrestamos] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [dataSource, setDataSource] = useState<'online' | 'offline'>('online')
  const [prestamoAEliminar, setPrestamoAEliminar] = useState<{ id: string; nombre: string } | null>(null)
  const [idPrestamoDetalle, setIdPrestamoDetalle] = useState<string | null>(null)
  const cobraEnOficina = puedeCobrarEnOficina(rol)
  const [clienteParaCobro, setClienteParaCobro] = useState<{ id: string; nombres: string; apellidos: string; dni?: string | null } | null>(null)
  const [cargandoClienteCobro, setCargandoClienteCobro] = useState(false)
  const { socket } = useNotificaciones()

  /*
   * Numero de la ultima peticion de creditos en vuelo: una respuesta
   * vieja (busqueda anterior, pagina anterior o refresco del socket) no
   * puede pisar la de la consulta mas reciente. Mismo criterio que en
   * creditos-articulos y en ClientesFeature.
   */
  const peticionRef = useRef(0)

  // Estado local para búsqueda debounced
  const [searchValue, setSearchValue] = useState(filtros.busqueda)

  // Debounce para la búsqueda
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchValue !== filtros.busqueda) {
        setFiltros((prev) => ({ ...prev, busqueda: searchValue }))
        setPaginaActual(1)
      }
    }, 500) // 500ms de espera

    return () => clearTimeout(timer)
  }, [searchValue, filtros.busqueda])

  const loadPrestamos = useCallback(async () => {
    const peticion = ++peticionRef.current
    try {
      if (!refreshing) setCargando(true)
      setError(null)

      // Los créditos PAGADOS solo se cargan cuando el usuario filtra explícitamente por "Pagados".
      // En la vista "Todos" o cualquier otro filtro se excluyen para mantener la lista limpia.
      const filters: LoansFilters = {
        estado: filtros.estado !== 'todos' ? filtros.estado : undefined,
        // Cuando no se filtra por PAGADO explícitamente, pedimos al backend que los excluya.
        excluirEstados: filtros.estado !== 'PAGADO' ? ['PAGADO'] : undefined,
        frecuencia: filtros.frecuencia !== 'todos' ? filtros.frecuencia : undefined,
        ruta: filtros.ruta !== 'todas' ? filtros.ruta : undefined,
        search: filtros.busqueda || undefined,
        page: paginaActual,
        limit: prestamosPorPagina,
      }

      const response = await loansService.getLoans(filters)
      // Una respuesta vieja no pisa la de una busqueda mas reciente.
      if (peticion !== peticionRef.current) return
      const nextPrestamos = Array.isArray(response?.prestamos) ? response.prestamos : []
      setPrestamos(nextPrestamos)
      const stats = response.estadisticas
      setEstadisticas({
        ...stats,
        // El tipo los marca opcionales y el estado promete `number`, asi que aqui van
        // los valores por omision. Medido: el backend los manda siempre, en las dos
        // ramas de `findAll` (`loans.service.ts:2041-2042` y `2066-2067`), asi que hoy
        // estos `?? 0` no se usan nunca; estan para que el tipo no mienta.
        montoPrestado: stats.montoPrestado ?? 0,
        interesTotal: stats.interesTotal ?? 0,
      })
      setTotalPrestamos(response.paginacion.total)
      setDataSource('online')
      // Cache para offline
      // HALLAZGO: esto guardaba las filas del listado TAL CUAL, sin pasar por
      // `mapearPrestamoDescargado`, que es el otro escritor de este almacen. El resultado
      // eran filas sin `plazoMeses` ni `cantidadCuotas` —campos que `OfflinePrestamo`
      // declara y otras pantallas leen—, asi que una pantalla offline veia 0 cuotas en los
      // creditos cacheados por esta pantalla y el numero correcto en los cacheados por el
      // sync. Lo destapo atar el tipo del `saveMany` al almacen. Ahora los dos escritores
      // usan el mismo mapeo.
      offlineStore
        .saveMany('prestamos', nextPrestamos.map(mapearPrestamoDescargado))
    } catch (err) {
      if (peticion !== peticionRef.current) return
      // Fallback offline
      try {
        const offData = await offlineStore.getAll<PrestamoDelListado>('prestamos')
        // La lectura del cache tambien es await: revalidar por si una
        // peticion mas nueva empezo mientras tanto.
        if (peticion !== peticionRef.current) return
        if (offData.length > 0) {
          // Paginar manualmente los datos offline: el backend ya no pagina en este path.
          // Sin esto se muestran todos los registros del store de una vez, superando
          // el límite de prestamosPorPagina y rompiendo la UI de paginación.
          const inicio = (paginaActual - 1) * prestamosPorPagina
          const pagina = offData.slice(inicio, inicio + prestamosPorPagina)
          setPrestamos(pagina)
          setTotalPrestamos(offData.length)
          setDataSource('offline')
          setError(null)
          return
        }
      } catch {
        /* ignore */
      }
      setError(formatErrorForComponent(err))
      setPrestamos([])
      setTotalPrestamos(0)
    } finally {
      if (peticion === peticionRef.current) {
        setCargando(false)
        setRefreshing(false)
      }
    }
  }, [filtros, paginaActual, prestamosPorPagina, refreshing])

  // Initial mount: setMounted dispara el segundo useEffect. Para evitar la
  // doble carga (el timer llama loadPrestamos Y el efecto de mounted también
  // la llama al detectar mounted=true), solo se llama loadPrestamos desde el
  // efecto de mounted, no desde el timer.
  useEffect(() => {
    const timer = setTimeout(() => {
      setMounted(true)
      // No llamar loadPrestamos aquí: el useEffect [mounted] lo hará.
    }, 500)

    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (mounted) {
      loadPrestamos()
    }
  }, [filtros, paginaActual, loadPrestamos, mounted])

  const handleRefresh = useCallback(() => {
    setRefreshing(true)
    loadPrestamos()
  }, [loadPrestamos])

  // Tiempo real: eventos del backend
  useRealtimeData(
    [
      'prestamos_actualizados',
      'pagos_actualizados',
      'clientes_actualizados',
      'dashboards_actualizados',
    ],
    handleRefresh,
  )

  // Refresca silenciosamente al volver al foco o reconectar socket
  usePageFocusRefresh(handleRefresh)

  // El modal de pago en oficina necesita el cliente completo (nombres,
  // apellidos, cédula): el listado solo trae el nombre compuesto.
  const abrirPagoEnOficina = async (prestamo: PrestamoDelListado) => {
    if (!cobraEnOficina || !prestamo.clienteId || cargandoClienteCobro) return
    setCargandoClienteCobro(true)
    try {
      const cliente = await clientesService.obtenerPorId(prestamo.clienteId)
      setClienteParaCobro({ id: cliente.id, nombres: cliente.nombres, apellidos: cliente.apellidos, dni: cliente.dni })
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo consultar el cliente.'), 'Error')
    } finally {
      setCargandoClienteCobro(false)
    }
  }

  const handleEliminarPrestamo = async () => {
    if (!prestamoAEliminar) return

    try {
      const userStr = localStorage.getItem('user')
      if (!userStr) return
      const user = JSON.parse(userStr)

      await loansService.deleteLoan(prestamoAEliminar.id, user.id)
      showNotification(
        'success',
        'El préstamo ha sido archivado exitosamente',
        'Préstamo Archivado',
      )
      setPrestamoAEliminar(null)
      handleRefresh()
    } catch (error) {
      const msg = mensajeDeError(error, 'No se pudo archivar el préstamo')
      showNotification('error', Array.isArray(msg) ? msg.join(', ') : msg, 'Error al Archivar')
    }
  }

  const handleExportExcel = async () => {
    try {
      showNotification('info', 'Generando Excel compatible con importaciones...', 'Exportando')
      await exportService.exportLoans('excel', {
        frecuencia: filtros.frecuencia,
        estado: filtros.estado !== 'todos' ? filtros.estado : undefined,
        ruta: filtros.ruta !== 'todas' ? filtros.ruta : undefined,
        search: filtros.busqueda || undefined,
      })
      showNotification(
        'success',
        'Archivo compatible con importaciones generado',
        'Exportación Exitosa',
      )
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'Error al exportar. Intente de nuevo.'), 'Error')
    }
  }

  const handleExportPDF = async () => {
    try {
      showNotification('info', 'Generando archivo PDF...', 'Exportando')
      await exportService.exportLoans('pdf', {
        frecuencia: filtros.frecuencia,
        estado: filtros.estado !== 'todos' ? filtros.estado : undefined,
        ruta: filtros.ruta !== 'todas' ? filtros.ruta : undefined,
        search: filtros.busqueda || undefined,
      })
      showNotification('success', 'Archivo descargado correctamente', 'Exportación Exitosa')
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'Error al exportar. Intente de nuevo.'), 'Error')
    }
  }

  const handleExportPaymentsByPrestamo = async (prestamoId: string) => {
    try {
      showNotification('info', 'Generando Historial de Pagos...', 'Exportando')
      await exportService.exportPayments('pdf', { prestamoId })
      showNotification('success', 'Historial guardado exitosamente', 'Exito')
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo exportar el historial de pagos'), 'Error')
    }
  }

  // Client-side filters for fields not handled by backend
  const prestamosFiltrados = prestamos.filter((prestamo) => {
    if (filtros.riesgo !== 'todos' && prestamo.riesgo !== filtros.riesgo) return false
    if (filtros.cliente !== 'todos' && prestamo.clienteId !== filtros.cliente) return false

    // Estado UI: si tiene días de mora, se considera EN_MORA aunque el backend lo marque ACTIVO.
    const diasMora = Number(prestamo?.diasMora || 0)
    const cuotasVencidas = Number(prestamo?.cuotasVencidas || 0)
    const estadoRaw = String(prestamo?.estado || '').toUpperCase()
    const estadoUI = diasMora > 0 || cuotasVencidas > 0 ? 'EN_MORA' : estadoRaw

    if (filtros.estado === 'EN_MORA') return estadoUI === 'EN_MORA'
    if (filtros.estado === 'ACTIVO') return estadoUI === 'ACTIVO'
    // Ocultar créditos PAGADOS de la vista por defecto — solo mostrar si el filtro es explícito.
    if (filtros.estado !== 'PAGADO' && estadoRaw === 'PAGADO') return false
    return true
  })

  // El backend ya paginó: aquí no se vuelve a cortar.
  const prestamosPaginados = prestamosFiltrados

  /*
   * Las páginas salen del TOTAL del servidor, no de las filas cargadas.
   *
   * Esto estaba roto, y no era un tope silencioso: era no poder pasar de
   * página. La petición pide `limit: prestamosPorPagina` —ocho— y el servidor
   * devuelve ocho, así que `Math.ceil(8 / 8)` daba UNA página; el botón de
   * siguiente está `disabled={paginaActual === totalPaginas}`, de modo que con
   * 67 créditos en la base solo se podía ver los ocho primeros.
   *
   * El servidor filtra y pagina de verdad —le van `estado`, `excluirEstados`,
   * `ruta`, `search` y `page`—, así que su `paginacion.total` ya cuenta lo
   * mismo que se está mirando.
   *
   * Dos filtros se resuelven en el cliente (EN_MORA y ACTIVO, que se deducen de
   * las cuotas): con uno de ellos puesto, el total del servidor cuenta de más y
   * alguna página puede salir corta. Es mejor que quedarse encerrado en la
   * primera, y se nota porque el resumen dice cuántos resultados hay.
   */
  const totalPaginas = Math.max(
    1,
    Math.ceil((totalPrestamos || prestamosFiltrados.length) / prestamosPorPagina),
  )

  const cambiarPagina = (pagina: number) => {
    setPaginaActual(pagina)
  }

  const getEstadoColor = (estado: string) => {
    switch (estado) {
      case 'ACTIVO':
        return 'bg-emerald-50 text-emerald-700 border-emerald-100'
      case 'PENDIENTE_APROBACION':
        return 'bg-amber-50 text-amber-700 border-amber-100'
      case 'EN_MORA':
        return 'bg-rose-50 text-rose-700 border-rose-100'
      case 'INCUMPLIDO':
        return 'bg-rose-50 text-rose-700 border-rose-100'
      case 'PERDIDA':
        return 'bg-slate-100 text-slate-700 border-slate-200'
      case 'PAGADO':
        return 'bg-blue-50 text-blue-700 border-blue-100'
      default:
        return 'bg-slate-50 text-slate-600 border-slate-100'
    }
  }

  const getEstadoIcono = (estado: string) => {
    switch (estado) {
      case 'ACTIVO':
        return <TrendingUp className="w-3 h-3" />
      case 'PENDIENTE_APROBACION':
        return <Clock className="w-3 h-3" />
      case 'EN_MORA':
        return <Clock className="w-3 h-3" />
      case 'INCUMPLIDO':
        return <AlertCircle className="w-3 h-3" />
      case 'PERDIDA':
        return <Ban className="w-3 h-3" />
      case 'PAGADO':
        return <CheckCircle className="w-3 h-3" />
      default:
        return null
    }
  }

  const getProductoIcono = (tipo?: string) => {
    switch (tipo) {
      case 'electrodomestico':
        return <Package className="w-4 h-4" />
      case 'efectivo':
        return <DollarSign className="w-4 h-4" />
      case 'mueble':
        return <Package className="w-4 h-4" />
      default:
        return <Zap className="w-4 h-4" />
    }
  }

  const irADetallePrestamo = (id: string) => {
    setIdPrestamoDetalle(id)
  }

  if (!mounted) return null

  if (!permitido) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 font-bold border border-slate-200">
            <CreditCard className="h-3.5 w-3.5" />
            <span>Acceso no autorizado</span>
          </div>
          <p className="mt-4 text-slate-500 font-medium">No tienes permisos para ver Créditos.</p>
        </div>
      </div>
    )
  }

  // Estado de error
  if (error && !prestamos.length && cargando) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center max-w-md">
          <div className="p-4 rounded-3xl bg-white border border-rose-100 shadow-lg inline-block mb-6">
            <AlertCircle className="h-12 w-12 text-rose-500" />
          </div>
          <h3 className="text-lg font-black text-slate-800 mb-2">Error al cargar préstamos</h3>
          <p className="text-sm text-slate-600 mb-6">{error}</p>
          <button
            onClick={handleRefresh}
            className="px-6 py-2 bg-accion text-white font-bold rounded-xl hover:bg-accion-fuerte transition-colors flex items-center gap-2 mx-auto"
          >
            <RefreshCw className="h-4 w-4" />
            Reintentar
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Fondo arquitectónico */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-primary opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10">
        <div className="sticky top-16 z-30 backdrop-blur-xl bg-white/80 border-b border-slate-200 px-6 py-4 md:px-8 supports-[backdrop-filter]:bg-white/60">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-2">
                <div className="shrink-0 p-2 bg-blue-600 rounded-lg shadow-md shadow-blue-600/20">
                  <CreditCard className="w-6 h-6 text-white" />
                </div>
                <h1 className="text-3xl font-bold tracking-tight">
                  <span className="text-blue-600">Listado</span>{' '}
                  <span className="text-orange-500">Créditos</span>
                </h1>
              </div>
              <p className="text-sm font-medium text-slate-500">
                Gestión y monitoreo de cartera de créditos.
              </p>
            </div>
            <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:gap-3">
              <ExportButton
                onExportExcel={handleExportExcel}
                onExportPDF={handleExportPDF}
                label="Exportar"
                className="!px-4 !py-2.5 text-sm"
              />
              <Tooltip texto="Actualizar lista">
                <button aria-label="Actualizar lista"
                  onClick={handleRefresh}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 transition-colors disabled:opacity-50 text-xs font-bold text-slate-600"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
                  />
                  <span>Actualizar</span>
                </button>
              </Tooltip>
              {puedeCrear && (
                <button
                  onClick={() => setShowCrearCreditoModal(true)}
                  className="inline-flex w-full items-center justify-center gap-2 px-6 py-2.5 bg-white border border-slate-300 text-slate-700 rounded-xl hover:border-slate-400 hover:bg-slate-50 transition-all duration-200 shadow-sm font-bold text-sm group sm:w-auto"
                >
                  <Plus className="w-4 h-4 text-slate-500 group-hover:text-slate-900 transition-colors" />
                  Nuevo Crédito
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="p-6 md:p-8 space-y-8 max-w-[1600px] mx-auto">
          {/* Estado de carga durante refresh */}
          {refreshing && (
            <div className="fixed top-20 right-4 z-50">
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-2 shadow-lg flex items-center gap-2">
                <Loader2 className="h-4 w-4 text-primary animate-spin" />
                <span className="text-xs font-bold text-slate-600">Actualizando datos...</span>
              </div>
            </div>
          )}

          {/* Banner offline */}
          {dataSource === 'offline' && (
            <div className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-700">
              <WifiOff className="h-3.5 w-3.5" />
              {typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'Sin conexión: mostrando los datos guardados en este equipo.'
                : 'No se pudo actualizar la lista; se muestran los últimos datos guardados.'}
            </div>
          )}

          {/* Estadísticas */}
          {/*
            Durante la primera carga este panel pintaba los seis recuadros con
            "$ 0". No esta detras de `cargando` y el estado inicial de
            `estadisticas` son ceros, asi que "Total a Cobrar: $ 0" se leia como
            un dato —que no hay nada que cobrar— cuando lo que significaba era
            que la cifra todavia no habia llegado. Mismo criterio que en el
            listado de clientes: mientras no se sabe, no se escribe un numero.
          */}
          {cargando && !prestamos.length ? (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="p-5 rounded-2xl border border-slate-100 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)]"
                >
                  <div className="mb-3 h-3 w-24 animate-pulse rounded bg-slate-200/70" />
                  <div className="h-6 w-28 animate-pulse rounded bg-slate-200/70" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
              <div className="p-5 rounded-2xl border border-slate-100 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Créditos (visibles)
                </p>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-slate-900 tracking-tight">
                    {prestamosFiltrados.length}
                  </span>
                  <span className="text-xs font-semibold text-slate-500">
                    de {totalPrestamos} totales
                  </span>
                </div>
              </div>

              <div className="p-5 rounded-2xl border border-slate-100 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
                <p className="text-xs font-bold text-rose-600 uppercase tracking-wider mb-2">
                  En Mora
                </p>
                <p className="text-2xl font-bold text-slate-900 tracking-tight">
                  {estadisticas.atrasados}
                </p>
              </div>

              <div className="p-5 rounded-2xl border border-slate-100 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
                <p className="text-xs font-bold text-primary uppercase tracking-wider mb-2">
                  Capital original<AyudaContextual ayuda="capitalOriginal" de="el capital original" tamano="pequeno" />
                </p>
                <Cifra valor={Number(estadisticas.montoPrestado)} tamano="normal" as="p" className="font-bold text-slate-900 tracking-tight" />
              </div>

              <div className="p-5 rounded-2xl border border-slate-100 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
                <p className="text-xs font-bold text-emerald-600 uppercase tracking-wider mb-2">
                  Interés pactado<AyudaContextual ayuda="interesPactado" de="el interés pactado" tamano="pequeno" />
                </p>
                <Cifra valor={Number(estadisticas.interesTotal)} tamano="normal" as="p" className="font-bold text-slate-900 tracking-tight" />
              </div>

              <div className="p-5 rounded-2xl border border-slate-100 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Obligación original<AyudaContextual ayuda="obligacionOriginal" de="la obligación original" tamano="pequeno" />
                </p>
                <Cifra valor={Number(estadisticas.montoTotal)} tamano="normal" as="p" className="font-bold text-slate-900 tracking-tight" />
              </div>

              <div className="p-5 rounded-2xl border border-slate-100 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
                <p className="text-xs font-bold text-amber-600 uppercase tracking-wider mb-2">
                  Saldo Pendiente<AyudaContextual ayuda="saldoPendiente" de="el saldo pendiente" tamano="pequeno" />
                </p>
                <Cifra valor={Number(estadisticas.montoPendiente)} tamano="normal" as="p" className="font-bold text-slate-900 tracking-tight" />
              </div>
            </div>
          )}

          {/*
            * La misma `BarraDeFiltros` que clientes: el buscador va en su
            * propio sitio (abajo en pantallas angostas, a la izquierda
            * desde 2xl) y cada grupo de filtros en su línea.
            */}
          <BarraDeFiltros
            buscador={
              <Buscador
                etiqueta="Buscar por cliente, ID o producto..."
                valor={searchValue} cambiar={setSearchValue}
                buscando={cargando || refreshing}
                opciones={prestamos.flatMap(p => [p.cliente || p.clienteNombre, p.numeroPrestamo, p.producto])}
              />
            }
          >
            {/*
              * «Sin ruta» se ofrece aquí porque es el listado donde se
              * administran los créditos. Un crédito sin ruta no entra en la
              * jornada de nadie —existe, genera mora y nadie va a
              * cobrarlo— y hasta ahora no se podía ni buscar.
              */}
            <FiltroRuta
              onRutaChange={(r) => {
                setFiltros((prev) => ({ ...prev, ruta: r || 'todas' }))
                setPaginaActual(1)
              }}
              selectedRutaId={filtros.ruta === 'todas' ? null : filtros.ruta}
              showAllOption={true}
              mostrarSinRuta={true}
              layout="wrap"
              hideLabel={true}
            />

            <GrupoDeFiltros
              sinMarco
              nombre="Frecuencia"
              valor={filtros.frecuencia}
              onChange={(frecuencia) => {
                setFiltros((prev) => ({ ...prev, frecuencia }))
                setPaginaActual(1)
              }}
              opciones={[
                { id: 'todos', label: 'Todas' },
                { id: 'DIARIO', label: 'Diario' },
                { id: 'SEMANAL', label: 'Semanal' },
                { id: 'QUINCENAL', label: 'Quincenal' },
                { id: 'MENSUAL', label: 'Mensual' },
              ]}
            />

            <GrupoDeFiltros
              sinMarco
              nombre="Estado"
              icono={<Filter className="h-3.5 w-3.5" />}
              valor={filtros.estado ?? 'todos'}
              disabled={cargando}
              onChange={(estado) => {
                setFiltros((prev) => ({ ...prev, estado }))
                setPaginaActual(1)
              }}
              opciones={[
                { id: 'todos', label: 'Todos' },
                { id: 'ACTIVO', label: 'Activos' },
                { id: 'EN_MORA', label: 'En Mora' },
                { id: 'PAGADO', label: 'Pagados' },
              ]}
            />
          </BarraDeFiltros>

          {/* Tabla - Desktop */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-100">
                  <tr>
                    <th className="px-6 py-4 font-bold tracking-wider text-slate-600">
                      Préstamo / Cliente
                    </th>
                    <th className="px-6 py-4 font-bold tracking-wider text-slate-600 w-52">Producto</th>
                    <th className="px-6 py-4 font-bold tracking-wider text-slate-600">Estado</th>
                    <th className="px-6 py-4 font-bold tracking-wider text-slate-600 text-right">
                      Capital Prestado
                    </th>
                    <th className="px-6 py-4 font-bold tracking-wider text-slate-600 text-right">
                      Saldo Pendiente<AyudaContextual ayuda="saldoPendiente" de="el saldo pendiente" tamano="pequeno" />
                    </th>
                    <th className="px-6 py-4 font-bold tracking-wider text-slate-600 text-center">
                      Progreso
                    </th>
                    <th className="px-6 py-4 font-bold tracking-wider text-slate-600 text-right">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {cargando ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <tr key={i} className="animate-pulse">
                        <td className="px-6 py-4">
                          <div className="h-10 bg-slate-100 rounded-lg w-48"></div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="h-4 bg-slate-100 rounded w-32"></div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="h-6 bg-slate-100 rounded-full w-24"></div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="h-4 bg-slate-100 rounded w-20 ml-auto"></div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="h-4 bg-slate-100 rounded w-20 ml-auto"></div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="h-2 bg-slate-100 rounded-full w-24 mx-auto"></div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="h-8 bg-slate-100 rounded-lg w-8 ml-auto"></div>
                        </td>
                      </tr>
                    ))
                  ) : prestamosPaginados.length > 0 ? (
                    prestamosPaginados.map((prestamo) => {
                      const diasMora = Number(prestamo?.diasMora || 0)
                      const cuotasVencidas = Number(prestamo?.cuotasVencidas || 0)
                      const estadoUI =
                        diasMora > 0 || cuotasVencidas > 0 ? 'EN_MORA' : prestamo.estado

                      return (
                        <tr
                          key={prestamo.id}
                          onClick={() => irADetallePrestamo(prestamo.id)}
                          className="hover:bg-slate-50 transition-colors group cursor-pointer"
                        >
                          <td className="px-6 py-4">
                            {/*
                              Arriba la PERSONA, debajo el codigo.
                              
                              Estaba al reves: el numero de prestamo en negrita
                              y el nombre pequeño debajo. Quien busca en esta
                              lista busca a alguien -«el credito de Elsy»-, no
                              una cadena como IMP-1032435189-4, que ademas no
                              se puede leer de un vistazo.
                            */}
                            <div className="flex flex-col">
                              <span className="font-bold text-slate-900 group-hover:text-slate-700 transition-colors">
                                {prestamo.cliente || prestamo.clienteNombre || 'Sin cliente'}
                              </span>
                              <span className="text-xs font-medium text-slate-500 tabular-nums">
                                {prestamo.numeroPrestamo}
                              </span>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-2 text-slate-600 font-medium max-w-44">
                              {getProductoIcono(prestamo.tipoProducto ?? undefined)}
                              <Tooltip texto={prestamo.producto || ''}>
                                <span className="truncate">{prestamo.producto || ''}</span>
                              </Tooltip>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wide uppercase border',
                                getEstadoColor(estadoUI),
                              )}
                            >
                              {getEstadoIcono(estadoUI)}
                              {humanizeEnumLabel(estadoUI)}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-right">
                            <div className="font-bold text-slate-900">
                              {formatCurrency(
                                Number(prestamo.montoPrestado ?? prestamo.monto) || 0,
                              )}
                            </div>
                            {(Number(prestamo.interesTotal) || 0) > 0 && (
                              <div className="text-[10px] text-emerald-600 font-bold mt-0.5">
                                + {formatCurrency(prestamo.interesTotal || 0)} int.
                              </div>
                            )}
                          </td>
                          <td className="px-6 py-4 text-right">
                            <span
                              className={cn(
                                'font-bold',
                                (prestamo.montoPendiente ?? 0) > 0
                                  ? 'text-slate-700'
                                  : 'text-emerald-600',
                              )}
                            >
                              {formatCurrency(Number(prestamo.montoPendiente) || 0)}
                            </span>
                            {(prestamo.moraAcumulada ?? 0) > 0 && (
                              <div className="text-[10px] text-rose-500 font-bold mt-0.5">
                                + {formatCurrency(prestamo.moraAcumulada)} mora
                              </div>
                            )}
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex flex-col gap-1 items-center">
                              <div className="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-slate-900 rounded-full transition-all duration-500"
                                  style={{ width: `${prestamo.progreso ?? 0}%` }}
                                />
                              </div>
                              <span className="text-[10px] text-slate-400 font-bold">
                                {prestamo.cuotasPagadas ?? 0}/{prestamo.cuotasTotales ?? 0} cuotas
                              </span>
                            </div>
                          </td>
                          <td className="px-6 py-4 text-right">
                            <div
                              className="flex items-center justify-end gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Tooltip texto="Ver detalle">
                                <button aria-label="Ver detalle"
                                  onClick={() => irADetallePrestamo(prestamo.id)}
                                  className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                                >
                                  <Eye className="h-4 w-4" />
                                </button>
                              </Tooltip>
                              {cobraEnOficina && prestamo.clienteId ? (
                                <Tooltip texto="Registrar pago en oficina">
                                  <button aria-label="Registrar pago en oficina"
                                    onClick={() => void abrirPagoEnOficina(prestamo)}
                                    className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                  >
                                    <Banknote className="h-4 w-4" />
                                  </button>
                                </Tooltip>
                              ) : null}
                              {can('CREDITOS_EDIT') ||
                              can('LOANS_EDIT') ||
                              canForPath(baseRoute) ? (
                                <Tooltip texto="Editar préstamo">
                                  <button aria-label="Editar préstamo"
                                    onClick={() => setIdPrestamoAEditar(prestamo.id)}
                                    className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-all"
                                  >
                                    <Edit2 className="h-4 w-4" />
                                  </button>
                                </Tooltip>
                              ) : null}
                              <Tooltip texto="Exportar Historial Pagos (PDF)">
                                <button aria-label="Exportar Historial Pagos (PDF)"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleExportPaymentsByPrestamo(prestamo.id)
                                  }}
                                  className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                >
                                  <FileDown className="h-4 w-4" />
                                </button>
                              </Tooltip>
                              {(can('CREDITOS_DELETE') ||
                                can('LOANS_DELETE') ||
                                canForPath(baseRoute)) &&
                              prestamo.estado !== 'PENDIENTE_APROBACION' ? (
                                <Tooltip texto="Archivar crédito">
                                  <button aria-label="Archivar crédito"
                                    onClick={() => setPrestamoAEliminar({ id: prestamo.id, nombre: String(prestamo.cliente || prestamo.clienteNombre || 'este cliente') })}
                                    className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </Tooltip>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  ) : (
                    <tr>
                      <td colSpan={7} className="py-16 text-center">
                        <div className="shrink-0 inline-flex p-4 rounded-full bg-slate-50 mb-4">
                          <Search className="h-8 w-8 text-slate-300" />
                        </div>
                        <h3 className="text-lg font-bold text-slate-900">
                          No se encontraron préstamos
                        </h3>
                        <p className="text-slate-500 mt-1 font-medium">
                          Intenta ajustar los filtros de búsqueda.
                        </p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Paginación */}
            <div className="p-4 border-t border-slate-100 bg-slate-50/30">
              <Paginador
                pagina={paginaActual}
                totalPaginas={totalPaginas}
                onCambiar={cambiarPagina}
                cargando={cargando}
                resumen={`Mostrando ${Math.min(prestamosPaginados.length, prestamosPorPagina)} de ${totalPrestamos} resultados`}
                className="mt-0"
              />
            </div>
          </div>

          {/* Vista de Cards - Móvil */}
          <div className="md:hidden space-y-4">
            {cargando ? (
              Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4 animate-pulse"
                >
                  <div className="h-6 bg-slate-100 rounded w-3/4 mb-3"></div>
                  <div className="h-4 bg-slate-100 rounded w-1/2 mb-2"></div>
                  <div className="h-4 bg-slate-100 rounded w-2/3"></div>
                </div>
              ))
            ) : prestamosPaginados.length > 0 ? (
              prestamosPaginados.map((prestamo) => {
                const diasMora = Number(prestamo?.diasMora || 0)
                const cuotasVencidas = Number(prestamo?.cuotasVencidas || 0)
                const estadoUI = diasMora > 0 || cuotasVencidas > 0 ? 'EN_MORA' : prestamo.estado

                return (
                  <div
                    key={prestamo.id}
                    className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4 hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all"
                    onClick={() => irADetallePrestamo(prestamo.id)}
                  >
                    {/* Header del Card */}
                    <div className="flex items-start justify-between mb-3 pb-3 border-b border-slate-100">
                      <div className="flex-1 min-w-0">
                        {/* La copia movil de la misma fila, con el mismo orden. */}
                        <div className="font-bold text-slate-900 truncate">
                          {prestamo.cliente || prestamo.clienteNombre || 'Sin cliente'}
                        </div>
                        <div className="mt-0.5 text-xs font-medium tabular-nums text-slate-500">
                          {prestamo.numeroPrestamo}
                        </div>
                      </div>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wide uppercase border flex-shrink-0 ml-2',
                          getEstadoColor(estadoUI),
                        )}
                      >
                        {getEstadoIcono(estadoUI)}
                        {humanizeEnumLabel(estadoUI)}
                      </span>
                    </div>

                    {/* Producto */}
                    <div className="mb-3">
                      <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">
                        Producto
                      </div>
                      <div className="flex items-center gap-2 text-slate-700 font-medium">
                        {getProductoIcono(prestamo.tipoProducto ?? undefined)}
                        <span>{prestamo.producto || ''}</span>
                      </div>
                    </div>

                    {/* Montos */}
                    <div className="grid grid-cols-2 gap-3 mb-3 pb-3 border-b border-slate-100">
                      <div>
                        <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">
                          Capital Prestado
                        </div>
                        <div className="text-sm font-bold text-slate-900">
                          {formatCurrency(Number(prestamo.montoPrestado ?? prestamo.monto) || 0)}
                        </div>
                        {(Number(prestamo.interesTotal) || 0) > 0 && (
                          <div className="text-[10px] text-emerald-600 font-bold mt-0.5">
                            + {formatCurrency(prestamo.interesTotal || 0)} int.
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">
                          Saldo Pendiente<AyudaContextual ayuda="saldoPendiente" de="el saldo pendiente" tamano="pequeno" />
                        </div>
                        <div
                          className={cn(
                            'text-sm font-bold',
                            (prestamo.montoPendiente ?? 0) > 0
                              ? 'text-slate-700'
                              : 'text-emerald-600',
                          )}
                        >
                          {formatCurrency(Number(prestamo.montoPendiente) || 0)}
                        </div>
                        {(prestamo.moraAcumulada ?? 0) > 0 && (
                          <div className="text-[10px] text-rose-500 font-bold mt-0.5">
                            + {formatCurrency(prestamo.moraAcumulada)} mora
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Progreso */}
                    <div className="mb-3">
                      <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-2">
                        Progreso
                      </div>
                      <div className="flex flex-col gap-1">
                        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-slate-900 rounded-full transition-all duration-500"
                            style={{ width: `${prestamo.progreso ?? 0}%` }}
                          />
                        </div>
                        <span className="text-xs text-slate-500 font-bold">
                          {prestamo.cuotasPagadas ?? 0}/{prestamo.cuotasTotales ?? 0} cuotas (
                          {prestamo.progreso ?? 0}%)
                        </span>
                      </div>
                    </div>

                    {/*
                     * Acciones en menú de tres puntos: en el teléfono los
                     * botones sueltos de icono dependían del tooltip (toque
                     * largo de 400 ms) para saber qué hacían. Con el menú
                     * cada acción lleva su nombre escrito.
                     */}
                    <div
                      className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => irADetallePrestamo(prestamo.id)}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 transition-colors min-h-[44px]"
                      >
                        <Eye className="h-4 w-4" />
                        Ver detalle
                      </button>
                      <MenuAcciones
                        etiqueta={`Acciones del crédito de ${prestamo.cliente || prestamo.clienteNombre || 'este cliente'}`}
                        acciones={[
                          ...(cobraEnOficina && prestamo.clienteId
                            ? [{
                                etiqueta: 'Registrar pago en oficina',
                                icono: <Banknote className="h-4 w-4" />,
                                onClick: () => void abrirPagoEnOficina(prestamo),
                              }]
                            : []),
                          ...((can('CREDITOS_EDIT') || can('LOANS_EDIT') || canForPath(baseRoute))
                            ? [{
                                etiqueta: 'Editar préstamo',
                                icono: <Edit2 className="h-4 w-4" />,
                                onClick: () => setIdPrestamoAEditar(prestamo.id),
                              }]
                            : []),
                          {
                            etiqueta: 'Exportar historial de pagos (PDF)',
                            icono: <FileDown className="h-4 w-4" />,
                            onClick: () => handleExportPaymentsByPrestamo(prestamo.id),
                          },
                          ...((can('CREDITOS_DELETE') || can('LOANS_DELETE') || canForPath(baseRoute)) &&
                          prestamo.estado !== 'PENDIENTE_APROBACION'
                            ? [{
                                etiqueta: 'Archivar crédito',
                                icono: <Trash2 className="h-4 w-4" />,
                                peligrosa: true,
                                onClick: () => setPrestamoAEliminar({ id: prestamo.id, nombre: String(prestamo.cliente || prestamo.clienteNombre || 'este cliente') }),
                              }]
                            : []),
                        ]}
                      />
                    </div>
                  </div>
                )
              })
            ) : (
              <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-8">
                <div className="flex flex-col items-center gap-3 text-center">
                  <div className="shrink-0 inline-flex p-4 rounded-full bg-slate-50">
                    <Search className="h-8 w-8 text-slate-300" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">No se encontraron préstamos</h3>
                  <p className="text-slate-500 font-medium">
                    Intenta ajustar los filtros de búsqueda.
                  </p>
                </div>
              </div>
            )}

            {/* Paginación Móvil */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4">
              <div className="flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-slate-500 font-medium">
                <span className="text-center">
                  Mostrando {Math.min(prestamosPaginados.length, prestamosPorPagina)} de{' '}
                  {totalPrestamos} resultados
                </span>
                <div className="flex gap-2 w-full sm:w-auto">
                  <button
                    onClick={() => cambiarPagina(paginaActual - 1)}
                    disabled={paginaActual === 1 || cargando}
                    className="flex-1 sm:flex-none px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed font-bold flex items-center justify-center gap-1 transition-colors text-slate-700"
                  >
                    <ChevronLeft className="h-3 w-3" /> Anterior
                  </button>
                  <button
                    onClick={() => cambiarPagina(paginaActual + 1)}
                    disabled={paginaActual === totalPaginas || totalPaginas === 0 || cargando}
                    className="flex-1 sm:flex-none px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed font-bold flex items-center justify-center gap-1 transition-colors text-slate-700"
                  >
                    Siguiente <ChevronRightIcon className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {idPrestamoAEditar && (
        <EditarPrestamoModal
          id={idPrestamoAEditar}
          onClose={() => setIdPrestamoAEditar(null)}
          onSuccess={() => {
            setIdPrestamoAEditar(null)
            handleRefresh()
          }}
        />
      )}

      {idPrestamoDetalle && (
        <DetallePrestamoModal id={idPrestamoDetalle} onClose={() => setIdPrestamoDetalle(null)} />
      )}

      {cobraEnOficina && clienteParaCobro && (
        <PagoOficinaModal
          key={clienteParaCobro.id}
          cliente={clienteParaCobro}
          onClose={() => setClienteParaCobro(null)}
          onRegistrado={() => { setClienteParaCobro(null); handleRefresh() }}
        />
      )}

      {/* Modal de Crear Crédito */}
      <CrearCreditoModal
        isOpen={showCrearCreditoModal}
        onClose={() => setShowCrearCreditoModal(false)}
        onConfirm={async (data) => {
          try {
            const isArticulo = String(data.creditType || '').toLowerCase() === 'articulo'
            const esContado = isArticulo && !!data.ventaContado
            const backendData = buildCrearPrestamoPayload(data)

            const response = await prestamosService.crearPrestamo(backendData)
            logger.log('[CREDITO_CREADO] Respuesta del backend:', response)

            showNotification('success', 'El crédito ha sido creado exitosamente', 'Crédito Creado')
            setShowCrearCreditoModal(false)

            // Intentar descargar automáticamente el PDF del contrato si es artículo a cuotas
            if (isArticulo && !esContado) {
              try {
                // Un solo lugar saca el id (ver lib/creditos/prestamo-creado).
                const loanId = idDelPrestamoCreado(response)
                logger.log('ID rescatado para contrato:', loanId)

                if (loanId) {
                  const exportService = (await import('../../services/export-service'))
                    .exportService
                  await exportService.exportContrato(loanId)
                } else {
                  console.warn(
                    'No se pudo determinar el ID del préstamo creado para la descarga del PDF.',
                  )
                }
              } catch (err) {
                console.error('Error al intentar descargar el contrato automáticamente', err)
                showNotification(
                  'warning',
                  'Crédito creado. Error al descargar PDF automáticamente.',
                  'Aviso de PDF',
                )
              }
            }

            // Esperar un momento para que la BD se actualice antes de refrescar
            await new Promise((resolve) => setTimeout(resolve, 300))

            if (paginaActual === 1) {
              handleRefresh()
            } else {
              setPaginaActual(1)
            }
          } catch (error) {
            const msg = mensajeDeError(error, 'No se pudo crear el crédito', { operacionFinanciera: true })
            showNotification(
              'error',
              Array.isArray(msg) ? msg.join(', ') : msg,
              'Error al Crear Crédito',
            )
          }
        }}
      />

      {/* Modal de Confirmación de Eliminación */}
      <ConfirmModal
        isOpen={!!prestamoAEliminar}
        onClose={() => setPrestamoAEliminar(null)}
        onConfirm={handleEliminarPrestamo}
        title="Archivar Préstamo"
        message={`¿Está seguro de que desea archivar el crédito de ${prestamoAEliminar?.nombre}? El préstamo será archivado y podrá ser restaurado desde la sección de Archivados.`}
        confirmText="Archivar"
        cancelText="Cancelar"
        variant="warning"
      />
    </div>
  )
}

export default ListadoPrestamosElegante
