'use client'
import Buscador from '@/components/ui/Buscador'
import { formatFechaBogota } from '@/lib/format-date'
import {
  ETIQUETAS_DE_SEVERIDAD,
  badgeDeSeveridad,
  diasVencidosDesde,
  severidadVencida,
} from '@/lib/severidad-cuenta-vencida'

import type { OfflineCliente, OfflinePrestamo } from '@/lib/offline/offlineDb'

/**
 * ============================================================================
 * CUENTAS VENCIDAS — Rediseñado
 * ============================================================================
 *
 * Aquí llegan los préstamos cuyo contrato ya venció (fechaFin < hoy)
 * y todavía tienen saldo pendiente.
 *
 * Flujo coordinador / admin:
 * - PRORROGAR: extender el plazo + opcionalmente cobrar mora adicional
 * - CASTIGAR: marcar como pérdida contable
 * - JURÍDICO: escalar a cobro jurídico
 *
 * Flujo contador:
 * - Solo puede PROCESAR CASTIGO (contabilizar la pérdida)
 */

import { useState, useEffect, useCallback } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh'
import {
  Archive,
  Clock,
  LayoutGrid,
  List,
  Calendar,
  AlertCircle as AlertCircleIcon,
  RefreshCw,
  DollarSign,
  TrendingDown,
  Gavel,
  CalendarX,
  ChevronDown,
} from 'lucide-react'
import { formatCurrency, cn } from '@/lib/utils'
import { ExportButton } from '@/components/ui/ExportButton'
import FiltroRuta from '@/components/filtros/FiltroRuta'
import GestionarVencidaModal from '@/components/cobranza/GestionarVencidaModal'
import ProcesarCastigoModal from '@/components/contable/ProcesarCastigoModal'
import ProtectedPage from '@/components/auth/ProtectedPage'
import { usePermission } from '@/hooks/usePermission'
import { apiRequest } from '@/lib/api/api'
import { conRespaldoOffline } from '@/lib/offline/conRespaldoOffline'
import {
  vencidasService,
  type CuentaVencida,
  type NivelRiesgo,
  type DecisionCastigo,
} from '@/services/vencidas-service'
import { exportService } from '@/services/export-service'
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'
import { toast } from 'sonner'
import { offlineStore } from '@/lib/offline/offlineDb'
import { resolveRiesgoObligacion } from '@/lib/rutas/riesgo-obligacion'
import Paginador from '@/components/ui/Paginador'
import { SkeletonTabla } from '@/components/ui/Skeleton'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { DECISIONES_CUENTA_VENCIDA } from '@/lib/display-labels'
import Tooltip from '@/components/ui/Tooltip'
import Cifra from '@/components/ui/Cifra'

type ViewMode = 'list' | 'grid'

// ── Helpers ──────────────────────────────────────────────────────────────────

function getEstadoBadge(estado: string) {
  const config: Record<string, { color: string; label: string }> = {
    EN_MORA: { color: 'bg-amber-50 text-amber-700 border-amber-200', label: 'En Mora' },
    INCUMPLIDO: { color: 'bg-rose-50  text-rose-700  border-rose-200', label: 'Incumplido' },
    PERDIDA: { color: 'bg-slate-900 text-white border-slate-700', label: 'Pérdida' },
  }
  const { color, label } = config[estado] || {
    color: 'bg-slate-100 text-slate-600 border-slate-200',
    label: estado,
  }
  return (
    <span
      className={cn(
        'px-2 py-0.5 rounded-full text-[10px] font-black border inline-flex items-center gap-1',
        color,
      )}
    >
      {label}
    </span>
  )
}

// ── Componente principal ──────────────────────────────────────────────────────

function CuentasVencidasContent() {
  const { can, rol } = usePermission()
  const esContador = rol === 'CONTADOR'

  const [cuentas, setCuentas] = useState<CuentaVencida[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const [showGestionarModal, setShowGestionarModal] = useState(false)
  const [showCastigoModal, setShowCastigoModal] = useState(false)
  const [selectedCuenta, setSelectedCuenta] = useState<CuentaVencida | null>(null)
  const [filtroRuta, setFiltroRuta] = useState<string | null>(null)
  const [filtroSeveridad, setFiltroSeveridad] = useState<string>('TODOS')
  const [paginaVencidas, setPaginaVencidas] = useState(1)
  const [totales, setTotales] = useState({ totalVencido: 0, diasPromedioVencimiento: 0 })

  const rolesConGestion = ['SUPER_ADMINISTRADOR', 'ADMIN', 'COORDINADOR', 'CONTADOR']
  const puedeGestionar =
    can('CUENTAS_VENCIDAS_GESTIONAR') ||
    can('CUENTAS_VENCIDAS_PROCESAR') ||
    rolesConGestion.includes(rol || '')
  const puedeExportar = can('CUENTAS_VENCIDAS_EXPORTAR') || rolesConGestion.includes(rol || '')

  const fetchCuentasVencidas = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const filtros = {
        busqueda: busqueda || undefined,
        rutaId: filtroRuta || undefined,
      }
      const response = await vencidasService.obtenerCuentasVencidas(filtros)
      setCuentas(response.cuentas)
      setTotales({
        totalVencido: response.totales.totalVencido,
        diasPromedioVencimiento: response.totales.diasPromedioVencimiento,
      })
    } catch (err) {
      console.error('Error fetching cuentas vencidas:', err)
      try {
        const offPrestamos = await offlineStore.getAll<OfflinePrestamo>('prestamos')
        const offClientes = await offlineStore.getAll<OfflineCliente>('clientes')
        const vencidas: CuentaVencida[] = offPrestamos
          // Guarda de tipo y no un filtro cualquiera: la copia offline guarda `estado`
          // como texto porque IndexedDB no tiene enums, y el consumidor espera
          // `EstadoPrestamo`. Con el predicado, el propio filtro lo estrecha a los dos
          // valores que comprueba y no hace falta ningun cast.
          .filter(
            (p): p is OfflinePrestamo & { estado: 'EN_MORA' | 'INCUMPLIDO' } =>
              p.estado === 'EN_MORA' || p.estado === 'INCUMPLIDO',
          )
          .map((p) => {
            const cli = offClientes.find((c) => c.id === p.clienteId)
            const diasVencidos = diasVencidosDesde(
              p.fechaFin || toBogotaDateTimeOffsetIso(new Date()),
            )
            const nivelRiesgo = resolveRiesgoObligacion({
              row: p,
              estadoCalculado: p.estado,
              diasMora: diasVencidos,
              cuotasVencidas: p.cuotasVencidas || 0,
            }) as NivelRiesgo
            return {
              id: p.id,
              numeroPrestamo: p.numeroPrestamo || p.id,
              cliente: {
                nombre: cli ? `${cli.nombres} ${cli.apellidos}` : '',
                documento: cli?.dni || '',
              },
              fechaVencimiento: p.fechaFin || '',
              diasVencidos,
              // Ambos campos son obligatorios en OfflinePrestamo. Un `|| 0` aqui
              // escondia una copia local incompleta como si el cliente no debiera nada.
              saldoPendiente: p.saldoPendiente,
              montoOriginal: p.monto,
              ruta: '',
              nivelRiesgo,
              estado: p.estado,
            }
          })
        if (vencidas.length > 0) {
          setCuentas(vencidas)
          setError(null)
          return
        }
      } catch {
        /* ignore */
      }
      setError(mensajeDeError(err, 'Error al cargar las cuentas vencidas'))
      toast.error('No se pudieron cargar las cuentas vencidas')
    } finally {
      setLoading(false)
    }
  }, [busqueda, filtroRuta])

  // El aviso de progreso lo pone <ExportButton>: espera a que termine la
  // promesa, ensena "Generando Excel…" y se bloquea mientras dura.
  const handleExportExcel = async () => {
    try {
      await exportService.exportCuentasVencidas('excel', { busqueda: busqueda || undefined })
      toast.success('Reporte descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar'))
    }
  }
  const handleExportPDF = async () => {
    try {
      await exportService.exportCuentasVencidas('pdf', { busqueda: busqueda || undefined })
      toast.success('Reporte descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar'))
    }
  }

  const handleAccion = (cuenta: CuentaVencida) => {
    setSelectedCuenta(cuenta)
    if (esContador) setShowCastigoModal(true)
    else setShowGestionarModal(true)
  }

  const handleSaveDecision = async (data: {
    decision: DecisionCastigo
    montoInteres: number
    comentarios?: string
    diasGracia?: number
  }) => {
    try {
      if (!selectedCuenta) return

      // Llamar al endpoint de gestion vencida (con respaldo offline: si no hay
      // red, se encola y se sincroniza luego; el servidor valida al reproducir).
      const payloadGestion = {
        decision: data.decision,
        montoInteres: data.montoInteres,
        diasGracia: data.diasGracia ?? 0,
        comentarios: data.comentarios,
      }
      await conRespaldoOffline(
        () => apiRequest('POST', `loans/${selectedCuenta.id}/gestion-vencida`, payloadGestion),
        {
          type: 'gestion_vencida',
          endpoint: `loans/${selectedCuenta.id}/gestion-vencida`,
          method: 'POST',
          data: payloadGestion,
          description: `Gestión de cuenta vencida ${selectedCuenta.id}`,
        },
        { esOffline: true },
      )

      // Los nombres vienen de `lib/display-labels`. Este mapa local decia
      // «Prorroga», «Baja por perdida» y «Cobro juridico» —sin tildes— y
      // «Sin mora por ahora», mientras los dos modales de la misma gestion
      // usaban otros tres nombres para las mismas cuatro decisiones.
      const LABEL: Record<string, string> = Object.fromEntries(
        Object.entries(DECISIONES_CUENTA_VENCIDA).map(([clave, d]) => [
          clave,
          d.label,
        ]),
      )

      const descripcion =
        data.decision === 'PRORROGAR'
          ? 'La solicitud fue enviada a revisiones y se aplicara al ser aprobada.'
          : 'Los aprobadores recibieron una notificacion. La accion se aplicara al ser aprobada.'

      toast.success(`${LABEL[data.decision] || data.decision} enviada a revision`, {
        description: descripcion,
      })
      setShowGestionarModal(false)
      setShowCastigoModal(false)
      setSelectedCuenta(null)
      fetchCuentasVencidas()
    } catch (e) {
      toast.error(mensajeDeError(e, 'Error al procesar la decision'))
    }
  }

  useEffect(() => {
    fetchCuentasVencidas()
  }, [])
  useEffect(() => {
    const t = setTimeout(() => fetchCuentasVencidas(), 500)
    return () => clearTimeout(t)
  }, [busqueda, filtroRuta, fetchCuentasVencidas])

  // Tiempo real: pagos y préstamos afectan las cuentas vencidas
  useRealtimeData(
    ['pagos_actualizados', 'prestamos_actualizados', 'aprobaciones_actualizadas'],
    fetchCuentasVencidas,
  )
  usePageFocusRefresh(fetchCuentasVencidas)

  // Filtro local por severidad
  const cuentasFiltradas =
    filtroSeveridad === 'TODOS'
      ? cuentas
      : cuentas.filter((c) => severidadVencida(c.diasVencidos).label === filtroSeveridad)

  // Conteo por severidad
  const porSeveridad: Record<string, number> = {}
  cuentas.forEach((c) => {
    const s = severidadVencida(c.diasVencidos).label
    porSeveridad[s] = (porSeveridad[s] || 0) + 1
  })

  const totalCapital = cuentasFiltradas.reduce((a, c) => a + c.saldoPendiente, 0)
  // Paginacion local, 5 por pagina.
  const CUENTAS_POR_PAGINA = 5
  const totalPaginas = Math.max(1, Math.ceil(cuentasFiltradas.length / CUENTAS_POR_PAGINA))
  const paginaSegura = Math.min(paginaVencidas, totalPaginas)
  const cuentasPagina = cuentasFiltradas.slice(
    (paginaSegura - 1) * CUENTAS_POR_PAGINA,
    paginaSegura * CUENTAS_POR_PAGINA,
  )

  return (
    <div className="min-h-screen bg-slate-50 relative">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]" />
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-slate-500 opacity-10 blur-[100px]" />
      </div>

      <div className="relative z-10 px-6 md:px-8 py-8 space-y-6">
        {/* ── Header ── */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700 mb-2 border border-slate-200">
              <CalendarX className="h-3.5 w-3.5" />
              <span>
                {esContador
                  ? 'Contabilidad / Cartera Castigada'
                  : 'Cuentas Vencidas — Contrato Expirado'}
              </span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Cuentas </span>
              <span className="text-slate-900">Vencidas</span>
            </h1>
            <p className="text-sm text-slate-500 max-w-2xl mt-1 font-medium">
              {esContador
                ? 'Gestión contable de créditos expirados y procesos de castigo de cartera.'
                : 'Créditos con contrato expirado que aún tienen saldo pendiente. Define la acción: prorrogar, castigar o escalar.'}
              <span className="text-slate-400 ml-2">({cuentasFiltradas.length} registros)</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Tooltip texto="Actualizar">
              <button aria-label="Actualizar"
                onClick={fetchCuentasVencidas}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-slate-500 hover:text-blue-600 bg-white border border-slate-200 rounded-xl shadow-sm transition-all text-xs font-bold"
              >
                <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
                <span>Actualizar</span>
              </button>
            </Tooltip>
            {puedeExportar && (
              <ExportButton
                label="Exportar"
                onExportExcel={handleExportExcel}
                onExportPDF={handleExportPDF}
              />
            )}
          </div>
        </div>

        {/* ── Métricas ── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[
            {
              label: 'Capital Vencido',
              value: formatCurrency(totales.totalVencido),
              cifra: totales.totalVencido,
              icon: <TrendingDown className="h-5 w-5 text-rose-600" />,
              bg: 'bg-rose-50',
            },
            {
              label: 'Días Prom. Vencido',
              value: `${totales.diasPromedioVencimiento} días`,
              cifra: null,
              icon: <Clock className="h-5 w-5 text-amber-600" />,
              bg: 'bg-amber-50',
            },
            {
              label: 'Total Contratos',
              value: String(cuentas.length),
              cifra: null,
              icon: <Archive className="h-5 w-5 text-slate-600" />,
              bg: 'bg-slate-100',
            },
            {
              label: 'Capital Visible',
              value: formatCurrency(totalCapital),
              cifra: totalCapital,
              icon: <DollarSign className="h-5 w-5 text-blue-600" />,
              bg: 'bg-blue-50',
            },
          ].map((m) => (
            <div
              key={m.label}
              className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4"
            >
              <div className={cn('p-2.5 rounded-xl shrink-0', m.bg)}>{m.icon}</div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  {m.label}
                </p>
                {m.cifra != null ? (
                  <Cifra valor={m.cifra} tamano="grande" className="font-black text-slate-900 mt-0.5" />
                ) : (
                  <p className="text-lg sm:text-xl font-black text-slate-900 mt-0.5">{m.value}</p>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* ── Filtro por severidad ── */}
        <div className="flex items-center gap-2 flex-wrap">
          {/*
            * Las etiquetas salen de la escala, no de una lista escrita aqui.
            *
            * Antes esta lista incluia 'Reciente', que la escala de esta
            * pantalla NO produce: ese chip seleccionaba cero cuentas siempre y
            * se leia como «no hay cuentas recientes». Y el color tambien salia
            * de un mapa propio, donde 'Reciente' era verde mientras en la
            * pantalla del supervisor era amarillo.
            */}
          {['TODOS', ...ETIQUETAS_DE_SEVERIDAD].map((s) => {
            const count = s === 'TODOS' ? cuentas.length : porSeveridad[s] || 0
            const isActive = filtroSeveridad === s
            return (
              <button
                key={s}
                onClick={() => setFiltroSeveridad(s)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border transition-all',
                  isActive
                    ? s === 'TODOS'
                      ? 'bg-primary text-white border-primary'
                      : cn(badgeDeSeveridad(s), 'shadow-sm')
                    : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300',
                )}
              >
                {s}
                <span
                  className={cn(
                    'ml-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-black',
                    isActive ? 'bg-white/30' : 'bg-slate-100 text-slate-500',
                  )}
                >
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        {/* ── Filtros ── */}
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
          <div className="relative w-full min-w-0 md:flex-1">
            <Buscador
              etiqueta="Buscar por cliente o número de préstamo..."
              valor={busqueda} cambiar={setBusqueda}
              buscando={loading}
              opciones={cuentas.flatMap(c => [c.cliente.nombre, c.numeroPrestamo, c.cliente.documento])}
            />
          </div>
          <div className="bg-slate-50 p-2 rounded-xl border border-slate-200 w-full md:w-auto">
            <FiltroRuta
              onRutaChange={(r) => setFiltroRuta(r)}
              selectedRutaId={filtroRuta}
              showAllOption
              hideLabel
            />
          </div>
          <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-sm">
            <button aria-label="Ver como lista"
              onClick={() => setViewMode('list')}
              className={cn(
                'p-2 rounded-lg transition-all',
                viewMode === 'list' ? 'bg-white text-primary shadow-sm' : 'text-slate-400',
              )}
            >
              <List className="h-4 w-4" />
            </button>
            <button aria-label="Ver como cuadrícula"
              onClick={() => setViewMode('grid')}
              className={cn(
                'p-2 rounded-lg transition-all',
                viewMode === 'grid' ? 'bg-white text-primary shadow-sm' : 'text-slate-400',
              )}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ── Contenido ── */}
        {loading && cuentasFiltradas.length === 0 ? (
          <div aria-busy="true">
            <span className="sr-only">Cargando cuentas vencidas…</span>
            <SkeletonTabla filas={6} columnas={5} />
          </div>
        ) : error && cuentasFiltradas.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-2xl border border-slate-200 border-dashed">
            <AlertCircleIcon className="h-12 w-12 text-rose-500 mx-auto mb-4" />
            <h3 className="text-lg font-bold text-slate-900 mb-2">Error al cargar datos</h3>
            <p className="text-slate-500 mb-4">{error}</p>
            <button
              onClick={fetchCuentasVencidas}
              className="px-4 py-2 bg-accion text-white rounded-xl hover:bg-accion-fuerte text-sm font-bold transition-colors"
            >
              Reintentar
            </button>
          </div>
        ) : cuentasFiltradas.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-2xl border border-slate-200 border-dashed">
            <div className="shrink-0 inline-flex p-4 rounded-full bg-slate-100 mb-4">
              <Archive className="h-8 w-8 text-slate-400" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-1">Sin cuentas vencidas</h3>
            <p className="text-slate-500 font-medium">
              No se encontraron contratos expirados con los filtros aplicados.
            </p>
          </div>
        ) : viewMode === 'list' ? (
          /* ── LISTA ── */
          <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-sm overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-500">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4 font-bold tracking-wider">Préstamo / Cliente</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Severidad</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Estado</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Venció</th>
                    <th className="px-6 py-4 font-bold tracking-wider text-center">Días Vencido</th>
                    <th className="px-6 py-4 font-bold tracking-wider text-right">Saldo</th>
                    {puedeGestionar && (
                      <th className="px-6 py-4 font-bold tracking-wider text-right">Acción</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cuentasPagina.map((c) => {
                    const severidad = severidadVencida(c.diasVencidos)
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/50 transition-colors group">
                        <td className="px-6 py-4">
                          <div className="font-bold text-slate-900 group-hover:text-primary transition-colors">
                            {c.cliente.nombre}
                          </div>
                          <div className="text-xs font-medium text-slate-500 tabular-nums">
                            {c.numeroPrestamo}
                          </div>
                          <div className="text-[10px] text-slate-400">{c.ruta}</div>
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={cn(
                              'px-2.5 py-1 rounded-full text-[10px] font-black border',
                              severidad.badge,
                            )}
                          >
                            {severidad.label}
                          </span>
                        </td>
                        <td className="px-6 py-4">{getEstadoBadge(c.estado)}</td>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-1.5 text-slate-600 text-xs">
                            <Calendar className="h-3.5 w-3.5 text-slate-400" />
                            {formatFechaBogota(c.fechaVencimiento)}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-center">
                          <span className="px-2 py-0.5 bg-rose-50 text-rose-700 rounded-full text-xs font-black border border-rose-100">
                            {c.diasVencidos}d
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="font-black text-slate-900">
                            {formatCurrency(c.saldoPendiente)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Original: {formatCurrency(c.montoOriginal)}
                          </div>
                        </td>
                        {puedeGestionar && (
                          <td className="px-6 py-4 text-right">
                            <button
                              onClick={() => handleAccion(c)}
                              className={cn(
                                'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black transition-all shadow-sm hover:shadow-md',
                                esContador
                                  ? 'bg-accion text-white hover:bg-accion-fuerte'
                                  : 'bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 hover:border-rose-300',
                              )}
                            >
                              {esContador ? (
                                <Archive className="h-3.5 w-3.5" />
                              ) : (
                                <Gavel className="h-3.5 w-3.5" />
                              )}
                              {esContador ? 'Procesar' : 'Gestionar'}
                            </button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {/* Móvil: cada cuenta vencida es una tarjeta; lo secundario se despliega */}
            <div className="md:hidden divide-y divide-slate-100">
              {cuentasPagina.map((c) => {
                const severidad = severidadVencida(c.diasVencidos)
                return (
                  <TarjetaCuentaVencida
                    key={c.id}
                    cuenta={c}
                    severidad={severidad}
                    puedeGestionar={puedeGestionar}
                    esContador={esContador}
                    onAccion={() => handleAccion(c)}
                  />
                )
              })}
            </div>
            <Paginador
              pagina={paginaSegura}
              totalPaginas={totalPaginas}
              onCambiar={setPaginaVencidas}
              resumen={`${cuentasFiltradas.length} contrato(s) vencido(s)`}
              className="px-6 pb-4"
            />
          </div>
        ) : (
          <>
            {/* ── GRID ── */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
              {cuentasPagina.map((cuenta) => {
                const severidad = severidadVencida(cuenta.diasVencidos)
                return (
                  <div
                    key={cuenta.id}
                    className="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-lg hover:-translate-y-1 transition-all duration-300 overflow-hidden flex flex-col group"
                  >
                    <div className={cn('h-1.5 w-full', severidad.barColor)} />
                    <div className="p-5 flex-1 space-y-4">
                      <div className="flex justify-between items-start">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 group-hover:text-primary transition-colors">
                            {cuenta.cliente.nombre}
                          </div>
                          <div className="text-xs font-medium text-slate-500 tabular-nums">
                            {cuenta.numeroPrestamo}
                          </div>
                          <div className="text-xs text-slate-400">{cuenta.cliente.documento}</div>
                        </div>
                        <span
                          className={cn(
                            'px-2.5 py-1 rounded-full text-[10px] font-black border',
                            severidad.badge,
                          )}
                        >
                          {severidad.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="bg-rose-50 p-3 rounded-xl border border-rose-100">
                          <p className="text-[9px] font-black text-rose-400 uppercase tracking-widest mb-1">
                            Vencido hace
                          </p>
                          <p className="font-black text-rose-700 text-lg">{cuenta.diasVencidos}d</p>
                        </div>
                        <div className="bg-slate-50 p-3 rounded-xl min-w-0">
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">
                            Saldo
                          </p>
                          <Cifra valor={Number(cuenta.saldoPendiente)} tamano="normal" className="font-black text-slate-900" />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 text-xs">
                        <Calendar className="h-3.5 w-3.5 text-slate-400" />
                        <span className="text-slate-500">
                          Venció:{' '}
                          <span className="font-bold text-slate-700">
                            {formatFechaBogota(cuenta.fechaVencimiento)}
                          </span>
                        </span>
                      </div>

                      <div className="flex items-center justify-between">
                        {getEstadoBadge(cuenta.estado)}
                        <span className="text-[10px] text-slate-400 font-medium">
                          {cuenta.ruta || 'Sin ruta'}
                        </span>
                      </div>
                    </div>

                    {puedeGestionar && (
                      <div className="px-5 pb-4">
                        <button
                          onClick={() => handleAccion(cuenta)}
                          className={cn(
                            'w-full py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 shadow-sm',
                            esContador
                              ? 'bg-accion text-white hover:bg-accion-fuerte'
                              : 'bg-white border border-rose-200 text-rose-700 hover:bg-rose-600 hover:text-white hover:border-rose-600',
                          )}
                        >
                          {esContador ? (
                            <Archive className="h-3.5 w-3.5" />
                          ) : (
                            <Gavel className="h-3.5 w-3.5" />
                          )}
                          {esContador ? 'Procesar Castigo' : 'Gestionar Cuenta'}
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <Paginador
              pagina={paginaSegura}
              totalPaginas={totalPaginas}
              onCambiar={setPaginaVencidas}
              resumen={`${cuentasFiltradas.length} contrato(s) vencido(s)`}
            />
          </>
        )}
      </div>

      {/* Modal Gestionar (Admin/Coordinador) */}
      {showGestionarModal && selectedCuenta && (
        <GestionarVencidaModal
          cuenta={selectedCuenta}
          onClose={() => {
            setShowGestionarModal(false)
            setSelectedCuenta(null)
          }}
          onConfirm={(data) => {
            handleSaveDecision({
              decision: data.decision,
              montoInteres: data.montoInteres,
              comentarios: data.comentarios,
              diasGracia: data.diasGracia,
            })
          }}
        />
      )}

      {/* Modal Procesar Castigo (Contador) */}
      {showCastigoModal && selectedCuenta && (
        <ProcesarCastigoModal
          cuenta={selectedCuenta}
          onClose={() => {
            setShowCastigoModal(false)
            setSelectedCuenta(null)
          }}
          onConfirm={(data) => {
            /**
             * Esto NO llamaba a nada.
             *
             * El `onConfirm` recibía los datos y solo cerraba el diálogo. El
             * contador elegía el tipo de castigo, escribía la justificación
             * —que el modal exige con `disabled={!motivo}`— y confirmaba; la
             * cuenta seguía viva en cartera, contando como recuperable, y no
             * aparecía ni un aviso de error. La pantalla le decía que sí.
             *
             * A diecinueve líneas de aquí, el `onConfirm` del otro modal ya
             * hacía lo correcto, así que esto se enchufa a la MISMA función en
             * vez de abrir un segundo camino: `handleSaveDecision` manda la
             * decisión con respaldo offline, avisa, cierra los dos diálogos y
             * recarga la lista.
             *
             * El tipo de castigo va dentro de los comentarios a propósito: el
             * backend registra el castigo como una solicitud de aprobación
             * (`BAJA_POR_PERDIDA`) y no distingue total de parcial, así que
             * quien aprueba necesita leerlo. OJO: el modal ofrece «Castigo
             * Parcial» sin un campo donde escribir el monto, y el servidor
             * trata las dos opciones igual.
             */
            void handleSaveDecision({
              decision: 'CASTIGAR',
              montoInteres: 0,
              comentarios: `${
                data.tipoCastigo === 'PARCIAL' ? 'Castigo parcial' : 'Castigo total'
              }: ${data.motivo}`,
            })
          }}
        />
      )}
    </div>
  )
}

/**
 * Tarjeta móvil de una cuenta vencida: préstamo y cliente arriba con sus
 * badges de color, saldo y días de vencido siempre visibles, y el resto
 * (fecha de vencimiento, ruta, monto original) se despliega.
 */
function TarjetaCuentaVencida({
  cuenta, severidad, puedeGestionar, esContador, onAccion,
}: {
  cuenta: CuentaVencida
  severidad: ReturnType<typeof severidadVencida>
  puedeGestionar: boolean
  esContador: boolean
  onAccion: () => void
}) {
  const [abierta, setAbierta] = useState(false)
  return (
    <article className="px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold text-slate-900 truncate">{cuenta.cliente.nombre}</div>
          <div className="text-xs font-medium text-slate-500 tabular-nums truncate">{cuenta.numeroPrestamo}</div>
          <div className="text-xs text-slate-400 truncate">{cuenta.ruta || 'Sin ruta'}</div>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <span className={cn('px-2.5 py-1 rounded-full text-[10px] font-black border', severidad.badge)}>
            {severidad.label}
          </span>
          {getEstadoBadge(cuenta.estado)}
        </div>
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Saldo pendiente</div>
          <div className="font-black text-slate-900 text-lg tabular-nums">{formatCurrency(cuenta.saldoPendiente)}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="px-2 py-0.5 bg-rose-50 text-rose-700 rounded-full text-xs font-black border border-rose-100 inline-block">
            {cuenta.diasVencidos}d vencido
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setAbierta((v) => !v)}
        aria-expanded={abierta}
        className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-primary transition-colors min-h-[32px]"
      >
        {abierta ? 'Ver menos' : 'Ver más detalles'}
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', abierta && 'rotate-180')} />
      </button>

      {abierta && (
        <div className="mt-2 space-y-2 border-t border-slate-100 pt-3 text-sm">
          <div className="flex items-center gap-1.5 text-slate-600">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-500">Venció:</span>
            <span className="font-bold text-slate-700">{formatFechaBogota(cuenta.fechaVencimiento)}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Monto original</span>
            <span className="font-bold text-slate-700 tabular-nums">{formatCurrency(cuenta.montoOriginal)}</span>
          </div>
        </div>
      )}

      {puedeGestionar && (
        <button
          onClick={onAccion}
          className={cn(
            'mt-3 w-full py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 shadow-sm min-h-[44px]',
            esContador
              ? 'bg-accion text-white hover:bg-accion-fuerte'
              : 'bg-white border border-rose-200 text-rose-700 hover:bg-rose-600 hover:text-white hover:border-rose-600',
          )}
        >
          {esContador ? <Archive className="h-3.5 w-3.5" /> : <Gavel className="h-3.5 w-3.5" />}
          {esContador ? 'Procesar Castigo' : 'Gestionar Cuenta'}
        </button>
      )}
    </article>
  )
}

export default function CuentasVencidasPage() {
  return (
    <ProtectedPage permiso="CUENTAS_VENCIDAS_VIEW">
      <CuentasVencidasContent />
    </ProtectedPage>
  )
}
