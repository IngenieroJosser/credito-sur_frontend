'use client'

import { mensajeDeError } from '@/lib/mensaje-de-error'

import { numero, texto } from '@/lib/valores-de-api'
import { formatFechaBogota } from '@/lib/format-date'
/**
 * ============================================================================
 * MÓDULO DE REVISIONES - Centro de Aprobaciones
 * ============================================================================
 * 
 * @description
 * Vista centralizada para gestionar todas las solicitudes pendientes de aprobación.
 * Muestra las aprobaciones organizadas por categoría (Clientes, Créditos, Gastos, etc.)
 * con tabs para navegar entre ellas. SuperAdmin y Admin tienen acceso a una pestaña
 * especial de "Revisión Final" donde deciden sobre items rechazados/eliminados.
 * 
 * Reutiliza el NotificacionDetalleModal para mostrar el detalle completo de cada
 * solicitud (créditos, clientes, gastos) con la misma funcionalidad de edición.
 * 
 * @roles ['SUPER_ADMINISTRADOR', 'ADMIN', 'COORDINADOR']
 */

import { useState, useEffect, useCallback } from 'react'
import { logger } from '@/lib/logger'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import {
  ShieldCheck,
  Users,
  CreditCard,
  Wallet,
  Landmark,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Loader2,
  Eye,
  User,
  Ban,
  RotateCcw,
  Calendar,
  TrendingDown,
  Gavel,
  Filter,
  MapPin,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { formatCurrency, formatMilesCOP, tiempoTranscurrido } from '@/lib/utils'
import { aprobacionesService, type Aprobacion, type PendingResponse, type SuperadminReviewResponse } from '@/services/aprobaciones-service'
import { alertasClientesService, type AlertaCliente } from '@/services/alertas-clientes-service'
import { prestamosService } from '@/services/prestamos-service'
import { rutasService, type Ruta } from '@/services/rutas-service'
import { TipoAprobacion } from '@/types/enums'
import { toast } from 'sonner'

import NotificacionDetalleModal, {
  type DetallesEditados,
} from '@/components/dashboards/shared/NotificacionDetalleModal'
import type {
  Notificacion,
  NotificacionParaDetalle,
} from '@/services/notificaciones-service'
import AlertaClienteDetalleModal from '@/components/notificaciones/AlertaClienteDetalleModal'
import ProrrogaDetalleModal, { type ProrrogaData } from '@/components/revisiones/ProrrogaDetalleModal'
import ReprogramacionDetalleModal, { type ReprogramacionData } from '@/components/revisiones/ReprogramacionDetalleModal'
import ConfirmRejectModal from '@/components/ui/ConfirmRejectModal'
import { SkeletonTarjetas } from '@/components/ui/Skeleton'
import TipoCreditoIndicador from '@/components/creditos/TipoCreditoIndicador'
import {

  enriquecerAprobacionConContexto,
  montoSolicitudConocido,
  resumenAprobacionOperativa,
} from '@/lib/aprobaciones/presentacion-aprobacion'
import { DECISIONES_CUENTA_VENCIDA, humanizeEnumLabel } from '@/lib/display-labels'
import { Selector } from '@/components/ui/Selector'
import Tooltip from '@/components/ui/Tooltip'
import Cifra from '@/components/ui/Cifra'

// Configuración de categorías con meta visual
// `icon` es un componente de lucide-react, no `any`: `LucideIcon` es el tipo que la propia
// libreria exporta para eso, y con el un icono mal importado deja de compilar.
const CATEGORIAS: Record<
  string,
  {
    label: string
    icon: LucideIcon
    color: string
    bgColor: string
    borderColor: string
    tipoNotif: string
  }
> = {
  NUEVO_CLIENTE: {
    label: 'Clientes',
    icon: Users,
    color: 'text-blue-600',
    bgColor: 'bg-blue-50',
    borderColor: 'border-blue-200',
    tipoNotif: 'CLIENTE',
  },
  NUEVO_PRESTAMO: {
    label: 'Créditos',
    icon: CreditCard,
    color: 'text-emerald-600',
    bgColor: 'bg-emerald-50',
    borderColor: 'border-emerald-200',
    tipoNotif: 'PRESTAMO',
  },
  GASTO: {
    label: 'Gastos',
    icon: Wallet,
    color: 'text-amber-600',
    bgColor: 'bg-amber-50',
    borderColor: 'border-amber-200',
    tipoNotif: 'GASTO',
  },
  SOLICITUD_BASE_EFECTIVO: {
    label: 'Base de Efectivo',
    icon: Landmark,
    color: 'text-purple-600',
    bgColor: 'bg-purple-50',
    borderColor: 'border-purple-200',
    tipoNotif: 'SOLICITUD_DINERO',
  },
  PAGO_TRANSFERENCIA: {
    label: 'Pagos por transferencia',
    icon: Landmark,
    color: 'text-sky-700',
    bgColor: 'bg-sky-50',
    borderColor: 'border-sky-200',
    tipoNotif: 'PAGO',
  },
  PRORROGA_PAGO: {
    label: 'Prórrogas',
    icon: Clock,
    color: 'text-rose-600',
    bgColor: 'bg-rose-50',
    borderColor: 'border-rose-200',
    tipoNotif: 'SISTEMA',
  },
  BAJA_POR_PERDIDA: {
    label: 'Bajas por pérdida',
    icon: AlertTriangle,
    color: 'text-slate-600',
    bgColor: 'bg-slate-50',
    borderColor: 'border-slate-200',
    tipoNotif: 'SISTEMA',
  },
  // ── Gestión Mora ──────────────────────────────────────────────────────
  ASIGNAR_MORA: {
    label: 'Intereses de Mora',
    icon: TrendingDown,
    color: 'text-amber-600',
    bgColor: 'bg-amber-50',
    borderColor: 'border-amber-200',
    tipoNotif: 'SISTEMA',
  },
  GESTION_VENCIDA: {
    label: 'Cuentas Vencidas',
    icon: Gavel,
    color: 'text-rose-700',
    bgColor: 'bg-rose-50',
    borderColor: 'border-rose-200',
    tipoNotif: 'SISTEMA',
  },
  // ── Reprogramaciones ──────────────────────────────────────────────────
  REPROGRAMACION_CUOTA: {
    label: 'Reprogramaciones',
    icon: Calendar,
    color: 'text-orange-600',
    bgColor: 'bg-orange-50',
    borderColor: 'border-orange-200',
    tipoNotif: 'REPROGRAMACION',
  },
}

const formatFecha = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return formatFechaBogota(d, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })
}

const toBogotaDateKey = (value: string | null | undefined) => {
  if (!value) return null
  const raw = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
  const year = get('year')
  const month = get('month')
  const day = get('day')
  return year && month && day ? `${year}-${month}-${day}` : null
}

const formatFechaCortaBogota = (value: string | null | undefined) => {
  const key = toBogotaDateKey(value)
  if (!key) return '?'
  const date = new Date(`${key}T12:00:00-05:00`)
  return formatFechaBogota(date, { day: '2-digit', month: 'short' })
}

const textValue = (...values: unknown[]) => {
  for (const value of values) {
    if (value === null || value === undefined) continue
    const str = String(value).trim()
    if (str && str !== 'undefined' && str !== 'null' && str !== '—') return str
  }
  return ''
}

const getAlertaClienteNombre = (alerta: AlertaCliente) => {
  const snapshot = alerta.snapshotCliente || {}
  const cliente = snapshot.cliente || alerta.cliente || {}
  return textValue(
    `${cliente.nombres || ''} ${cliente.apellidos || ''}`,
    'Cliente sin nombre',
  )
}

const getAlertaMetricas = (alerta: AlertaCliente) => {
  const snapshot = alerta.snapshotCliente || {}
  const creditos = Array.isArray(snapshot.creditos) ? snapshot.creditos : []
  // Los tres callbacks leen los mismos cinco campos del credito del snapshot: se declaran
  // una vez. Con `any`, un `esCarteraActiva` mal escrito habria hecho que TODO credito
  // contara como activo, y de ahi salen el saldo de cartera y las cuotas vencidas que ve
  // quien aprueba.
  type CreditoDelSnapshot = {
    esCarteraActiva?: boolean | null
    estado?: string | null
    estadoAprobacion?: string | null
    saldoPendiente?: number | string | null
    cuotasVencidas?: number | null
  }
  const esActiva = (credito: CreditoDelSnapshot) => {
    if (credito?.esCarteraActiva === true) return true
    if (credito?.esCarteraActiva === false) return false

    const estado = String(credito?.estado || '').toUpperCase()
    const estadoAprobacion = String(credito?.estadoAprobacion || '').toUpperCase()
    return (
      ['ACTIVO', 'EN_MORA', 'INCUMPLIDO'].includes(estado) &&
      !['PENDIENTE', 'RECHAZADO'].includes(estadoAprobacion)
    )
  }
  const saldoCarteraActiva = creditos
    .filter(esActiva)
    .reduce(
      (sum: number, credito: CreditoDelSnapshot) =>
        sum + Number(credito.saldoPendiente || 0),
      0,
    )
  const cuotasVencidas = creditos
    .filter(esActiva)
    .reduce(
      (sum: number, credito: CreditoDelSnapshot) =>
        sum + Number(credito.cuotasVencidas || 0),
      0,
    )
  const metricas = snapshot.metricas || {}
  const tieneDetalleCreditos = creditos.length > 0

  return {
    ...metricas,
    saldoPendienteTotal: tieneDetalleCreditos
      ? saldoCarteraActiva
      : (
      metricas.saldoPendienteCarteraActiva ??
      metricas.saldoPendienteTotal ??
      0
      ),
    cuotasVencidas: tieneDetalleCreditos
      ? cuotasVencidas
      : (metricas.cuotasVencidas ?? 0),
    creditosActivos: tieneDetalleCreditos
      ? creditos.filter(esActiva).length
      : (metricas.creditosActivos ?? 0),
    creditosPendientesRevision: tieneDetalleCreditos
      ? creditos.filter((credito) => !esActiva(credito)).length
      : (metricas.creditosPendientesRevision ?? 0),
  }
}

const resolveFechaOriginalReprogramacion = (
  // Los tres campos que se leen de los datos de la solicitud, que es una columna `Json`.
  datos: {
    fechaGestionOriginal?: string | null
    fechaOperativaRuta?: string | null
    fechaVencimientoOriginal?: string | null
  } | null,
  creadoEn?: string | null,
) => {
  const fechaGestion =
    toBogotaDateKey(datos?.fechaGestionOriginal) ||
    toBogotaDateKey(datos?.fechaOperativaRuta)
  if (fechaGestion) return fechaGestion

  const fechaCuota = toBogotaDateKey(datos?.fechaVencimientoOriginal)
  const fechaCreacion = toBogotaDateKey(creadoEn || null)
  if (fechaCuota && fechaCreacion && fechaCuota < fechaCreacion) {
    return fechaCreacion
  }

  return fechaCuota || datos?.fechaVencimientoOriginal || null
}

/**
 * Transforma un objeto de aprobación al formato que recibe NotificacionDetalleModal
 */
// El retorno se ANOTA: sin eso TypeScript ensancha los literales de `estado` y `tipo` a
// `string`, y el puente deja de comprobar que produce una notificacion valida. Que es
// justo lo que este puente tiene que garantizar.
// Los conversores viven en `lib/valores-de-api`: estaban escritos a mano aqui y en el modal
// de pago regularizado, y hacian falta en seis sitios mas. Una sola copia.

const decisionDeProrroga = (
  valor: unknown,
): 'PRORROGAR' | 'CASTIGAR' | 'DEJAR_QUIETO' | undefined => {
  const d = String(valor ?? '').trim().toUpperCase()
  return d === 'PRORROGAR' || d === 'CASTIGAR' || d === 'DEJAR_QUIETO'
    ? d
    : undefined
}



const aprobacionToNotificacion = (item: Aprobacion): NotificacionParaDetalle => {
  const datos = item.datosSolicitud || {}
  const cat = CATEGORIAS[item.tipoAprobacion] || CATEGORIAS.BAJA_POR_PERDIDA
  const resumenOperativo = resumenAprobacionOperativa(item)

  // Construir titulo y mensaje ricos segun el tipo
  let titulo = cat.label
  let mensaje = `Solicitud de ${cat.label.toLowerCase()} por ${item.solicitante}`

  if (resumenOperativo) {
    titulo = resumenOperativo.titulo
    mensaje = resumenOperativo.subtitulo
  }

  // Ajuste específico para gastos provisionales
  if (item.tipoAprobacion === 'GASTO' && (datos.esProvisional === true || datos.esProvisional === 'true')) {
    titulo = 'Gasto Provisional'
    mensaje = `Solicitud de gasto por ${item.solicitante}`
  } else if (item.tipoAprobacion === 'GASTO') {
    // Gasto legacy
    titulo = 'Solicitud de Gasto (Legacy)'
    mensaje = `Solicitud de gasto por ${item.solicitante} (sin impacto de caja)`
  }

  if (item.tipoAprobacion === 'PRORROGA_PAGO' || datos.tipo === 'GESTION_VENCIDA' || datos.tipo === 'ASIGNAR_MORA') {
    const clienteNombre = texto(datos.cliente) || texto(datos.clienteNombre) || '—'
    const decision = texto(datos.decision) || 'PRORROGAR'
    // Los nombres de las decisiones salen de `lib/display-labels`. Este mapa
    // decía «Prórroga de Plazo», «Baja por Pérdida» y «Cobro Jurídico», y el
    // de más abajo en este MISMO archivo decía «📅 Prórroga», «🔴 Baja por
    // pérdida» y «⚖️ Cobro jurídico». Ninguno coincidía con los tres nombres
    // que ven las pantallas donde se PIDE la gestión, y esta es la pantalla
    // donde se aprueba: quien aprueba leía otra cosa que quien pidió.
    //
    // `ASIGNAR_MORA` se queda aquí: no es una decisión sobre una cuenta
    // vencida sino otro tipo de solicitud, y solo aparece en esta pantalla.
    const DECISION_LABEL: Record<string, string> = {
      ...Object.fromEntries(
        Object.entries(DECISIONES_CUENTA_VENCIDA).map(([clave, d]) => [
          clave,
          d.label,
        ]),
      ),
      ASIGNAR_MORA: 'Asignación de Mora',
    }
    titulo = `${DECISION_LABEL[decision] || cat.label} — ${clienteNombre}`
    if (decision === 'PRORROGAR' && numero(datos.diasGracia)) {
      mensaje = `${item.solicitante} solicitó una prórroga de ${numero(datos.diasGracia)} días para ${clienteNombre}${texto(datos.numeroPrestamo) ? ` (${texto(datos.numeroPrestamo)})` : ''}. Saldo: ${numero(datos.saldoPendiente) ? `$${formatMilesCOP(Number(numero(datos.saldoPendiente)))}` : '—'}.`
    } else if (decision === 'ASIGNAR_MORA') {
      mensaje = `${item.solicitante} asignó $${formatMilesCOP(Number(numero(datos.montoInteres) || 0))} de mora a ${clienteNombre}${texto(datos.numeroPrestamo) ? ` (${texto(datos.numeroPrestamo)})` : ''}.`
    } else {
      mensaje = `${item.solicitante} solicitó ${(DECISION_LABEL[decision] || decision).toLowerCase()} para ${clienteNombre}${texto(datos.numeroPrestamo) ? ` (${texto(datos.numeroPrestamo)})` : ''}.`
    }
  } else if (item.tipoAprobacion === 'REPROGRAMACION_CUOTA') {
    const clienteNombre = texto(datos.cliente) || texto(datos.clienteNombre) || '—'
    titulo = `Reprogramaciones — ${clienteNombre}`
    mensaje = `Solicitud de reprogramación por ${item.solicitante}`
  }

  return {
    id: item.id,
    titulo,
    mensaje,
    // `as Notificacion['tipo']`: `tipoNotif` es texto en la tabla de categorias y el
    // destino es una union cerrada. Los valores de esa tabla estan dentro de la union.
    tipo: cat.tipoNotif as Notificacion['tipo'],
    creadoEn: item.creadoEn,
    leida: false,
    entidadId: item.id,
    entidad: 'APROBACION',
    // HALLAZGO: los dos enums no coinciden en el genero. `Aprobacion.estado` es
    // PENDIENTE/APROBADO/RECHAZADO/CANCELADO (masculino, enums.ts:104) y
    // `Notificacion.estado` es PENDIENTE/APROBADA/RECHAZADA (femenino,
    // notificaciones-service.ts:17). Este puente pasaba el masculino tal cual, asi que la
    // notificacion quedaba con un estado que su propia union no contiene, y cualquier
    // comparacion contra 'APROBADA' daba falso. Se traduce.
    estado:
      item.estado === 'APROBADO'
        ? 'APROBADA'
        : item.estado === 'RECHAZADO'
          ? 'RECHAZADA'
          : 'PENDIENTE',
    solicitante: item.solicitante || 'Desconocido',
    approvalType: item.tipoAprobacion,
    detalles: datos,
    datosSolicitud: datos,
    metadata: {
      ...datos,
      tipoAprobacion: item.tipoAprobacion,
      estadoAprobacion: item.estado,
      solicitadoPor: item.solicitante,
      revisadoPor: item.rechazadoPor,
      fechaRevision: item.revisadoEn,
      motivoRechazo: item.comentarios,
      monto: montoSolicitudConocido(item),
    },
    // Los dos son nulables en la base y la notificacion los quiere opcionales.
    motivoRechazo: item.comentarios ?? undefined,
    revisadoPor: item.rechazadoPor ?? undefined,
  }
}

export default function RevisionesPage() {
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<PendingResponse | null>(null)
  const [superadminData, setSuperadminData] = useState<SuperadminReviewResponse | null>(null)
  const [alertasCliente, setAlertasCliente] = useState<AlertaCliente[]>([])
  const [activeTab, setActiveTab] = useState<string>('todos')
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [resolvingAlertaId, setResolvingAlertaId] = useState<string | null>(null)
  const [motivoResolucionAlerta, setMotivoResolucionAlerta] = useState('')
  const [notaSuperadmin, setNotaSuperadmin] = useState('')
  const [userRol, setUserRol] = useState<string>('')
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    type: 'APPROVE' | 'REJECT' | 'CONFIRMAR' | 'REVERTIR' | 'APPROVE_GASTO_PROVISIONAL' | 'CREAR_DEUDA' | 'REINTEGRAR' | 'ANULAR_LEGACY';
    item: Aprobacion;
  } | null>(null)

  // Filtros
  const [rutas, setRutas] = useState<Ruta[]>([])
  const [filtroRuta, setFiltroRuta] = useState<string>('')
  const [filtroPuntoVenta, setFiltroPuntoVenta] = useState<boolean>(false)

  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false)
  const [selectedItem, setSelectedItem] = useState<NotificacionParaDetalle | null>(
    null,
  )
  const [selectedAlertaCliente, setSelectedAlertaCliente] = useState<AlertaCliente | null>(null)
  const [resolveAlertaCliente, setResolveAlertaCliente] = useState<AlertaCliente | null>(null)

  // Modal dedicado para prorrogas
  const [prorrogaModalOpen, setProrrogaModalOpen] = useState(false)
  const [selectedProrroga, setSelectedProrroga] = useState<ProrrogaData | null>(null)

  // Modal dedicado para reprogramaciones
  const [reprogramacionModalOpen, setReprogramacionModalOpen] = useState(false)
  const [selectedReprogramacion, setSelectedReprogramacion] = useState<ReprogramacionData | null>(null)



  const canReviewRejected = userRol === 'SUPER_ADMINISTRADOR' || userRol === 'ADMIN'

  const closeAllDetailModals = () => {
    setIsDetailModalOpen(false)
    setSelectedItem(null)
    setProrrogaModalOpen(false)
    setSelectedProrroga(null)
    setReprogramacionModalOpen(false)
    setSelectedReprogramacion(null)
    setSelectedAlertaCliente(null)
    setResolveAlertaCliente(null)
    setMotivoResolucionAlerta('')
  }

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [pendientes, superadmin, rutasData, alertasData] = await Promise.allSettled([
        aprobacionesService.obtenerPendientes(),
        canReviewRejected
          ? aprobacionesService.obtenerRevisionSuperadmin()
          : Promise.resolve({ total: 0, items: [] }),
        rutasService.getAll(),
        alertasClientesService.listar({ estado: 'ACTIVA' }),
      ])

      if (pendientes.status === 'fulfilled') setData(pendientes.value)
      if (superadmin.status === 'fulfilled') setSuperadminData(superadmin.value)
      if (rutasData.status === 'fulfilled') setRutas(rutasData.value)
      if (alertasData.status === 'fulfilled') setAlertasCliente(alertasData.value)
    } catch (error) {
      console.error('Error cargando revisiones:', error)
      toast.error(mensajeDeError(error, 'Error al cargar las revisiones'))
    } finally {
      setLoading(false)
    }
  }, [canReviewRejected])

  useEffect(() => {
    const userData = localStorage.getItem('user')
    if (userData) {
      try {
        const user = JSON.parse(userData)
        setUserRol(user.rol || '')
      } catch { /* ignore */ }
    }
    const params = new URLSearchParams(window.location.search)
    if (params.get('tab') === 'alertas-clientes') {
      setActiveTab('alertas-clientes')
    }
  }, [])

  useEffect(() => {
    if (userRol) loadData()
  }, [userRol, loadData])

  useRealtimeData(
    ['aprobaciones_actualizadas', 'clientes_actualizados', 'prestamos_actualizados', 'dashboards_actualizados'],
    loadData,
  )

  // Helper para detectar si un item corresponde a una prorroga o gestion vencida
  const isProrrogaOrVencida = (item: Aprobacion) => {
    const datos = item.datosSolicitud || {}
    return (
      item.tipoAprobacion === 'PRORROGA_PAGO' ||
      datos.tipo === 'GESTION_VENCIDA' ||
      datos.tipo === 'ASIGNAR_MORA'
    )
  }

  // Helper para detectar si es un gasto provisional real
  // Acepta las dos formas por el mismo motivo que `isGastoProvisionalLegacy`, que la
  // llama: en una notificacion el tipo viene en `approvalType`, no en `tipoAprobacion`.
  const isGastoProvisional = (
    item: Aprobacion | NotificacionParaDetalle,
  ) => {
    const datos = item.datosSolicitud || {}
    const tipo =
      'tipoAprobacion' in item ? item.tipoAprobacion : item.approvalType
    return (
      tipo === 'GASTO' &&
      (datos.esProvisional === true || datos.esProvisional === 'true')
    )
  }

  /**
   * Si es una solicitud de gasto de las viejas, sin impacto de caja.
   *
   * HALLAZGO al tipar `selectedItem`: esta funcion pedia una `Aprobacion` y se la llamaba
   * con las dos cosas: una `Aprobacion` en la lista y una notificacion en el modal. En la
   * notificacion el tipo de aprobacion NO se llama `tipoAprobacion` sino `approvalType` (lo
   * pone `aprobacionToNotificacion` mas arriba), asi que desde el modal la comparacion era
   * `undefined === 'GASTO'`: siempre falsa, y el aviso de solicitud antigua no se mostraba
   * nunca ahi.
   *
   * Ahora acepta las dos formas y lee la que traiga cada una. Se quito tambien un
   * `const datos = item.datosSolicitud || {}` que no se usaba.
   */
  const isGastoProvisionalLegacy = (
    item: Aprobacion | NotificacionParaDetalle,
  ) => {
    const tipo =
      'tipoAprobacion' in item ? item.tipoAprobacion : item.approvalType
    return tipo === 'GASTO' && !isGastoProvisional(item)
  }

  const handleOpenDetail = async (item: Aprobacion) => {
    const datos = (item.datosSolicitud || {})
    if (item.tipoAprobacion === 'REPROGRAMACION_CUOTA') {
      setSelectedReprogramacion({
        id: item.id,
        solicitante: item.solicitante,
        creadoEn: item.creadoEn,
        estado: item.estado,
        cliente:                 texto(datos.cliente) || texto(datos.clienteNombre),
        clienteNombre:           texto(datos.clienteNombre) || texto(datos.cliente),
        numeroPrestamo:          texto(datos.numeroPrestamo),
        montoCuota:              numero(datos.montoCuota),
        fechaVencimientoOriginal:
          resolveFechaOriginalReprogramacion(datos, item.creadoEn) ?? undefined,
        fechaGestionOriginal:     texto(datos.fechaGestionOriginal) || texto(datos.fechaOperativaRuta),
        nuevaFechaVencimiento:   texto(datos.nuevaFechaVencimiento) || texto(datos.nuevaFecha),
        motivo:                  texto(datos.motivo) || texto(datos.comentarios),
        gestionadoPor:           texto(datos.gestionadoPor) || texto(datos.asignadoPor) || item.solicitante,
      })
      setReprogramacionModalOpen(true)
    } else if (isProrrogaOrVencida(item)) {
      // Abrir modal dedicado para prorrogas / gestion vencida
      setSelectedProrroga({
        id: item.id,
        solicitante: item.solicitante,
        creadoEn: item.creadoEn,
        estado: item.estado,
        // La decision es una de tres: se normaliza contra esa union en vez de pasar texto
        // suelto, que es lo que hacia el `any` y dejaba pintar un modal sin accion.
        decision:                decisionDeProrroga(datos.decision),
        cliente:                 texto(datos.cliente) || texto(datos.clienteNombre),
        clienteNombre:           texto(datos.clienteNombre) || texto(datos.cliente),
        numeroPrestamo:          texto(datos.numeroPrestamo),
        saldoPendiente:
          numero(datos.saldoPendiente) ?? item.montoSolicitud ?? undefined,
        montoInteres:            numero(datos.montoInteres),
        diasGracia:              numero(datos.diasGracia),
        fechaVencimientoOriginal: texto(datos.fechaVencimientoOriginal),
        nuevaFechaVencimiento:   texto(datos.nuevaFechaVencimiento),
        comentarios:             texto(datos.comentarios),
        gestionadoPor:           texto(datos.gestionadoPor) || texto(datos.asignadoPor) || item.solicitante,
      })
      setProrrogaModalOpen(true)
    } else {
      // Modal generico para el resto
      let itemDetallado = item
      if (item.tipoAprobacion === 'PAGO_TRANSFERENCIA') {
        try {
          const contexto = await aprobacionesService.obtenerContexto(item.id)
          itemDetallado = enriquecerAprobacionConContexto(item, contexto)
        } catch (error) {
          logger.warn('[Revisiones] No se pudo enriquecer el pago por transferencia', error)
        }
      }
      const notifData = aprobacionToNotificacion(itemDetallado)
      setSelectedItem(notifData)
      setIsDetailModalOpen(true)
    }
  }

  const handleOpenAlertaCliente = async (alerta: AlertaCliente) => {
    setSelectedAlertaCliente(alerta)
    try {
      const detalle = await alertasClientesService.obtenerDetalle(alerta.id)
      setSelectedAlertaCliente(detalle)
    } catch (error) {
      console.error('[Revisiones] Error cargando alerta de cliente:', error)
      toast.error(mensajeDeError(error, 'No se pudo cargar el detalle completo de la alerta'))
    }
  }

  const handleResolverAlertaCliente = async () => {
    if (!resolveAlertaCliente) return
    const motivo = motivoResolucionAlerta.trim()
    if (!motivo) {
      toast.error('Indica el motivo de resolución de la alerta')
      return
    }

    setResolvingAlertaId(resolveAlertaCliente.id)
    try {
      await alertasClientesService.resolver(resolveAlertaCliente.id, {
        motivoResolucion: motivo,
      })
      toast.success('Alerta resuelta correctamente')
      setResolveAlertaCliente(null)
      setSelectedAlertaCliente(null)
      setMotivoResolucionAlerta('')
      await loadData()
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al resolver la alerta'))
    } finally {
      setResolvingAlertaId(null)
    }
  }

  const handleApproveFromModal = async (
    entityId: string,
    type?: string,
    editedDetails?: DetallesEditados,
  ) => {
    const item = Object.values(data?.items || {}).flat().find(i => i.id === entityId)
    if (!item) return
    
    setProcessingId(item.id)
    try {
      if (item.tipoAprobacion === TipoAprobacion.REPROGRAMACION_CUOTA) {
        await prestamosService.aprobarReprogramacion(item.id)
      } else {
        await aprobacionesService.aprobar(item.id, {
          type: (type || item.tipoAprobacion) as TipoAprobacion,
          editedData: editedDetails,
        })
      }
      toast.success('Solicitud aprobada correctamente')
      closeAllDetailModals()
      await loadData()
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al aprobar'))
    } finally {
      setProcessingId(null)
    }
  }

  /**
   * Rechaza, y devuelve lo que el servidor diga que se deshizo.
   *
   * Rechazar un crédito nuevo no es un cambio de estado: revierte el
   * desembolso, devuelve el artículo al inventario y anula las cuotas. Esta
   * pantalla contestaba «Solicitud rechazada» y ya, sin leer siquiera el
   * mensaje del servidor, así que quien revisaba no tenía cómo saber si el
   * televisor había vuelto al stock ni si la plata volvió a la caja.
   */
  const enviarRechazo = async (
    item: Aprobacion,
    reason: string,
    resultadoRevision?: 'RECHAZADO_CON_DEUDA' | 'RECHAZADO_CON_REINTEGRO',
  ): Promise<string | null> => {
    if (item.tipoAprobacion === TipoAprobacion.REPROGRAMACION_CUOTA) {
      await prestamosService.rechazarReprogramacion(item.id, reason || undefined)
      return null
    }

    const respuesta = await aprobacionesService.rechazar(item.id, {
      type: item.tipoAprobacion as TipoAprobacion,
      motivoRechazo: reason,
      resultadoRevision,
    })

    // El servidor manda la frase con los efectos; si no la trae —una versión
    // anterior, o la cola offline— se queda el texto de siempre.
    const mensaje = (respuesta as { message?: unknown } | null)?.message
    return typeof mensaje === 'string' && mensaje.trim() ? mensaje : null
  }

  const handleRejectFromModal = async (
    entityId: string,
    _type?: string,
    reason = '',
    resultadoRevision?: 'RECHAZADO_CON_DEUDA' | 'RECHAZADO_CON_REINTEGRO',
  ) => {
    const item = Object.values(data?.items || {}).flat().find(i => i.id === entityId)
    if (!item) {
      throw new Error('La solicitud ya no está disponible para revisión')
    }

    setProcessingId(item.id)
    try {
      const detalle = await enviarRechazo(item, reason, resultadoRevision)
      toast.success(detalle || 'Solicitud rechazada')
      closeAllDetailModals()
      await loadData()
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al rechazar'))
      throw error
    } finally {
      setProcessingId(null)
    }
  }

  const handleAprobar = (item: Aprobacion) => {
    closeAllDetailModals()
    setConfirmModal({ isOpen: true, type: 'APPROVE', item })
  }

  const handleConfirmAprobar = async () => {
    if (!confirmModal?.item) return
    const { item } = confirmModal
    setProcessingId(item.id)
    try {
      // Las reprogramaciones tienen su propio endpoint dedicado
      if (item.tipoAprobacion === TipoAprobacion.REPROGRAMACION_CUOTA) {
        await prestamosService.aprobarReprogramacion(item.id)
      } else {
        await aprobacionesService.aprobar(item.id, {
          type: item.tipoAprobacion as TipoAprobacion
        })
      }
      toast.success('Solicitud aprobada correctamente')
      setConfirmModal(null)
      await loadData()
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al aprobar'))
    } finally {
      setProcessingId(null)
    }
  }

  const handleRechazar = (item: Aprobacion) => {
    closeAllDetailModals()
    setConfirmModal({ isOpen: true, type: 'REJECT', item })
  }

  // Handlers específicos para gastos provisionales
  const handleAprobarGastoProvisional = (item: Aprobacion) => {
    closeAllDetailModals()
    setConfirmModal({ isOpen: true, type: 'APPROVE_GASTO_PROVISIONAL', item })
  }

  const handleCrearDeuda = (item: Aprobacion) => {
    closeAllDetailModals()
    setConfirmModal({ isOpen: true, type: 'CREAR_DEUDA', item })
  }

  const handleReintegrar = (item: Aprobacion) => {
    closeAllDetailModals()
    setConfirmModal({ isOpen: true, type: 'REINTEGRAR', item })
  }

  const handleAnularSolicitudLegacy = (item: Aprobacion) => {
    closeAllDetailModals()
    setConfirmModal({ isOpen: true, type: 'ANULAR_LEGACY', item })
  }

  const handleConfirmRechazar = async (reason: string) => {
    if (!confirmModal?.item) return
    const { item } = confirmModal
    setProcessingId(item.id)
    try {
      const resultadoRevision =
        confirmModal.type === 'CREAR_DEUDA'
          ? 'RECHAZADO_CON_DEUDA'
          : confirmModal.type === 'REINTEGRAR'
            ? 'RECHAZADO_CON_REINTEGRO'
            : undefined

      const detalle = await enviarRechazo(item, reason, resultadoRevision)
      toast.success(detalle || 'Solicitud rechazada')
      setConfirmModal(null)
      await loadData()
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al rechazar'))
    } finally {
      setProcessingId(null)
    }
  }

  const handleSuperadminAction = async () => {
    if (!confirmModal || (confirmModal.type !== 'CONFIRMAR' && confirmModal.type !== 'REVERTIR')) return
    setProcessingId(confirmModal.item.id)
    try {
      await aprobacionesService.confirmarAccionSuperadmin(
        confirmModal.item.id,
        confirmModal.type,
        notaSuperadmin || undefined,
      )
      toast.success(confirmModal.type === 'CONFIRMAR' ? 'Eliminación confirmada' : 'Solicitud restaurada')
      setConfirmModal(null)
      setNotaSuperadmin('')
      await loadData()
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al procesar'))
    } finally {
      setProcessingId(null)
    }
  }

  const tabs = [
    { id: 'todos', label: 'Todas', count: data?.total || 0 },
    { id: 'alertas-clientes', label: 'Alertas cliente', count: alertasCliente.length },
    ...Object.entries(data?.conteo || {}).map(([tipo, count]) => ({
      id: tipo,
      label: CATEGORIAS[tipo]?.label || tipo,
      count,
    })),
    ...(canReviewRejected && (superadminData?.total || 0) > 0
      ? [{ id: 'revision-final', label: 'Revisión Final', count: superadminData?.total || 0 }]
      : []),
  ]

  const getFilteredItems = (): Aprobacion[] => {
    if (!data) return []
    let items: Aprobacion[] = []
    
    if (activeTab === 'todos') {
      items = Object.values(data.items).flat()
    } else if (activeTab === 'revision-final') {
      items = superadminData?.items || []
    } else {
      items = data.items[activeTab] || []
    }

    // Aplicar filtro de ruta
    if (filtroRuta) {
      items = items.filter(item => {
        const datos = item.datosSolicitud || {}
        // La ruta del item llega suelta o dentro del objeto `ruta`, segun el tipo de
        // solicitud: esa cascada es lo que el `any` escondia.
        const rutaAnidada = datos.ruta
        const itemRutaId =
          texto(datos.rutaId) ||
          (rutaAnidada && typeof rutaAnidada === 'object'
            ? texto((rutaAnidada as { id?: unknown }).id)
            : undefined)
        return itemRutaId === filtroRuta
      })
    }

    // Aplicar filtro de punto de venta (rol)
    if (filtroPuntoVenta) {
      items = items.filter(item => item.rolSolicitante === 'PUNTO_DE_VENTA')
    }

    return items
  }

  const filteredItems = getFilteredItems()
  const filteredAlertasCliente = alertasCliente.filter((alerta) => {
    if (!filtroRuta) return true
    return alerta.rutaId === filtroRuta || alerta.snapshotCliente?.ruta?.id === filtroRuta
  })

  const renderItemCard = (item: Aprobacion, isReviewMode = false) => {
    const cat = CATEGORIAS[item.tipoAprobacion] || CATEGORIAS.BAJA_POR_PERDIDA
    const Icon = cat.icon
    const datos = item.datosSolicitud || {}
    const isProcessing = processingId === item.id
    // El backend ya dice si la solicitud puede volver a pendiente
    // (`restaurable` + `motivoNoRestaurable`, misma regla que el REVERTIR).
    // El cálculo local queda como respaldo para respuestas viejas sin el campo.
    const puedeRestaurarse = item.restaurable ??
      (item.tipoAprobacion !== TipoAprobacion.REPROGRAMACION_CUOTA &&
        !isGastoProvisional(item))

    const getResumen = () => {
      const resumenOperativo = resumenAprobacionOperativa(item)
      if (resumenOperativo) return resumenOperativo

      // Detectar subtipo de mora/vencida primero
      if (datos.tipo === 'ASIGNAR_MORA') {
        return {
          titulo: texto(datos.cliente) || 'Cliente',
          subtitulo: `Préstamo ${texto(datos.numeroPrestamo) || 'N/A'} · ${numero(datos.diasGracia)} días de plazo · Asignado por ${texto(datos.asignadoPor) || 'N/A'}`,
          monto: Number(numero(datos.montoInteres) || 0),
        }
      }
      if (datos.tipo === 'GESTION_VENCIDA') {
        // Mismo origen que el mapa de arriba. Los emoji se quitan: aquí el
        // texto va dentro de un subtítulo junto al préstamo y a quién lo
        // gestionó, y el icono lo pone la tarjeta por su cuenta.
        const LABEL_DECISION: Record<string, string> = Object.fromEntries(
          Object.entries(DECISIONES_CUENTA_VENCIDA).map(([clave, d]) => [
            clave,
            d.label,
          ]),
        )
        return {
          titulo: texto(datos.cliente) || 'Cliente',
          subtitulo: `${LABEL_DECISION[decisionDeProrroga(datos.decision) ?? ''] || texto(datos.decision)} · Préstamo ${texto(datos.numeroPrestamo) || 'N/A'} · por ${texto(datos.gestionadoPor) || 'N/A'}`,
          monto: Number(numero(datos.saldoPendiente) || item.montoSolicitud || 0),
        }
      }
      switch (item.tipoAprobacion) {
        case 'NUEVO_CLIENTE':
          return {
            titulo: `${datos.nombres || ''} ${datos.apellidos || ''}`.trim() || 'Cliente nuevo',
            subtitulo: `CC: ${datos.dni || 'N/A'} • Tel: ${datos.telefono || 'N/A'}`,
            monto: null,
          }
        case 'NUEVO_PRESTAMO': {
          const isArticulo = datos.tipo === 'ARTICULO' || datos.tipoPrestamo === 'ARTICULO';
          const cuotaInicial = Number(datos.cuotaInicial || 0);
          // El numero de cuotas llega con tres nombres segun el tipo de solicitud. El '?' de
          // respaldo es para PINTARLO, pero mas abajo se usa como NUMERO en la cuota
          // francesa: con `any` esa mezcla compilaba, y `Math.max(1, '?')` da NaN. Se
          // separan los dos usos.
          const numCuotasTexto =
            texto(datos.cantidadCuotas) ||
            texto(datos.cuotas) ||
            texto(datos.numCuotas) ||
            '?';
          const numCuotas =
            numero(datos.cantidadCuotas) ??
            numero(datos.cuotas) ??
            numero(datos.numCuotas) ??
            0;
          const freqLabel = datos.frecuenciaPago ? ` ${datos.frecuenciaPago}` : '';

          if (isArticulo) {
            const valorArticulo = Number(datos.valorArticulo || 0) || Number(item.montoSolicitud || 0);
            const aFinanciar = datos.monto != null && Number(datos.monto) > 0
              ? Number(datos.monto)
              : Math.max(0, valorArticulo - cuotaInicial);
            return {
              titulo: texto(datos.cliente) || 'Crédito nuevo',
              subtitulo: `Artículo: ${texto(datos.articulo) || 'N/A'} • ${numCuotasTexto} cuotas${freqLabel}`,
              monto: valorArticulo,
              labelMonto: 'Valor artículo',
              montoSecundario: aFinanciar,
              labelSecundario: 'A financiar',
            }
          }

          const capital = Number(datos.monto || 0) || Number(item.montoSolicitud || 0);
          const porcentaje = Number(datos.porcentaje || datos.tasaInteres || 0);

          logger.log('[Revisiones][NUEVO_PRESTAMO] datos:', JSON.stringify({
            tipoAmortizacion: datos.tipoAmortizacion,
            monto: datos.monto,
            montoTotal: datos.montoTotal,
            interesTotal: datos.interesTotal,
            cantidadCuotas: datos.cantidadCuotas,
            tasaInteres: datos.tasaInteres,
            porcentaje: datos.porcentaje,
            plazoMeses: datos.plazoMeses,
          }));

          const totalDevolver = (() => {
            if (datos.montoTotal && Number(datos.montoTotal) > 0) return Number(datos.montoTotal);
            if (datos.interesTotal && Number(datos.interesTotal) > 0) return capital + Number(datos.interesTotal);
            if (
              (texto(datos.tipoAmortizacion) || '').toUpperCase() === 'FRANCESA' &&
              porcentaje > 0
            ) {
              const r = porcentaje / 100;
              const n = Math.max(1, numCuotas);
              const cuotaFija = capital * r / (1 - Math.pow(1 + r, -n));
              return Math.round(cuotaFija * n);
            }
            if (porcentaje > 0) {
              const plazoMeses = Number(datos.plazoMeses || datos.plazo || 1);
              return capital + (capital * porcentaje * Math.max(1, plazoMeses)) / 100;
            }
            return capital;
          })();

          return {
            titulo: texto(datos.cliente) || 'Crédito nuevo',
            subtitulo: `${String(datos.tipoAmortizacion || '').toUpperCase() === 'FRANCESA' ? 'Amortizable' : 'Efectivo'} • ${numCuotas} cuotas${freqLabel}`,
            monto: capital,
            labelMonto: 'Capital',
            montoSecundario: totalDevolver > capital ? totalDevolver : null,
            labelSecundario: 'Total a devolver',
          }
        }
        case 'REPROGRAMACION_CUOTA': {
          const frecLabel: Record<string,string> = { SEMANAL:'Semanal', QUINCENAL:'Quincenal', MENSUAL:'Mensual', DIARIO:'Diario' }
          const fechaOrig = formatFechaCortaBogota(resolveFechaOriginalReprogramacion(datos, item.creadoEn))
          const fechaNueva = formatFechaCortaBogota(texto(datos.nuevaFechaVencimiento) || texto(datos.nuevaFecha))
          return {
            titulo: texto(datos.clienteNombre) || 'Cliente',
            subtitulo: `${frecLabel[texto(datos.frecuenciaPago) ?? ''] || texto(datos.frecuenciaPago)} · ${fechaOrig} → ${fechaNueva} · Motivo: ${texto(datos.motivo) || 'N/A'}`,
            monto: Number(numero(datos.montoCuota) || 0) || null,
          }
        }
        default:
          return {
            titulo: humanizeEnumLabel(item.tipoAprobacion) || item.tipoAprobacion,
            subtitulo: `Solicitado por ${item.solicitante || 'usuario no informado'}`,
            monto: montoSolicitudConocido(item) ?? null,
          }
      }
    }

    const resumen = getResumen()

    return (
      <div key={item.id} className={`bg-white rounded-2xl border ${isReviewMode ? 'border-rose-200' : 'border-slate-200'} shadow-sm hover:shadow-md transition-all duration-300 overflow-hidden`}>
        <div className="p-5">
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-xl ${cat.bgColor} ${cat.color} border ${cat.borderColor}`}>
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 leading-tight">{resumen.titulo}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{resumen.subtitulo}</p>
                {(item.tipoAprobacion === 'NUEVO_PRESTAMO' ||
                  item.tipoAprobacion === 'PAGO_TRANSFERENCIA') && (
                  <TipoCreditoIndicador
                    tipo={texto(datos.tipoPrestamo) || texto(datos.tipo)}
                    className="mt-1.5"
                  />
                )}
              </div>
            </div>
            {resumen.monto !== null && (
              <div className="text-right flex flex-col items-end justify-center">
                {resumen.labelMonto && <span className="text-[9px] font-bold text-slate-400 tracking-wider uppercase mb-0.5">{resumen.labelMonto}</span>}
                <Cifra valor={Number(resumen.monto)} tamano="grande" className="font-black text-slate-900" classNameCaja="w-40 text-right" />
                
                {resumen.montoSecundario ? (
                  <div className="mt-1.5 flex flex-col items-end">
                    <span className="text-[9px] font-bold text-slate-400 tracking-wider uppercase mb-0.5">{resumen.labelSecundario}</span>
                    <div className="text-xs font-bold text-blue-600 leading-none bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">{formatCurrency(resumen.montoSecundario)}</div>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 mb-4 text-[11px] font-bold text-slate-400">
             <span className="flex items-center gap-1"><User className="h-3 w-3" /> {item.solicitante}</span>
             <span className="w-1 h-1 bg-slate-200 rounded-full"></span>
             <span className="flex items-center gap-1"><Calendar className="h-3 w-3" /> {formatFecha(item.creadoEn)}</span>
          </div>

          <div className="flex gap-2">
            <button aria-label="Ver detalle" onClick={() => handleOpenDetail(item)} disabled={isProcessing} className="shrink-0 min-h-[44px] min-w-[44px] p-2.5 border border-slate-200 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-50 transition-colors inline-flex items-center justify-center">
              <Eye className="h-4 w-4" />
            </button>
            {!isReviewMode ? (
              isGastoProvisional(item) ? (
                <div className="flex-1 grid grid-cols-3 gap-1.5">
                  <button onClick={() => handleAprobarGastoProvisional(item)} disabled={isProcessing} className="min-h-[44px] py-2 bg-aprobar text-white rounded-lg text-[10px] font-bold hover:bg-aprobar-fuerte transition-colors flex flex-col items-center justify-center gap-0.5">
                    {isProcessing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    <span className="leading-tight">Aprobar</span>
                  </button>
                  <button onClick={() => handleCrearDeuda(item)} disabled={isProcessing} className="min-h-[44px] py-2 border border-amber-200 text-amber-600 rounded-lg text-[10px] font-bold hover:bg-amber-50 transition-colors flex flex-col items-center justify-center gap-0.5">
                    <Ban className="h-3.5 w-3.5" />
                    <span className="leading-tight">Rechazar<br />+ Deuda</span>
                  </button>
                  <button onClick={() => handleReintegrar(item)} disabled={isProcessing} className="min-h-[44px] py-2 border border-blue-200 text-blue-600 rounded-lg text-[10px] font-bold hover:bg-blue-50 transition-colors flex flex-col items-center justify-center gap-0.5">
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span className="leading-tight">Reintegro</span>
                  </button>
                </div>
              ) : isGastoProvisionalLegacy(item) ? (
                <button onClick={() => handleAnularSolicitudLegacy(item)} disabled={isProcessing} className="flex-1 py-2.5 bg-critica text-white rounded-xl text-xs font-bold hover:bg-critica-fuerte transition-colors flex items-center justify-center gap-2">
                  {isProcessing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                  Anular solicitud
                </button>
              ) : (
                <>
                  <button onClick={() => handleAprobar(item)} disabled={isProcessing} className="flex-1 py-2.5 bg-aprobar text-white rounded-xl text-xs font-bold hover:bg-aprobar-fuerte transition-colors flex items-center justify-center gap-2">
                    {isProcessing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    Aprobar
                  </button>
                  <button onClick={() => handleRechazar(item)} disabled={isProcessing} className="flex-1 py-2.5 border border-rose-200 text-rose-600 rounded-xl text-xs font-bold hover:bg-rose-50 transition-colors flex items-center justify-center gap-2">
                    <XCircle className="h-3.5 w-3.5" />
                    Rechazar
                  </button>
                </>
              )
            ) : (
              <>
                <button onClick={() => setConfirmModal({ isOpen: true, type: 'CONFIRMAR', item })} disabled={isProcessing} className="flex-1 py-2.5 bg-critica text-white rounded-xl text-xs font-bold hover:bg-critica-fuerte transition-colors">Eliminar</button>
                {puedeRestaurarse && (
                  <button onClick={() => setConfirmModal({ isOpen: true, type: 'REVERTIR', item })} disabled={isProcessing} className="flex-1 py-2.5 bg-aprobar text-white rounded-xl text-xs font-bold hover:bg-aprobar-fuerte transition-colors">Restaurar</button>
                )}
              </>
            )}
          </div>

          {isReviewMode && !puedeRestaurarse && (
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-snug text-amber-800">
              {item.motivoNoRestaurable ||
                'Esta solicitud no puede restaurarse: su rechazo ya revirtió el efecto aplicado. Para continuar, cree una nueva solicitud.'}
            </p>
          )}
        </div>
      </div>
    )
  }

  const renderAlertaClienteCard = (alerta: AlertaCliente) => {
    const snapshot = alerta.snapshotCliente || {}
    const metricas = getAlertaMetricas(alerta)
    const cliente = snapshot.cliente || alerta.cliente || {}
    const ruta = snapshot.ruta || {}
    const reportante = alerta.reportadoPor
      ? `${alerta.reportadoPor.nombres || ''} ${alerta.reportadoPor.apellidos || ''}`.trim()
      : 'Sistema'
    const isResolving = resolvingAlertaId === alerta.id
    // Semáforo de antigüedad: una alerta de "cliente no ubicado" no es un
    // trámite — cada día sin resolver es un cliente que sigue sin pagar.
    const horasAlerta = (Date.now() - new Date(alerta.creadoEn).getTime()) / 3600000
    const tonoAntiguedad =
      horasAlerta < 24
        ? 'bg-amber-100 text-amber-700'
        : horasAlerta < 72
          ? 'bg-orange-100 text-orange-700'
          : 'bg-red-600 text-white'

    return (
      <div key={alerta.id} className="overflow-hidden rounded-2xl border border-red-200 bg-white shadow-sm transition-all duration-300 hover:shadow-md">
        <div className="p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="rounded-xl border border-red-200 bg-red-50 p-2 text-red-600">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="truncate font-bold text-slate-900">
                  {getAlertaClienteNombre(alerta)}
                </h3>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  {textValue(cliente.dni, 'Sin documento')} · {textValue(ruta.nombre, 'Sin ruta')}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <span className="rounded-full bg-red-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-red-700">
                Activa
              </span>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-widest ${tonoAntiguedad}`}>
                {tiempoTranscurrido(alerta.creadoEn)}
              </span>
            </div>
          </div>

          <div className="mb-4 rounded-xl bg-red-50 px-3 py-3">
            <p className="text-xs font-black uppercase tracking-widest text-red-500">
              {humanizeEnumLabel(alerta.motivo || 'CLIENTE_NO_UBICADO')}
            </p>
            <p className="mt-1 line-clamp-2 text-sm font-bold text-red-950">
              {alerta.descripcion || 'Sin descripción registrada.'}
            </p>
          </div>

          <div className="mb-4 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Saldo activo</p>
              <p className="mt-1 truncate text-sm font-black text-slate-900">
                {formatCurrency(Number(metricas.saldoPendienteTotal || 0))}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="text-[9px] font-black uppercase tracking-widest text-amber-500">Vencidas</p>
              <p className="mt-1 text-sm font-black text-amber-800">
                {Number(metricas.cuotasVencidas || 0)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Obligaciones</p>
              <p className="mt-1 text-sm font-black text-slate-900">
                {Array.isArray(snapshot.creditos) ? snapshot.creditos.length : 0}
              </p>
            </div>
          </div>
          {Number(metricas.creditosPendientesRevision || 0) > 0 ? (
            <p className="mb-4 rounded-xl bg-slate-50 px-3 py-2 text-xs font-bold text-slate-500">
              {Number(metricas.creditosPendientesRevision || 0)} pendiente(s) de revisión no suman al saldo activo.
            </p>
          ) : null}

          <div className="mb-4 flex items-center gap-3 text-[11px] font-bold text-slate-400">
            <span className="flex items-center gap-1"><User className="h-3 w-3" /> {reportante || 'Sistema'}</span>
            <span className="h-1 w-1 rounded-full bg-slate-200"></span>
            <span className="flex items-center gap-1"><Calendar className="h-3 w-3" /> {formatFecha(alerta.creadoEn)}</span>
          </div>

          <div className="flex gap-2">
            <Tooltip texto="Ver detalle">
              <button aria-label="Ver detalle"
                onClick={() => handleOpenAlertaCliente(alerta)}
                className="rounded-xl border border-slate-200 p-2 text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-600"
              >
                <Eye className="h-4 w-4" />
              </button>
            </Tooltip>
            <button
              onClick={() => {
                setResolveAlertaCliente(alerta)
                setMotivoResolucionAlerta('')
              }}
              disabled={isResolving}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-aprobar py-2.5 text-xs font-bold text-white transition-colors hover:bg-aprobar-fuerte disabled:opacity-60"
            >
              {isResolving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Resolver alerta
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 p-6 md:p-10">
      <header className="mb-10">
        <h1 className="text-3xl font-bold text-slate-900 mb-2">Revisiones</h1>
        <p className="text-slate-500 text-sm">Controle las solicitudes pendientes de aprobación en el sistema.</p>
      </header>

      <div className="flex gap-2 mb-8 overflow-x-auto pb-2 no-scrollbar">
        {tabs.map(t => (
          <button 
            key={t.id} 
            onClick={() => setActiveTab(t.id)} 
            className={`px-5 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${
              activeTab === t.id 
                ? 'bg-primary text-white border-primary shadow-md'
                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
            }`}
          >
            {t.label} <span className="ml-1.5 opacity-50">{t.count}</span>
          </button>
        ))}
      </div>

      {/* Filtros */}
      <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] mb-6">
        <div className="flex flex-col md:flex-row gap-4 items-start md:items-center">
          <div className="flex items-center gap-2 text-slate-400">
            <Filter className="h-4 w-4" />
            <span className="text-xs font-bold uppercase tracking-wider">Filtros</span>
          </div>

          <div className="flex flex-wrap gap-3 flex-1">
            <div className="relative">
              <Selector
                value={filtroRuta}
                onChange={setFiltroRuta}
                etiqueta="Filtrar por ruta"
                placeholder="Todas las rutas"
                className="pl-10 pr-8 py-2 text-xs font-medium"
                opciones={[
                  { value: '', label: 'Todas las rutas' },
                  ...rutas.map((ruta) => ({
                    value: ruta.id,
                    label: ruta.nombre || ruta.codigo,
                  })),
                ]}
              />
              <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
            </div>

            <label className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:border-slate-300 transition-colors cursor-pointer hover:bg-slate-50">
              <input
                type="checkbox"
                checked={filtroPuntoVenta}
                onChange={(e) => setFiltroPuntoVenta(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 focus:ring-offset-0"
              />
              Solo Punto de Venta
            </label>

            {(filtroRuta || filtroPuntoVenta) && (
              <button
                onClick={() => {
                  setFiltroRuta('')
                  setFiltroPuntoVenta(false)
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
                Limpiar
              </button>
            )}
          </div>
        </div>
      </div>

      {loading ? (
        // Esqueleto con la forma de las tarjetas que van a llegar: la pantalla
        // no salta al cargar y se ve que hay contenido en camino.
        <SkeletonTarjetas cantidad={6} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {activeTab === 'alertas-clientes' ? (
            filteredAlertasCliente.length > 0 ? (
              filteredAlertasCliente.map(renderAlertaClienteCard)
            ) : (
              <div className="col-span-full rounded-3xl border-2 border-dashed border-slate-200 bg-white py-20 text-center">
                <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-slate-200" />
                <p className="font-bold text-slate-500">No hay alertas activas de clientes en esta categoría</p>
              </div>
            )
          ) : filteredItems.length > 0 ? (
            filteredItems.map(i => renderItemCard(i, activeTab === 'revision-final'))
          ) : (
             <div className="col-span-full py-20 text-center bg-white rounded-3xl border-2 border-dashed border-slate-200">
                <CheckCircle2 className="h-10 w-10 text-slate-200 mx-auto mb-3" />
                <p className="text-slate-500 font-bold">No hay solicitudes pendientes en esta categoría</p>
             </div>
          )}
        </div>
      )}

      <NotificacionDetalleModal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        notificacion={selectedItem}
        onApprove={handleApproveFromModal}
        onReject={handleRejectFromModal}
        canApprove
        isLegacy={selectedItem ? isGastoProvisionalLegacy(selectedItem) : false}
        userRol={userRol}
      />

      {selectedAlertaCliente && (
        <AlertaClienteDetalleModal
          alerta={selectedAlertaCliente}
          onClose={() => setSelectedAlertaCliente(null)}
        />
      )}

      {/* Modal dedicado para prorrogas y gestion de cuentas vencidas */}
      <ProrrogaDetalleModal
        isOpen={prorrogaModalOpen}
        onClose={() => { setProrrogaModalOpen(false); setSelectedProrroga(null) }}
        data={selectedProrroga}
        canApprove={canReviewRejected || userRol === 'COORDINADOR' || userRol === 'SUPERVISOR'}
        isProcessing={!!processingId}
        onApprove={(id) => {
          handleApproveFromModal(id)
        }}
        onReject={(id) => {
          setProrrogaModalOpen(false)
          const item = Object.values(data?.items || {}).flat().find(i => i.id === id)
          if (item) handleRechazar(item)
        }}
      />

      {/* Modal dedicado para reprogramaciones de cuota */}
      <ReprogramacionDetalleModal
        isOpen={reprogramacionModalOpen}
        onClose={() => { setReprogramacionModalOpen(false); setSelectedReprogramacion(null) }}
        data={selectedReprogramacion}
        canApprove={canReviewRejected || userRol === 'COORDINADOR' || userRol === 'SUPERVISOR'}
        isProcessing={!!processingId}
        onApprove={(id) => {
          handleApproveFromModal(id)
        }}
        onReject={(id) => {
          setReprogramacionModalOpen(false)
          const item = Object.values(data?.items || {}).flat().find(i => i.id === id)
          if (item) handleRechazar(item)
        }}
      />

      {resolveAlertaCliente && (
        <div className="fixed inset-0 capa-modal flex items-center justify-center bg-slate-900/50 p-4 md:backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="mb-5">
              <p className="text-[10px] font-black uppercase tracking-widest text-emerald-600">
                Resolver alerta operativa
              </p>
              <h3 className="mt-2 text-lg font-black text-slate-900">
                {getAlertaClienteNombre(resolveAlertaCliente)}
              </h3>
              <p className="mt-1 text-sm font-semibold text-slate-500">
                La alerta quedará cerrada, pero seguirá en el historial del cliente.
              </p>
            </div>

            <label className="mb-2 block text-xs font-black uppercase tracking-widest text-slate-500">
              Motivo de resolución <span className="text-red-500">*</span>
            </label>
            <textarea
              value={motivoResolucionAlerta}
              onChange={(event) => setMotivoResolucionAlerta(event.target.value)}
              rows={4}
              className="w-full resize-none rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-emerald-400 focus:ring-4 focus:ring-emerald-100"
              placeholder="Ej: Cliente ubicado, datos actualizados y cobrador notificado."
            />

            <div className="mt-5 flex gap-2">
              <button
                onClick={() => {
                  setResolveAlertaCliente(null)
                  setMotivoResolucionAlerta('')
                }}
                className="flex-1 rounded-xl border border-slate-200 py-3 text-sm font-bold text-slate-500 transition hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleResolverAlertaCliente}
                disabled={resolvingAlertaId === resolveAlertaCliente.id}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-aprobar py-3 text-sm font-bold text-white transition hover:bg-aprobar-fuerte disabled:opacity-60"
              >
                {resolvingAlertaId === resolveAlertaCliente.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                Resolver
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmModal && confirmModal.type === 'REJECT' && (
        <ConfirmRejectModal 
          isOpen={true}
          onClose={() => setConfirmModal(null)}
          onConfirm={handleConfirmRechazar}
          title={`Rechazar Solicitud: ${confirmModal.item.solicitante}`}
        />
      )}

      {confirmModal && confirmModal.type !== 'REJECT' && (
        <div className="fixed inset-0 capa-modal flex items-center justify-center bg-slate-900/50 md:backdrop-blur-sm p-4 animate-in fade-in duration-200 motion-reduce:animate-none">
           <div className="bg-white rounded-3xl p-8 max-w-sm w-full text-center shadow-2xl animate-in zoom-in-95 duration-200">
              <h3 className="text-lg font-bold text-slate-900 mb-2">
                {confirmModal.type === 'APPROVE' ? 'Aprobar Solicitud' :
                 confirmModal.type === 'APPROVE_GASTO_PROVISIONAL' ? 'Aprobar Gasto Operativo' :
                 confirmModal.type === 'CREAR_DEUDA' ? 'Rechazar con Deuda' :
                 confirmModal.type === 'REINTEGRAR' ? 'Rechazar con Reintegro' :
                 confirmModal.type === 'ANULAR_LEGACY' ? 'Anular Solicitud Legacy' :
                 confirmModal.type === 'CONFIRMAR' ? 'Confirmar Eliminación' : 'Restaurar Solicitud'}
              </h3>
              <p className="text-sm text-slate-500 mb-6">
                {confirmModal.type === 'APPROVE_GASTO_PROVISIONAL' ? '¿Aprobar este gasto como gasto operativo? La caja no se moverá nuevamente.' :
                 confirmModal.type === 'CREAR_DEUDA' ? '¿Rechazar este gasto y crear deuda al cobrador? La caja no se moverá y el monto quedará como deuda.' :
                 confirmModal.type === 'REINTEGRAR' ? '¿Rechazar este gasto con reintegro? La caja aumentará nuevamente por el valor del gasto.' :
                 confirmModal.type === 'ANULAR_LEGACY' ? 'Esta solicitud fue creada antes del flujo de gasto provisional y no afectó caja. Solo puede anularse sin impacto financiero.' :
                 `¿Estás seguro de realizar esta acción para ${confirmModal.item.solicitante}?`}
              </p>

              <div className="flex flex-col gap-2">
                <button
                  onClick={() => {
                    if (confirmModal.type === 'APPROVE') handleConfirmAprobar();
                    else if (confirmModal.type === 'APPROVE_GASTO_PROVISIONAL') handleConfirmAprobar();
                    else if (confirmModal.type === 'CREAR_DEUDA') handleConfirmRechazar('Gasto rechazado, deuda creada al cobrador');
                    else if (confirmModal.type === 'REINTEGRAR') handleConfirmRechazar('Gasto rechazado con reintegro');
                    else if (confirmModal.type === 'ANULAR_LEGACY') handleConfirmRechazar('Solicitud legacy anulada sin impacto financiero');
                    else handleSuperadminAction();
                  }}
                  disabled={!!processingId}
                  className={`py-3 rounded-xl font-bold text-white ${
                    confirmModal.type === 'APPROVE' || confirmModal.type === 'APPROVE_GASTO_PROVISIONAL' ? 'bg-aprobar' :
                    confirmModal.type === 'CREAR_DEUDA' ? 'bg-precaucion' :
                    confirmModal.type === 'REINTEGRAR' ? 'bg-accion' :
                    confirmModal.type === 'ANULAR_LEGACY' ? 'bg-critica' :
                    confirmModal.type === 'CONFIRMAR' ? 'bg-critica' : 'bg-accion'
                  }`}
                >
                  {processingId ? 'Procesando...' : 'Confirmar'}
                </button>
                <button onClick={() => setConfirmModal(null)} className="py-3 text-slate-400 font-bold hover:text-slate-600">
                  Cancelar
                </button>
              </div>
           </div>
        </div>
      )}
    </div>
  )
}
