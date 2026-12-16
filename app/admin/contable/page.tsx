'use client'
import { SkeletonTablero } from '@/components/ui/Skeleton'
import {
  elEstadoCuadra,
  filasDelEstadoDeResultados,
  type ResumenParaResultados,
} from '@/lib/contabilidad/estado-de-resultados'
import { formatFechaBogota, formatHoraBogota } from '@/lib/format-date'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras'
import { logger } from '@/lib/logger'
import { avisoDeCifraIncompleta } from '@/lib/contable/cifras-completas'
import { formatearImportesEnConcepto } from '@/lib/contable/importes-en-concepto'
import { deltaDeCaja } from '@/lib/contable/flujo-de-caja'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { BARRA_DE_ARRASTRE, CUERPO_HOJA_MODAL, FONDO_HOJA_MODAL, PANEL_HOJA_MODAL, PIE_HOJA_MODAL } from '@/lib/ui/hoja-modal'

/**
 * ============================================================================
 * MÓDULO DE GESTIÓN CONTABLE Y FINANCIERA
 * ============================================================================
 * 
 * @description
 * Dashboard financiero centralizado para la administración de flujos de efectivo.
 * Permite gestionar múltiples "Cajas" (Principal y de Rutas), registrar ingresos/egresos
 * manuales, y supervisar el cierre diario de operaciones (Cuadre de Caja).
 * 
 * @roles ['CONTADOR', 'ADMIN', 'SUPER_ADMINISTRADOR']
 * 
 * @features
 * - Multi-caja: Soporte para cajas independientes por ruta y caja fuerte principal.
 * - Auditoría: Registro inmutable de cierres (Cuadrada vs Descuadrada).
 * - Categorización: Movimientos tipificados para facilitar reportes P&L (Ganancias y Pérdidas).
 */

import React, { useState, Suspense, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useNotification } from '@/components/providers/NotificationProvider'
import { Rol } from '@/lib/permissions'
import { usuariosService, type Usuario } from '@/services/usuarios-service';
import { getBogotaDateKey, normalizeDateKey } from '@/lib/rutas-core'
import { mensajeDeHistorialVacio } from '@/lib/historial-vacio'
import {
  mapMovimientoLedger,
  mapMovimientoLedgerResultado,
  mapHistorialEgreso,
  type MovimientoContable,
  type OrigenMovimientoContable,
} from '@/lib/contabilidad-ledger'
import {
  componentesDeResultado,
  esAsientoMixto,
  esCuotaInicialContable,
  esEgresoOperativoContable,
  esIngresoContableGeneral,
  getEtiquetaMovimientoContable,
} from '@/lib/contabilidad-clasificacion'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { formatRoleLabel, humanizeEnumLabel, tituloDeHistorial } from '@/lib/display-labels'

import {
  DollarSign,
  TrendingUp,
  TrendingDown,

  ArrowUpRight,
  ArrowDownLeft,
  Briefcase,
  Wallet,
  XCircle,
  Eye,
  Edit2,
  Plus,
  CreditCard,
  BarChart3,
  Clock,
  History,
  X,
  ArrowRightLeft,
  Search,
 Loader2,} from 'lucide-react'

import { formatCOPInputValue, formatCurrency, parseCOPInputToNumber, cn, formatMilesCOP } from '@/lib/utils'
import MoneyAmount from '@/components/contable/MoneyAmount'
import { ExportButton } from '@/components/ui/ExportButton'
import FiltroRuta from '@/components/filtros/FiltroRuta'
import { 
  getCajas, 
  getTransacciones, 
  getResumenFinanciero, 
  createCaja as apiCreateCaja,
  updateCaja,
  createTransaccion as apiCreateTransaccion,
  getMovimientosLedger,
  getSaldoDeCajaEnRango,
  type Caja as ApiCaja,
  type Transaccion as ApiTransaccion,
  type MovimientoLedger as ApiMovimientoLedger,
  getHistorialCierres,
  obtenerSaldoDisponibleRuta,
  type SaldoDisponibleRuta,
  type CierreHistorialItem,
  type VistaEgreso
} from '@/services/contabilidad-service'
import { toast } from 'sonner'
import { rutasService, type Ruta as ApiRuta } from '@/services/rutas-service'
import { exportService } from '@/services/export-service'
import RegistrarMovimientoModal from '@/components/contable/RegistrarMovimientoModal'
import Link from 'next/link'
import DeudorasCobradorCard from '@/components/contable/DeudorasCobradorCard'
import FieldLabel from '@/components/ui/FieldLabel'
import BotonAccion from '@/components/ui/BotonAccion'
import { listaDeRespuesta } from '@/lib/lista-de-respuesta'
import { Selector } from '@/components/ui/Selector'
import { CampoFecha } from '@/components/ui/CampoFecha'
import Tooltip from '@/components/ui/Tooltip'
import CabeceraModal, { tonosModal } from '@/components/ui/CabeceraModal'
import MenuAcciones from '@/components/ui/MenuAcciones'
import Paginador from '@/components/ui/Paginador'

// --- TIPOS DE DATOS ---
// Definimos la estructura de nuestras "Cajas".
// Una caja puede ser la PRINCIPAL (Caja fuerte de la oficina) o DE RUTA (La billetera del cobrador).
/**
 * Esta pantalla declaraba su PROPIO `Caja`, mas pobre que el del servicio, y por eso
 * leia campos con `as any`. Le faltaba `rutaNombre`, que el backend SI manda en las
 * dos respuestas de caja (`accounting.service.ts:531` y `583`).
 *
 * Los dos campos que el tipo local tenia y el del servicio no, no existen en el
 * backend: `recaudoEsperado` no aparece ni una vez en `src/`, y `eficiencia` solo sale
 * en los reportes de RUTAS, nunca en una caja. El bloque que los pintaba en la tarjeta
 * ("Goal / % Efficiency") estaba guardado por `c.recaudoEsperado &&`, o sea que nunca
 * se dibujaba; se quito con ellos.
 *
 * Siguen habiendo tres tipos `Caja` mas en el frontend: el del servicio, el de
 * `types/domain.ts` y el local de `EstadoContableCard`.
 */
type Caja = ApiCaja

type CajaWithRutas = Caja & {
  rutasSupervisadas?: Array<{ id: string; nombre: string; codigo: string }>
}

// Historial de cuando se cierra la caja (El famoso "Cuadre")
// La forma de una fila del historial de cierres vive en el servicio, como
// `CierreHistorialItem`, espejo del tipo del backend. Antes habia aqui un
// `interface HistorialCierre` con nueve campos que se habia quedado corto: le faltaban
// `tipo`, `cajaId` y `clientesFaltantes`, que esta pantalla SI lee, y declaraba `estado`
// como solo CUADRADA|DESCUADRADA cuando el backend tambien manda PENDIENTE.
type HistorialCierre = CierreHistorialItem

// Cada movimiento de dinero que entra o sale

// Resumen general para los indicadores de arriba (KPIs)
interface ResumenFinanciero {
  ingresosHoy: number
  egresosHoy: number
  cuotaInicialHoy: number
  utilidadNeta: number
  margenArticulosHoy?: number
  deudaCobradorHoy?: number
  capitalEnCalle: number // Dinero prestado que aún no ha regresado
  cajaActual: number // Dinero disponible ya mismo
  porcentajeIngresosVsAyer: number | null
  porcentajeEgresosVsAyer: number | null
  porcentajeCuotaInicialVsAyer?: number | null
  esIngresoPositivo: boolean
  esEgresoPositivo: boolean
  rutasTotales: number
  rutasAbiertas: number
  rutasPendientesConsolidacion: number
  consolidacionesHoy: number
  porcentajeCierre: number
}

type RutaResumen = {
  id: string
  nombre: string
  responsable: string
}

// ─── Helper: mapea ApiTransaccion → MovimientoContable ───────────────────────
// Centraliza la lógica que antes estaba duplicada 3 veces en fetchData,
// loadMovimientosDetalle y loadMovimientosGlobalPorTipo.
const mapTransaccion = (t: ApiTransaccion): MovimientoContable => {
  const tipoRefRaw = String((t).tipoReferencia || '').toUpperCase()
  const origenBackend = (t).origen

  const origenInferido = (() => {
    // Abonos de deuda del cobrador: el origen real es el COBRADOR.
    if (tipoRefRaw.includes('ABONO_DEUDA')) return 'COBRADOR'

    // Pagos de clientes: el origen real es el CLIENTE.
    if (['PAGO', 'ABONO', 'CUOTA_INICIAL', 'RESTAURACION_CUOTA_INICIAL'].includes(tipoRefRaw)) return 'CLIENTE'

    // Si el backend manda origen explícito (y no es un fallback genérico), respetarlo.
    if (origenBackend && String(origenBackend).toUpperCase() !== 'EMPRESA') return origenBackend

    return 'EMPRESA'
  })()

  return {
    id: t.id,
    numero: t.numero,
    fecha: t.fecha,
    concepto: t.descripcion,
    tipo: t.tipo,
    monto: t.monto,
    categoria: t.categoria || 'GENERAL',
    responsable: t.responsable,
    origen: origenInferido as Exclude<OrigenMovimientoContable, 'TODOS'>,
    estado: (t.estado) || 'APROBADO',
    rutaId: t.rutaId,
    cajaId: t.cajaId,
    cajaOrigenId: t.cajaOrigenId,
    tipoReferencia: t.tipoReferencia,
    referenciaId: t.referenciaId,
    caja: t.caja,
    accountCode: t.accountCode,
    accountName: t.accountName,
    direction: t.direction,
    impactoCaja: t.impactoCaja,
    // `/accounting/transacciones` NO manda estos dos: se comprobo en
    // `AccountingService.mapTransaccionRow`, que devuelve id, numero, fecha, tipo,
    // monto, descripcion, caja, cajaId, cajaOrigenId, tipoReferencia, referenciaId,
    // responsable, estado, origen, categoria, rutaId y cajaSaldo, y nada mas.
    // `origenGestion` y `fechaOperativaRuta` viven en el Pago y solo los adjunta el
    // endpoint del Ledger (`getMovimientosLedger`). Aqui se leian con un cast, asi
    // que siempre daban undefined; se deja el null explicito, que es lo que de
    // verdad hay, y se documenta de donde salen cuando existen.
    origenGestion: null,
    fechaOperativaRuta: null,
  }
}

const esMovimientoPagoRegularizado = (m: Pick<MovimientoContable, 'origenGestion' | 'tipoReferencia'> | ApiMovimientoLedger) => {
  // El parametro acepta dos formas y NO comparten todos los campos: el
  // `Pick<MovimientoContable, ...>` no trae `tipo`. Se comprueba con `in` en vez de
  // apagar el chequeo con un cast.
  const origenGestion = String(m.origenGestion || '').toUpperCase()
  const tipo = String(('tipo' in m ? m.tipo : '') || '').toUpperCase()
  const tipoReferencia = String(
    ('tipoReferencia' in m ? m.tipoReferencia : '') || '',
  ).toUpperCase()
  return origenGestion === 'CIERRE_PENDIENTE' && (tipo === 'PAGO' || tipoReferencia === 'PAGO')
}

const formatFechaOperativaRuta = (fecha?: string | null) => {
  const key = String(fecha || '').slice(0, 10)
  if (!key) return 'sin fecha'
  return formatFechaBogota(`${key}T00:00:00-05:00`, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

const esPagoClienteEnPanelContable = (m: Pick<MovimientoContable, 'tipoReferencia'> | ApiMovimientoLedger) => {
  // Igual que arriba: las dos formas no comparten `tipo`.
  const tipo = String(('tipo' in m ? m.tipo : '') || '').toUpperCase()
  const tipoReferencia = String(
    ('tipoReferencia' in m ? m.tipoReferencia : '') || '',
  ).toUpperCase()
  return tipo === 'PAGO' || tipoReferencia === 'PAGO'
}

const ocultarPagosClientePanelContable = <T extends Pick<MovimientoContable, 'tipoReferencia'> | ApiMovimientoLedger>(movimientos: T[]) => {
  return movimientos.filter((m) => !esPagoClienteEnPanelContable(m))
}

const esRecepcionConsolidacion = (m: Pick<MovimientoContable, 'tipo' | 'tipoReferencia' | 'direction' | 'impactoCaja'>) => {
  const ref = String(m.tipoReferencia || '').toUpperCase()
  return (
    (String(m.tipo || '').toUpperCase() === 'TRANSFERENCIA' || ref === 'CONSOLIDACION') &&
    (m.direction === 'IN' || Number(m.impactoCaja || 0) > 0)
  )
}

const normalizarConceptoContable = (concepto: string, movimiento?: MovimientoContable | null) => {
  const limpio = formatearImportesEnConcepto(String(concepto || ''))
    .replace(/^Entrada desde .*?: |^Salida hacia .*?: |^Consolidación .*?: /i, '')
    .replace(/^Transferencia enviada a .*?: |^Transferencia recibida de .*?: /i, '')
    .replace(/^Reversa de asiento\s+DESEMBOLSO\b/i, 'Reversa de desembolso')
    .replace(/\(Entrada\)|\(Salida\)/gi, '')
    .trim()

  if (movimiento && esRecepcionConsolidacion(movimiento)) {
    return limpio.replace(/^Consolidación\b/i, 'Recepción')
  }

  return limpio
}

const ETIQUETAS_ESTADO_MOVIMIENTO: Record<MovimientoContable['estado'], string> = {
  APROBADO: 'Aprobado',
  PENDIENTE: 'Pendiente',
  RECHAZADO: 'Rechazado',
}

const CLASES_ESTADO_MOVIMIENTO: Record<MovimientoContable['estado'], string> = {
  APROBADO: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PENDIENTE: 'bg-amber-50 text-amber-700 border-amber-200',
  RECHAZADO: 'bg-rose-50 text-rose-700 border-rose-200',
}

type DetalleTipoModal = 'INGRESOS' | 'EGRESOS' | 'CUOTAS_INICIALES' | 'UTILIDAD' | 'CIERRES' | 'CIERRES_RUTA' | 'CAJA_TODOS' | null

function etiquetaDetalleCajaModal(
  detalleCajaFocus: 'RECAUDO' | 'GASTOS' | null,
  detalleTipo: DetalleTipoModal,
  vistaEgreso: VistaEgreso,
): string {
  if (detalleCajaFocus === 'RECAUDO') return 'Entradas del rango'
  if (detalleCajaFocus === 'GASTOS') return 'Salidas del rango'
  if (detalleTipo === 'CAJA_TODOS') return 'Neto del rango'
  if (detalleTipo === 'EGRESOS' && vistaEgreso === 'SALIDAS_CAJA') return 'Salidas del rango'
  if (detalleTipo === 'EGRESOS' && vistaEgreso === 'COSTOS') return 'Costos netos del rango'
  if (detalleTipo === 'EGRESOS') return 'Gastos netos del rango'
  return 'Total registrado'
}

const ModuloContableContent = () => {
  // --- AUTENTICACIÓN Y PERMISOS ---
  // Identificamos quién está usando el módulo para mostrar/ocultar botones sensibles
  const [userRole, setUserRole] = useState<Rol | null>(null)
  
  useEffect(() => {
    const userData = localStorage.getItem('user')
    if (userData) {
      try {
        const user = JSON.parse(userData)
        setUserRole(user.rol)
      } catch (e) {
        console.error('Error al leer datos del usuario', e)
      }
    }
  }, [])

  // --- ESTADOS DE LA INTERFAZ (UI) ---
  const [showCrearCajaModal, setShowCrearCajaModal] = useState(false)
  const { showNotification } = useNotification()
  
  // Filtros para la tabla de movimientos
  const [busqueda, setBusqueda] = useState('')
  const [filtroTipo, setFiltroTipo] = useState<'TODOS' | 'INGRESO' | 'EGRESO' | 'TRANSFERENCIA' | 'DEUDA_COBRADOR'>('TODOS')
  const [filtroOrigen, setFiltroOrigen] = useState<OrigenMovimientoContable>('TODOS')
  const [filtroEstado, setFiltroEstado] = useState<'TODOS' | MovimientoContable['estado']>('TODOS')
  const [filtroRuta, setFiltroRuta] = useState<string>('TODOS')

  // Control de todos los modales (ventanas emergentes)
  const [showEditarCajaModal, setShowEditarCajaModal] = useState(false)
  const [showVerArqueoModal, setShowVerArqueoModal] = useState(false)
  const [arqueoSeleccionado, setArqueoSeleccionado] = useState<HistorialCierre | null>(null)
  const [showRegistrarMovimientoModal, setShowRegistrarMovimientoModal] = useState(false)
  const [cajaInicialMovimiento, setCajaInicialMovimiento] = useState('')
  const [showVerMovimientoModal, setShowVerMovimientoModal] = useState(false)
  const [showVerCajaModal, setShowVerCajaModal] = useState(false)
  const [cajaSeleccionada, setCajaSeleccionada] = useState<Caja | null>(null)
  const [verCajaRangoStats, setVerCajaRangoStats] = useState<{
    totalRegistrado: number
    saldoPrevio: number
    inicio: string
    fin: string
  } | null>(null)
  const [saldoRutaSeleccionada, setSaldoRutaSeleccionada] = useState<SaldoDisponibleRuta | null>(null)
  const [cajaHoyStats, setCajaHoyStats] = useState<{ ingresos: number; egresos: number } | null>(null)
  /*
   * Cuando una de las cifras del modal se calculo sumando una respuesta que
   * llego al tope, y por tanto esta CORTA.
   *
   * Estas sumas se hacen en el navegador sobre lo que devuelve una peticion con
   * `limit`. Si hay mas filas que el tope, el numero sale menor que el real y
   * con pinta de dato bueno. Medido: 219 transacciones de una caja en un dia
   * contra un tope de 500 -el 44%-, y crece con el numero de cobradores.
   */
  const [cifraIncompleta, setCifraIncompleta] = useState<string | null>(null)
  const [movimientoSeleccionado, setMovimientoSeleccionado] = useState<MovimientoContable | null>(null)

  const [showDetalleModal, setShowDetalleModal] = useState(false)
  const [detalleTipo, setDetalleTipo] = useState<'INGRESOS' | 'EGRESOS' | 'CUOTAS_INICIALES' | 'UTILIDAD' | 'CIERRES' | 'CIERRES_RUTA' | 'CAJA_TODOS' | null>(null)
  const [detalleCajaFocus, setDetalleCajaFocus] = useState<'RECAUDO' | 'GASTOS' | null>(null)
  const [estadoMovimientosCaja, setEstadoMovimientosCaja] =
    useState<{ cargando?: boolean; error?: boolean; aviso?: string | null }>({})

  const cerrarMovimientos = () => {
    setShowDetalleModal(false)
    setMovimientosDetalle([])
    setEstadoMovimientosCaja({})
    setDetalleCajaFocus(null)
  }
  const cerrarCaja = () => {
    setShowVerCajaModal(false)
    setCajaSeleccionada(null)
    setSaldoRutaSeleccionada(null)
  }
  const cerrarDetalleMovimiento = () => setShowVerMovimientoModal(false)
  const { contenedorRef: refMovimiento, propsDialogo: propsMovimiento, capa: capaMovimiento, alTocarElFondo: fondoMovimiento } =
    useModalDialog({ abierto: showVerMovimientoModal && !!movimientoSeleccionado, onClose: cerrarDetalleMovimiento })
  const { contenedorRef: refCaja, propsDialogo: propsCaja, capa: capaCaja, alTocarElFondo: fondoCaja } =
    useModalDialog({ abierto: showVerCajaModal && !!cajaSeleccionada, onClose: cerrarCaja })
  const { contenedorRef: refHistorial, propsDialogo: propsHistorial, capa: capaHistorial, alTocarElFondo: fondoHistorial } =
    useModalDialog({ abierto: showDetalleModal, onClose: cerrarMovimientos })

  const [resumenUtilidadModal, setResumenUtilidadModal] = useState<{
    totalUtilidad: number
    utilidadOperativa: number
    interes: number
    mora: number
    margen: number
    egresosOperativos: number
    /*
     * El resumen tal como llego, para que el estado de resultados se arme en
     * un solo sitio (`filasDelEstadoDeResultados`) en vez de repartirse entre
     * trece variables sueltas y una lista escrita en el JSX.
     */
    resumenCrudo: ResumenParaResultados
    utilidadFinanciera: number
    provisionTotal: number
    provisionEnMora: number
    provisionIncumplida: number
    provisionPerdida: number
    saldoEnMora: number
    saldoIncumplido: number
    saldoPerdida: number
  } | null>(null)

  const esReferenciaCobranza = (m: MovimientoContable) => {
    const ref = String(m?.tipoReferencia || '').toUpperCase()
    return ref === 'PAGO' || ref === 'ABONO' || ref === 'CUOTA_INICIAL' || ref === 'RESTAURACION_CUOTA_INICIAL'
  }

  const esTransferenciaSalida = (m: MovimientoContable) => {
    if (String(m?.tipo || '').toUpperCase() !== 'TRANSFERENCIA') return false
    const numero = String(m?.numero || '')
    return numero.toUpperCase().startsWith('TRX-OUT')
  }

  const esTransferenciaEntrada = (m: MovimientoContable) => {
    if (String(m?.tipo || '').toUpperCase() !== 'TRANSFERENCIA') return false
    const numero = String(m?.numero || '')
    return numero.toUpperCase().startsWith('TRX-IN')
  }

  const esCajaSupervisor = (caja?: Caja | null) => {
    return caja?.tipo === 'RUTA' && !caja?.rutaId;
  }

  const esIngresoContable = (m: MovimientoContable) => {
    return esIngresoContableGeneral(m)
  }

  const esEgresoOperativo = (m: MovimientoContable) => {
    return esEgresoOperativoContable(m)
  }

  // Estados para Paginación de Listas Locales (Máximo 3 por vista)
  const [currentPageMovimientos, setCurrentPageMovimientos] = useState(0)
  const [currentPageArqueos, setCurrentPageArqueos] = useState(0)

  // Usuarios del sistema para asignar responsables
  const [usuariosList, setUsuariosList] = useState<Usuario[]>([])
  // Rutas disponibles (cargadas del backend)
  const [rutasDisponibles, setRutasDisponibles] = useState<ApiRuta[]>([])

  // --- ESTADOS DE DATOS (DATA) ---
  const [cajas, setCajas] = useState<Caja[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const fetchTransaccionesAll = useCallback(
    async (params: Parameters<typeof getTransacciones>[0]) => {
      const first = await getTransacciones({ ...params, page: 1, limit: params?.limit ?? 500 })
      const data = [...(first?.data || [])]
      const totalPages = Number(first?.meta?.totalPages || 1)

      for (let page = 2; page <= totalPages; page++) {
        const resp = await getTransacciones({ ...params, page, limit: params?.limit ?? 500 })
        if (resp?.data?.length) data.push(...resp.data)
      }

      return data
    },
    [],
  )

  // Formularios controlados
  const [crearCajaForm, setCrearCajaForm] = useState({
    tipo: 'PRINCIPAL' as Caja['tipo'],
    nombre: '',
    rutaId: '',
    responsableId: '',
    saldoInicialInput: '',
  })

  const cajasOrdenadas = useMemo(() => {
    const prioridadCodigo: Record<string, number> = {
      'CAJA-PRINCIPAL': 0,
      'CAJA-BANCO': 1,
      'CAJA-OFICINA': 2,
    }

    return [...cajas].sort((a, b) => {
      const pa = a.codigo ? (prioridadCodigo[a.codigo] ?? 99) : 99
      const pb = b.codigo ? (prioridadCodigo[b.codigo] ?? 99) : 99
      if (pa !== pb) return pa - pb
      return a.nombre.localeCompare(b.nombre)
    })
  }, [cajas])

  const [editarCajaForm, setEditarCajaForm] = useState({
    nombre: '',
    responsableId: '',
    estado: 'ABIERTA' as Caja['estado'],
    saldoInput: '',
    rutaId: '',
    responsableNombre: '', // Auxiliar para mostrar nombre si falla carga
  })

  // Historial de Cierres 
  const [historialCierres, setHistorialCierres] = useState<HistorialCierre[]>([])

  // Filtros para el modal de detalles (Histórico)
  const [fechaInicioModal, setFechaInicioModal] = useState<string>('')
  const [vistaEgreso, setVistaEgreso] = useState<VistaEgreso>('GASTOS')
  const [fechaFinModal, setFechaFinModal] = useState<string>('')

  const getDefaultDetalleModalRange = (tipo: 'INGRESOS' | 'EGRESOS') => {
    const hoy = getBogotaDateKey(new Date())

    const base = movimientos
      .filter((m) => {
        if (!cajaSeleccionada && m.categoria === 'CONSOLIDACION') return false

        if (tipo === 'INGRESOS') {
          return esIngresoContable(m)
        }

        return esEgresoOperativo(m)
      })
      .filter((m) => {
        const est = String(m.estado || '').toUpperCase()
        return est !== 'ANULADO' && est !== 'RECHAZADO'
      })
      .filter((m) => {
        if (!cajaSeleccionada) return true
        return m.cajaId === cajaSeleccionada.id
      })

    let min: string | null = null
    for (const m of base) {
      const d = normalizeDateKey(m.fecha)
      if (!min || d < min) min = d
    }

    return { inicio: min ?? hoy, fin: hoy }
  }

  const loadMovimientosDetalle = async (cajaId: string, fechaInicio: string, fechaFin: string) => {
    const params = { cajaId, fechaInicio, fechaFin, limit: 500 }
    const libro = await getMovimientosLedger(params, { propagarError: true })
    if (libro.data.length > 0) {
      return {
        movimientos: libro.data.map(mapMovimientoLedger),
        aviso: avisoDeCifraIncompleta(libro),
      }
    }

    const transacciones = await getTransacciones(params, { propagarError: true })
    return {
      movimientos: listaDeRespuesta(transacciones).map(mapTransaccion),
      aviso: avisoDeCifraIncompleta(transacciones),
    }
  }

  // Carga movimientos globales filtrados por tipo para el historial sin filtro de caja
  const loadMovimientosGlobalPorTipo = async (tipo: 'INGRESO' | 'EGRESO', fechaInicio?: string, fechaFin?: string) => {
    const resp = await getMovimientosLedger({
      ...(tipo === 'INGRESO' ? { accountPrefix: '3.' } : { vistaEgreso }),
      fechaInicio,
      fechaFin,
      limit: 500,
    }, { propagarError: true })
    return {
      movimientos: resp.data.map(m => tipo === 'INGRESO' ? mapMovimientoLedgerResultado(m, tipo) : mapHistorialEgreso(m, vistaEgreso)),
      aviso: avisoDeCifraIncompleta(resp),
    }
  }

  const loadCuotasInicialesGlobal = async (fechaInicio?: string, fechaFin?: string) => {
    try {
      const [ingresosResp, egresosResp] = await Promise.all([
        getTransacciones({
          tipo: 'INGRESO',
          fechaInicio,
          fechaFin,
          limit: 500,
        }),
        getTransacciones({
          tipo: 'EGRESO',
          fechaInicio,
          fechaFin,
          limit: 500,
        }),
      ])
      // Sin la semilla `([] as any[])`: con `...` el tipo sale de los datos.
      const transacciones = [
        ...(Array.isArray(ingresosResp?.data) ? ingresosResp.data : []),
        ...(Array.isArray(egresosResp?.data) ? egresosResp.data : []),
      ]

      setMovimientosModalGlobal(
        transacciones
          .map(mapTransaccion)
          .filter((m) => {
              const tipoReferencia = String(m.tipoReferencia || '').toUpperCase()
              return ['CUOTA_INICIAL', 'RESTAURACION_CUOTA_INICIAL', 'REVERSO_CUOTA_INICIAL'].includes(tipoReferencia)
            })
          .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime()),
      )
    } catch {
      setMovimientosModalGlobal([])
    }
  }

  const loadMovimientosGlobalUtilidad = async (fechaInicio?: string, fechaFin?: string) => {
    try {
      const [transIngresos, transEgresos] = await Promise.all([
        fetchTransaccionesAll({
          tipo: 'TRANSFERENCIA',
          fechaInicio,
          fechaFin,
          limit: 500,
        }),
        fetchTransaccionesAll({
          tipo: 'EGRESO',
          fechaInicio,
          fechaFin,
          limit: 500,
        }),
      ])

      const merged = [...(transIngresos || []), ...(transEgresos || [])]
      setMovimientosModalGlobal(merged.map(mapTransaccion))
    } catch {
      setMovimientosModalGlobal([])
    }
  }

  const handleExportExcel = async () => {
    try {
      await exportService.exportAccounting('excel')
      toast.success('Reporte contable Excel descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar reporte contable'))
    }
  }

  const handleExportPDF = async () => {
    try {
      await exportService.exportAccounting('pdf')
      toast.success('Reporte contable PDF descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar reporte contable'))
    }
  }

  // Resumen financiero global.
  // `resumenCargado` es false hasta la primera carga exitosa.
  // Si una recarga posterior falla, se conserva el último valor confirmado en
  // `resumenData` y se activa `errorResumen` para que la UI lo señale.
  const RESUMEN_VACIO: ResumenFinanciero = {
    ingresosHoy: 0, egresosHoy: 0, cuotaInicialHoy: 0, utilidadNeta: 0,
    margenArticulosHoy: 0, capitalEnCalle: 0, cajaActual: 0,
    porcentajeIngresosVsAyer: null, porcentajeEgresosVsAyer: null,
    porcentajeCuotaInicialVsAyer: null,
    esIngresoPositivo: true, esEgresoPositivo: true,
    rutasTotales: 0, rutasAbiertas: 0, rutasPendientesConsolidacion: 0,
    consolidacionesHoy: 0, porcentajeCierre: 0,
  }
  const [resumenData, setResumenData] = useState<ResumenFinanciero>(RESUMEN_VACIO)
  const [resumenCargado, setResumenCargado] = useState(false)
  const [errorResumen, setErrorResumen] = useState<string | null>(null)

  /**
   * Cuando el resumen aún no se cargó correctamente, los KPIs no deben mostrar
   * cero: cero se lee como "no hay dinero" y puede ser correcto o puede ser un
   * fallo de comunicación. `kpiValue` devuelve null cuando el dato es desconocido
   * para que MoneyAmount reciba null en lugar de 0.
   */
  const kpiValue = (valor: number): number | null =>
    resumenCargado ? valor : null

  const [movimientos, setMovimientos] = useState<MovimientoContable[]>([])
  const [movimientosDetalle, setMovimientosDetalle] = useState<MovimientoContable[]>([])
  // Movimientos globales filtrados por tipo (para el historial de ingresos/egresos sin caja seleccionada)
  const [movimientosModalGlobal, setMovimientosModalGlobal] = useState<MovimientoContable[]>([])
  const [estadoHistorial, setEstadoHistorial] = useState<{ cargando?: boolean; error?: boolean; aviso?: string | null }>({})

  // --- CARGA DE DATOS (REUSABLE) ---
  const fetchData = async () => {
    setIsLoading(true);
    try {
      // 1. Usuarios se cargan en un useEffect separado (solo para ADMIN/SUPER_ADMINISTRADOR)

      // 2. Traemos las cajas configuradas
      const cajasData = await getCajas();

      // 2b. Traemos las rutas (solo roles con permiso: ADMIN, SUPER_ADMIN, COORDINADOR, SUPERVISOR)
      const rolActual = (() => {
        try { return JSON.parse(localStorage.getItem('user') || '{}').rol } catch { return null }
      })()
      if (rolActual !== 'CONTADOR') {
        try {
          const rutasData = await rutasService.obtenerRutas({ limit: 100, activa: true });
          setRutasDisponibles(rutasData);
        } catch {
          logger.warn('No se pudo cargar rutas (permiso insuficiente)');
        }
      }

      if (cajasData && Array.isArray(cajasData)) {
        setCajas(cajasData.map(c => ({
          id: c.id,
          codigo: c.codigo,
          nombre: c.nombre,
          tipo: c.tipo,
          rutaId: c.rutaId,
          responsable: c.responsable, // Nombre completo que viene del backend
          responsableId: c.responsableId, // ID real
          saldo: c.saldo,
          estado: c.estado,
          ultimaActualizacion: c.ultimaActualizacion,
          rutasSupervisadas: c.rutasSupervisadas
        })));
      }

      // 3. Traemos los números del día (KPIs HOY)
      const fechaHoy = getBogotaDateKey(new Date());
      const resumen = await getResumenFinanciero(fechaHoy, fechaHoy);
      const ingresosPanelResp = await getMovimientosLedger({
        accountPrefix: '3.',
        fechaInicio: fechaHoy,
        fechaFin: fechaHoy,
        limit: 1000,
      }).catch(() => null)
      const ingresosPanelContable = Array.isArray(ingresosPanelResp?.data)
        ? ingresosPanelResp.data
            .map((m) => mapMovimientoLedgerResultado(m, 'INGRESO'))
            .filter(esIngresoContableGeneral)
            .reduce((sum, m) => sum + Number(m.monto || 0), 0)
        : Number(resumen?.ingresosHoy || 0)
      if (resumen) {
        const nuevoResumen: ResumenFinanciero = {
          ingresosHoy: ingresosPanelContable,
          egresosHoy: resumen.egresosHoy,
          cuotaInicialHoy: Number(resumen.cuotaInicialHoy || 0),
          utilidadNeta: Number(resumen.utilidadReal ?? resumen.gananciaNeta ?? 0),
          margenArticulosHoy: Number(resumen.margenArticulosHoy ?? 0),
          deudaCobradorHoy: Number(resumen.deudaCobradorHoy ?? 0),
          capitalEnCalle: resumen.capitalEnCalle,
          cajaActual: resumen.saldoCajas,
          porcentajeIngresosVsAyer: resumen.porcentajeIngresosVsAyer ?? null,
          porcentajeEgresosVsAyer: resumen.porcentajeEgresosVsAyer ?? null,
          porcentajeCuotaInicialVsAyer: resumen.porcentajeCuotaInicialVsAyer ?? null,
          esIngresoPositivo: resumen.esIngresoPositivo ?? true,
          esEgresoPositivo: resumen.esEgresoPositivo ?? true,
          rutasTotales: resumen.rutasTotales || 0,
          rutasAbiertas: resumen.rutasAbiertas || 0,
          rutasPendientesConsolidacion: resumen.rutasPendientesConsolidacion || 0,
          consolidacionesHoy: resumen.consolidacionesHoy || 0,
          porcentajeCierre: resumen.porcentajeCierre || 0
        }
        setResumenData(nuevoResumen)
        setResumenCargado(true)
        setErrorResumen(null)
      }

      // 4. Traemos la lista de movimientos recientes
      const transaccionesResp = await getMovimientosLedger({ limit: 50 });
      if (transaccionesResp && transaccionesResp.data) {
        setMovimientos(ocultarPagosClientePanelContable(listaDeRespuesta(transaccionesResp).map(mapMovimientoLedger)));
      }

      // 5. Historial de Cierres (Real)
      const cierresResp = await getHistorialCierres();
      if (Array.isArray(cierresResp)) {
        // Se esparce la fila y solo se pisan los respaldos. Antes se reconstruia campo por
        // campo, y eso DESCARTABA el resto de lo que manda el endpoint (`descripcion`,
        // `cajaOrigen`, `cajaDestino`, `saldoEsperado`...), que el modal de detalle si usa.
        setHistorialCierres(
          cierresResp.map((c) => ({
            ...c,
            caja: c.caja || 'Desconocida',
            responsable: c.responsable || 'Sistema',
            estado:
              c.estado || (Number(c.diferencia) === 0 ? 'CUADRADA' : 'DESCUADRADA'),
            tipo: c.tipo || 'CONSOLIDACION',
            deudaFisica: Number(c.deudaFisica || 0),
          })),
        );
      }
    } catch (error) {
      console.error('Error cargando datos contables:', error);
      toast.error(mensajeDeError(error, 'Hubo un problema cargando la información financiera.'));
      // Si ya había una carga exitosa previa, conservar esos datos y marcar el error.
      // Si nunca cargó (resumenCargado = false), el resumenData queda en RESUMEN_VACIO
      // y errorResumen indica que los indicadores no están disponibles aún.
      setErrorResumen(mensajeDeError(error, 'No se pudo actualizar la información financiera.'))
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Tiempo real: refrescar módulo contable cuando cambien pagos, créditos, cajas o rutas.
  // Con debounce de 600 ms para absorber ráfagas de eventos (pagos_actualizados +
  // dashboards_actualizados llegan juntos tras un pago → sin debounce fetchData corría 2 veces).
  const fetchDataDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fetchDataDebounced = useCallback(() => {
    if (fetchDataDebounceRef.current) clearTimeout(fetchDataDebounceRef.current)
    fetchDataDebounceRef.current = setTimeout(() => { void fetchData() }, 600)
  }, [fetchData])
  useRealtimeData(
    ['pagos_actualizados', 'prestamos_actualizados', 'dashboards_actualizados', 'rutas_actualizadas'],
    fetchDataDebounced,
  )

  // Cargar movimientos globales por tipo cuando se abre el modal de historial
  useEffect(() => {
    if (showDetalleModal && !cajaSeleccionada) {
      if (detalleTipo === 'INGRESOS' || detalleTipo === 'EGRESOS') {
        let vigente = true
        setEstadoHistorial({ cargando: true })
        setMovimientosModalGlobal([])
        void loadMovimientosGlobalPorTipo(
          detalleTipo === 'INGRESOS' ? 'INGRESO' : 'EGRESO',
          fechaInicioModal || undefined,
          fechaFinModal || undefined,
        ).then(({ movimientos, aviso }) => {
          if (!vigente) return
          setMovimientosModalGlobal(movimientos)
          setEstadoHistorial({ aviso })
        }).catch(() => {
          if (vigente) setEstadoHistorial({ error: true })
        })
        return () => { vigente = false }
      } else if (detalleTipo === 'CUOTAS_INICIALES') {
        loadCuotasInicialesGlobal(fechaInicioModal || undefined, fechaFinModal || undefined)
      } else if (detalleTipo === 'UTILIDAD') {
        loadMovimientosGlobalUtilidad(fechaInicioModal || undefined, fechaFinModal || undefined)
      }
    } else if (!showDetalleModal) {
      setMovimientosModalGlobal([])
      setResumenUtilidadModal(null)
      setDetalleCajaFocus(null)
    }
  }, [detalleTipo, showDetalleModal, fechaInicioModal, fechaFinModal, cajaSeleccionada, vistaEgreso])

  const historialDeResultados = !cajaSeleccionada && (detalleTipo === 'INGRESOS' || detalleTipo === 'EGRESOS')

  const movimientosDeCaja = detalleTipo === 'CAJA_TODOS' && !!cajaSeleccionada
  const estadoDetalle = movimientosDeCaja ? estadoMovimientosCaja : historialDeResultados ? estadoHistorial : null
  const cajaMovimientosId = movimientosDeCaja ? cajaSeleccionada?.id : undefined

  useEffect(() => {
    if (!showDetalleModal || !cajaMovimientosId) return
    let vigente = true
    setEstadoMovimientosCaja({ cargando: true })
    setMovimientosDetalle([])
    void loadMovimientosDetalle(cajaMovimientosId, fechaInicioModal, fechaFinModal)
      .then(({ movimientos, aviso }) => {
        if (!vigente) return
        setMovimientosDetalle(movimientos)
        setEstadoMovimientosCaja({ aviso })
      }).catch(() => {
        if (vigente) setEstadoMovimientosCaja({ error: true })
      })
    return () => { vigente = false }
  }, [showDetalleModal, cajaMovimientosId, fechaInicioModal, fechaFinModal])

  useEffect(() => {
    if (!showDetalleModal) return
    if (cajaSeleccionada) return
    if (detalleTipo !== 'UTILIDAD') {
      setResumenUtilidadModal(null)
      return
    }
    if (!fechaInicioModal || !fechaFinModal) return

    let cancelled = false

    ;(async () => {
      try {
        const resumen = await getResumenFinanciero(fechaInicioModal, fechaFinModal)
        if (cancelled) return
        // `getResumenFinanciero` devuelve `| null` (lo omite por permisos, entre
        // otros casos) y abajo se leen trece campos. El cast que habia aqui tapaba
        // eso: si no llega el resumen, no hay panel que armar.
        if (!resumen) return

        const totalUtilidad     = Number(resumen.utilidadReal ?? resumen.gananciaNeta ?? 0)
        const utilidadOperativa  = Number(resumen.utilidadOperativa ?? 0)
        const margen             = Number(resumen.margenArticulosHoy ?? 0)
        const egresosOperativos  = Number(resumen.egresosHoy ?? 0)
        const interes            = Number(resumen.interesHoy ?? 0)
        const mora               = Number(resumen.moraHoy ?? 0)
        const utilidadFinanciera = interes + mora
        const provisionTotal     = Number(resumen.provisionCarteraTotal ?? 0)
        const provisionEnMora    = Number(resumen.provisionCarteraEnMora ?? 0)
        const provisionIncumplida= Number(resumen.provisionCarteraIncumplida ?? 0)
        const provisionPerdida   = Number(resumen.provisionCarteraPerdida ?? 0)
        const saldoEnMora        = Number(resumen.saldoCarteraEnMora ?? 0)
        const saldoIncumplido    = Number(resumen.saldoCarteraIncumplida ?? 0)
        const saldoPerdida       = Number(resumen.saldoCarteraPerdida ?? 0)

        setResumenUtilidadModal({
          totalUtilidad,
          utilidadOperativa,
          interes,
          mora,
          margen,
          egresosOperativos,
          resumenCrudo: resumen,
          utilidadFinanciera,
          provisionTotal,
          provisionEnMora,
          provisionIncumplida,
          provisionPerdida,
          saldoEnMora,
          saldoIncumplido,
          saldoPerdida,
        })
      } catch {
        if (cancelled) return
        setResumenUtilidadModal(null)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [showDetalleModal, detalleTipo, cajaSeleccionada, fechaInicioModal, fechaFinModal])

  // Cargar usuarios solo cuando el rol está disponible y es admin
  useEffect(() => {
    if (userRole && ['ADMIN', 'SUPER_ADMINISTRADOR'].includes(userRole)) {
      usuariosService.obtenerTodos()
        .then(data => setUsuariosList(data))
        .catch(() => {})
    }
  }, [userRole]);

  // Filtrado de movimientos
  const movimientosFiltrados = movimientos.filter((mov) => {
    const cumpleBusqueda = coincideConBusqueda(
      [
        mov.numero,
        mov.concepto,
        mov.responsable,
        mov.categoria,
        mov.origen,
        mov.estado,
        mov.referencia,
        mov.referenciaId,
        mov.tipoReferencia,
        mov.caja,
        mov.accountCode,
        mov.accountName,
      ],
      busqueda,
    )
    
    // Movimientos recientes (global) ahora muestra solo TRANSFERENCIA entre cajas.
    // Aun así dejamos el filtro para consistencia visual.
    let cumpleTipo = filtroTipo === 'TODOS';
    if (!cumpleTipo) {
      if (filtroTipo === 'DEUDA_COBRADOR') {
        cumpleTipo = mov.tipoReferencia === 'DEUDA_COBRADOR' || mov.tipoReferencia === 'ABONO_DEUDA';
      } else if (filtroTipo === 'TRANSFERENCIA') {
        cumpleTipo = mov.tipo === 'TRANSFERENCIA' && mov.tipoReferencia !== 'DEUDA_COBRADOR';
      } else if (filtroTipo === 'INGRESO') {
        cumpleTipo = esIngresoContable(mov);
      } else if (filtroTipo === 'EGRESO') {
        cumpleTipo = esEgresoOperativo(mov);
      }
      // No hay `else`: las cuatro ramas cubren todos los valores menos 'TODOS', y con
      // 'TODOS' no se entra aqui (`cumpleTipo` ya seria true). El `else` que habia hacia
      // `mov.tipo === filtroTipo`, y tsc lo confirmo al quitar el cast: entre el tipo de
      // `mov.tipo` y 'TODOS' no hay solape, o sea que nunca podia dar true.
    }

    const cumpleOrigen = filtroOrigen === 'TODOS' || mov.origen === filtroOrigen
    const cumpleEstado = filtroEstado === 'TODOS' || mov.estado === filtroEstado
    const cajaRutaId = filtroRuta === 'TODOS'
      ? null
      : (cajas.find((c: Caja) => c?.rutaId === filtroRuta)?.id ?? null)

    const rutaObj = filtroRuta === 'TODOS' ? null : (rutasDisponibles.find((r) => r?.id === filtroRuta))
    const cajaRuta = filtroRuta === 'TODOS' ? null : (cajas.find((c: Caja) => c?.rutaId === filtroRuta))
    const rutaKeywordRaw = String(
      rutaObj?.nombre ||
      (cajaRuta)?.rutaNombre ||
      (cajaRuta)?.nombre ||
      ''
    )
    const rutaKeyword = rutaKeywordRaw
      .replace(/^caja\s+/i, '')
      .replace(/^ruta\s+/i, '')
      .replace(/^caja\s+ruta\s+/i, '')
      .trim()
      .toUpperCase()

    const cumpleRuta =
      filtroRuta === 'TODOS' ||
      mov.rutaId === filtroRuta ||
      (cajaRutaId != null && (mov.cajaId === cajaRutaId || mov.cajaOrigenId === cajaRutaId)) ||
      (rutaKeyword.length > 2 && String(mov?.concepto || '').toUpperCase().includes(rutaKeyword))

    return cumpleBusqueda && cumpleTipo && cumpleOrigen && cumpleEstado && cumpleRuta
  })

  /*
   * En el telefono la lista de movimientos se pagina: antes se pintaban
   * todos los registros en tarjetas y la seccion se volvia interminable.
   * El escritorio conserva la tabla completa.
   */
  const MOVIMIENTOS_POR_PAGINA_MOVIL = 10
  const totalPaginasMovimientos = Math.max(1, Math.ceil(movimientosFiltrados.length / MOVIMIENTOS_POR_PAGINA_MOVIL))
  const paginaMovimientos = Math.min(currentPageMovimientos + 1, totalPaginasMovimientos)
  const movimientosMoviles = movimientosFiltrados.slice(
    (paginaMovimientos - 1) * MOVIMIENTOS_POR_PAGINA_MOVIL,
    paginaMovimientos * MOVIMIENTOS_POR_PAGINA_MOVIL,
  )

  useEffect(() => {
    setCurrentPageMovimientos(0)
  }, [busqueda, filtroTipo, filtroOrigen, filtroEstado, filtroRuta])

  /*
   * Todo lo que la tabla de escritorio y las tarjetas del telefono muestran
   * de un movimiento se deriva aqui una sola vez: si cada vista repitiera el
   * calculo, la version movil se desincronizaria de la de escritorio.
   */
  const datosMovimiento = (m: MovimientoContable) => {
    const etiqueta = getEtiquetaMovimientoContable(m)
    let montoMostrar = m.monto
    if (m.tipo === 'TRANSFERENCIA' && m.impactoCaja) montoMostrar = Math.abs(m.impactoCaja)
    let conceptoLimpio = normalizarConceptoContable(m.concepto, m);

    if (m.tipo === 'DEUDA_COBRADOR') {
      if (m.tipoReferencia === 'DESCUADRE_CAJA') conceptoLimpio = 'Descuadre de Caja'
      if (m.tipoReferencia === 'GASTO_PERSONAL') conceptoLimpio = 'Gasto Personal'
      const matches = m.concepto.match(/\$?([\d.,]+)/);
      if (matches && matches[1]) {
        montoMostrar = parseFloat(matches[1].replace(/\./g, '').replace(',', '.'));
      }
    }

    const responsable = m.responsable || '';
    const usuarioNombre = responsable === 'Sistema' || !responsable.includes('-')
      ? responsable
      : (() => {
          const user = usuariosList.find(u => u.id === responsable);
          return user ? `${user.nombres} ${user.apellidos}` : responsable;
        })();
    const mixto = esAsientoMixto(m);

    return {
      etiqueta,
      montoMostrar,
      conceptoMostrado: conceptoLimpio || formatearImportesEnConcepto(m.concepto || ''),
      cajaName: m.caja || 'Caja Central',
      usuarioNombre: usuarioNombre || '—',
      esMixto: mixto,
      costoVentas: mixto ? componentesDeResultado(m).costoDeVentas : 0,
    }
  }

  const [creandoCaja, setCreandoCaja] = useState(false)

  const handleCrearCaja = async () => {
    // Sin bloqueo el boton no mostraba nada mientras guardaba y se podian crear
    // cajas repetidas a fuerza de clics.
    if (creandoCaja) return
    const saldo = parseCOPInputToNumber(crearCajaForm.saldoInicialInput)
    const ruta = rutasDisponibles.find((r) => r.id === crearCajaForm.rutaId)
    const respId = crearCajaForm.responsableId;

    if (!respId) {
        showNotification('error', 'Debe seleccionar un responsable válido', 'Error');
        return;
    }

    try {
      setCreandoCaja(true)
      await apiCreateCaja({
        nombre: crearCajaForm.nombre.trim() || (crearCajaForm.tipo === 'PRINCIPAL' ? 'Caja Principal' : `Caja ${ruta?.nombre ?? 'Ruta'}`),
        tipo: crearCajaForm.tipo,
        rutaId: crearCajaForm.tipo === 'RUTA' ? (crearCajaForm.rutaId || undefined) : undefined,
        responsableId: respId,
        saldoInicial: saldo
      })

      fetchData()
      setShowCrearCajaModal(false)
      showNotification('success', 'La caja ha sido creada correctamente', 'Caja Creada')
    } catch (error) {
      console.error('Error creating caja:', error)
      showNotification('error', mensajeDeError(error, 'No se pudo crear la caja'), 'Error')
    } finally {
      setCreandoCaja(false)
    }
  }

  const openEditarCaja = (caja: Caja) => {
    setCajaSeleccionada(caja)
    // Buscamos el ID del responsable basado en el nombre (fallback si no tenemos el ID directo en la interfaz)
    // Idealmente Caja debería tener responsableId. He actualizado la carga de datos para incluirlo.
    const cajaConId = caja; // Cast temporal si la interfaz Caja no tiene responsableId aún
    
    setEditarCajaForm({
      nombre: caja.nombre,
      responsableId: cajaConId.responsableId || '', 
      responsableNombre: caja.responsable,
      estado: caja.estado,
      saldoInput: caja.saldo ? formatMilesCOP(caja.saldo) : '',
      rutaId: caja.rutaId ?? '',
    })
    setShowEditarCajaModal(true)
  }

  const handleEditarCaja = async () => {
    if (!cajaSeleccionada) return
    const saldo = parseCOPInputToNumber(editarCajaForm.saldoInput)
    const respId = editarCajaForm.responsableId

    if (!respId) {
        showNotification('error', 'Debe asignar un responsable', 'Validación');
        return;
    }

    try {
      await updateCaja(cajaSeleccionada.id, {
        nombre: editarCajaForm.nombre,
        responsableId: respId,
        
      })

      fetchData()
      setShowEditarCajaModal(false)
      setCajaSeleccionada(null)
      showNotification('success', 'La información de la caja ha sido actualizada', 'Caja Actualizada')
    } catch (error) {
      console.error('Error updating caja:', error)
      showNotification('error', mensajeDeError(error, 'No se pudo actualizar la caja'), 'Error')
    }
  }

  const openRegistrarTransferencia = () => {
    const cajaInicial = userRole === 'ADMIN' || userRole === 'SUPER_ADMINISTRADOR'
      ? cajas.find(c => c.codigo === 'CAJA-PRINCIPAL') ?? cajas.find(c => c.tipo === 'PRINCIPAL')
      : cajas.find(c => c.tipo === 'RUTA')
    setCajaInicialMovimiento(cajaInicial?.id ?? '')
    setShowRegistrarMovimientoModal(true)
  }

  const handleRegistrarMovimiento = async (datos: Parameters<typeof apiCreateTransaccion>[0]) => {
    const transaccion = await apiCreateTransaccion(datos)
    if (transaccion === null) {
      showNotification('info', 'El movimiento quedó pendiente de sincronización', 'Sin conexión')
      return
    }

    void fetchData()
    showNotification('success', 'El movimiento contable ha sido registrado', 'Movimiento registrado')
  }

  const renderInPortal = (node: React.ReactNode) => {
    if (typeof document === 'undefined') return null
    return createPortal(node, document.body)
  }

  const tonoMovimiento = movimientoSeleccionado?.tipo === 'INGRESO' ? 'menta'
    : movimientoSeleccionado?.tipo === 'EGRESO' ? 'rosa'
    : movimientoSeleccionado?.tipo === 'DEUDA_COBRADOR' ? 'ambar' : 'cielo'
  const paletaMovimiento = tonosModal[tonoMovimiento]
  const tonoHistorial = detalleTipo === 'INGRESOS' || detalleCajaFocus === 'RECAUDO' ? 'menta'
    : detalleTipo === 'EGRESOS' || detalleCajaFocus === 'GASTOS' ? 'rosa'
    : detalleTipo === 'CUOTAS_INICIALES' || detalleTipo === 'CIERRES' ? 'ambar' : 'cielo'
  const paletaHistorial = tonosModal[tonoHistorial]
  /*
   * El título sale de `TEXTOS_DE_HISTORIAL`, el mismo sitio del que sale el
   * nombre que usa el aviso de «vacío». Antes había dos mapas con el mismo
   * enum y nada impedía que divergieran.
   */
  const tituloHistorial = tituloDeHistorial(detalleTipo)
  const IconoHistorial = tonoHistorial === 'menta' ? TrendingUp : tonoHistorial === 'rosa' ? TrendingDown
    : detalleTipo === 'CUOTAS_INICIALES' ? CreditCard : History

  /*
   * Cuántos movimientos trajo el servidor para este rango, ANTES de filtrar.
   * Es lo que permite que el aviso de «vacío» distinga entre «no hubo» y
   * «llegaron y la clasificación los descartó», que es el caso que dejaba el
   * modal de ingresos en blanco sin decir nada.
   */
  const movimientosRecibidos = showDetalleModal
    ? (movimientosDeCaja ? movimientosDetalle : movimientosModalGlobal).length
    : 0

  const movimientosVisibles = showDetalleModal
    ? (movimientosDeCaja ? movimientosDetalle : movimientosModalGlobal).filter((movimiento) => {
        const fecha = normalizeDateKey(movimiento.fecha)
        if (fechaInicioModal && fecha < fechaInicioModal) return false
        if (fechaFinModal && fecha > fechaFinModal) return false
        if (['ANULADO', 'RECHAZADO'].includes(String(movimiento.estado).toUpperCase())) return false

        if (movimientosDeCaja) {
          if (movimiento.cajaId !== cajaMovimientosId) return false
          const delta = deltaDeCaja(movimiento)
          if (delta === null || delta === 0) return false
          if (detalleCajaFocus === 'RECAUDO') return delta > 0
          if (detalleCajaFocus === 'GASTOS') return delta < 0
          return true
        }

        if (detalleTipo === 'EGRESOS') return movimiento.monto !== 0
        if (movimiento.categoria === 'CONSOLIDACION') return false
        if (detalleTipo === 'INGRESOS') return esIngresoContable(movimiento)
        if (detalleTipo === 'CUOTAS_INICIALES') return esCuotaInicialContable(movimiento)
        if (detalleTipo === 'UTILIDAD') {
          return esEgresoOperativo(movimiento) || (
            movimiento.tipo === 'TRANSFERENCIA' &&
            movimiento.tipoReferencia?.toUpperCase() === 'RECOLECCION' &&
            movimiento.concepto?.toUpperCase().includes('RECIBIDA')
          )
        }
        return esEgresoOperativo(movimiento)
      })
    : []

  if (isLoading) {
    /*
     * Esqueleto, no spinner a pantalla completa.
     *
     * `AnimacionCarga` tapaba la pantalla entera y, al terminar, todo
     * aparecia de golpe: no se sabia que se estaba cargando ni cuanto
     * ocupaba. El esqueleto mantiene el sitio -titulo, las cifras de arriba y
     * la tabla- asi que la pagina no da el salto al llegar los datos.
     */
    return (
      <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
        <SkeletonTablero indicadores={4} />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar { width: 6px; height: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #e2e8f0; border-radius: 9999px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #cbd5e1; }
        .custom-scrollbar { scrollbar-width: thin; scrollbar-color: #e2e8f0 transparent; }
      `}</style>
      {/* Fondo arquitectónico standard */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-gradient-to-br from-blue-50/40 via-slate-50 to-orange-50/30" />
        <div className="absolute top-0 right-0 w-[600px] h-[600px] bg-gradient-to-bl from-blue-100/30 to-transparent rounded-full blur-3xl" />
        <div className="absolute bottom-0 left-0 w-[600px] h-[600px] bg-gradient-to-tr from-orange-100/20 to-transparent rounded-full blur-3xl" />
      </div>

      <div className="relative z-10 w-full p-4 md:p-8 space-y-6 md:space-y-8">
        {/* Header Ultra Clean */}
        <header className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between mb-8">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 ring-1 ring-slate-200">
              <Wallet className="h-3.5 w-3.5" />
              <span>Gestión Financiera</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Gestión </span>
              <span className="text-orange-500">Contable</span>
            </h1>
            <p className="text-base text-slate-500 max-w-xl font-medium">
              Administración centralizada de Cajas, Saldos y Recursos.
            </p>
          </div>

          <div className="flex min-w-0 flex-wrap items-start gap-3">
            <ExportButton
              label="Exportar"
              onExportExcel={handleExportExcel}
              onExportPDF={handleExportPDF}
            />
            <Link
              href="/pagos/historial"
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-all shadow-sm"
            >
              {/*
                Dice a dónde lleva: `/pagos/historial`. «Ver cobranzas» hacía
                pensar en la operación del día —la ruta, lo que falta por
                cobrar— y lo que abre es el registro de lo ya pagado.
              */}
              Ver historial de pagos
            </Link>
            <button
              type="button"
              onClick={() => setShowCrearCajaModal(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-5 py-2.5 text-sm font-bold text-blue-800 hover:bg-blue-100"
            >
              <Plus className="h-4 w-4" />
              Crear Caja
            </button>
          </div>
        </header>

        {/* Tarjetas de Resumen — Fila financiera + Fila operativa */}
        <section className="grid grid-cols-1 min-[390px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">

          {/* Aviso cuando los indicadores no están disponibles o son desconocidos */}
          {(errorResumen || (!resumenCargado && isLoading === false)) && (
            <div className="col-span-full rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800 flex items-center gap-2">
              <span className="shrink-0">⚠</span>
              <span>
                {errorResumen
                  ? `Los indicadores financieros no pudieron actualizarse: ${errorResumen}`
                  : 'Los indicadores financieros no están disponibles en este momento.'}
                {resumenCargado && ' Se muestra el último valor confirmado.'}
              </span>
            </div>
          )}

          {/* 1 · Total Ingresos */}
          <div
            onClick={() => {
              const hoy = getBogotaDateKey(new Date())
              setCajaSeleccionada(null)
              setSaldoRutaSeleccionada(null)
              setMovimientosDetalle([])
              setFechaInicioModal(hoy)
              setFechaFinModal(hoy)
              setDetalleTipo('INGRESOS')
              setShowDetalleModal(true)
            }}
            className="cursor-pointer group relative overflow-hidden rounded-2xl bg-white/80 backdrop-blur-sm min-w-0 p-3 border border-slate-200 shadow-[0_4px_20px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] hover:-translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between gap-1 mb-2">
              <div className="text-[11px] font-bold uppercase text-slate-600">Total Ingresos</div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold text-slate-500">Hoy</span>
                <div className="hidden min-[1500px]:flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100">
                  <TrendingUp className="h-3.5 w-3.5" />
                </div>
              </div>
            </div>
            <div className="min-w-0 w-full">
              <MoneyAmount
                value={kpiValue(resumenData.ingresosHoy)}
                showBadge={false}
                showIcon={false}
                amountClassName="text-xl font-bold text-emerald-800 leading-tight"
              />
            </div>
            {resumenData.porcentajeIngresosVsAyer != null && resumenData.porcentajeIngresosVsAyer !== 0 && resumenData.ingresosHoy > 0 && (
              <div className={cn(
                "mt-2 flex items-center text-[11px] font-bold w-fit px-2 py-0.5 rounded-full",
                resumenData.esIngresoPositivo ? "text-emerald-600 bg-emerald-50" : "text-rose-600 bg-rose-50"
              )}>
                {resumenData.esIngresoPositivo ? <ArrowUpRight className="mr-1 h-3 w-3" /> : <TrendingDown className="mr-1 h-3 w-3" />}
                {resumenData.porcentajeIngresosVsAyer > 0 ? '+' : ''}{resumenData.porcentajeIngresosVsAyer}% vs Ayer
              </div>
            )}
          </div>

          {/* 2 · Total Gastos */}
          <div
            onClick={() => {
              const hoy = getBogotaDateKey(new Date())
              setCajaSeleccionada(null)
              setSaldoRutaSeleccionada(null)
              setMovimientosDetalle([])
              setFechaInicioModal(hoy)
              setFechaFinModal(hoy)
              setDetalleTipo('EGRESOS')
              setVistaEgreso('GASTOS')
              setShowDetalleModal(true)
            }}
            className="cursor-pointer group relative overflow-hidden rounded-2xl bg-white/80 backdrop-blur-sm min-w-0 p-3 border border-slate-200 shadow-[0_4px_20px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] hover:-translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between gap-1 mb-2">
              <div className="text-[11px] font-bold uppercase text-slate-600">Total Gastos</div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold text-slate-500">Hoy</span>
                <div className="hidden min-[1500px]:flex h-6 w-6 items-center justify-center rounded-full bg-rose-50 text-rose-600 border border-rose-100">
                  <TrendingDown className="h-3.5 w-3.5" />
                </div>
              </div>
            </div>
            <div className="min-w-0 w-full">
              <MoneyAmount
                value={kpiValue(resumenData.egresosHoy)}
                meaning="expense"
                showBadge={false}
                showIcon={false}
                amountClassName="text-xl font-bold text-rose-800 leading-tight"
              />
            </div>
            {resumenData.porcentajeEgresosVsAyer != null && resumenData.porcentajeEgresosVsAyer !== 0 && resumenData.egresosHoy > 0 && (
              <div className={cn(
                "mt-2 text-[11px] font-bold w-fit px-2 py-0.5 rounded-full flex items-center",
                resumenData.esEgresoPositivo ? "text-emerald-600 bg-emerald-50" : "text-rose-600 bg-rose-50",
              )}>
                {resumenData.esEgresoPositivo ? <ArrowDownLeft className="mr-1 h-3 w-3" /> : <ArrowUpRight className="mr-1 h-3 w-3" />}
                {resumenData.porcentajeEgresosVsAyer > 0 ? '+' : ''}{resumenData.porcentajeEgresosVsAyer}% vs Ayer
              </div>
            )}
          </div>

          {/* 3 · Cuotas Iniciales */}
          <div
            onClick={() => {
              const hoy = getBogotaDateKey(new Date())
              setCajaSeleccionada(null)
              setSaldoRutaSeleccionada(null)
              setMovimientosDetalle([])
              setFechaInicioModal(hoy)
              setFechaFinModal(hoy)
              setDetalleTipo('CUOTAS_INICIALES')
              setShowDetalleModal(true)
            }}
            className="cursor-pointer group relative overflow-hidden rounded-2xl bg-white/80 backdrop-blur-sm min-w-0 p-3 border border-slate-200 shadow-[0_4px_20px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] hover:-translate-y-0.5 transition-all"
          >
            <div className="flex items-center justify-between gap-1 mb-2">
              <div className="text-[11px] font-bold uppercase text-slate-600">Cuotas Iniciales</div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold text-slate-500">Hoy</span>
                <div className="hidden min-[1500px]:flex h-6 w-6 items-center justify-center rounded-full bg-amber-50 text-amber-700 border border-amber-100">
                  <CreditCard className="h-3.5 w-3.5" />
                </div>
              </div>
            </div>
            <div className="min-w-0 w-full">
              <MoneyAmount
                value={kpiValue(resumenData.cuotaInicialHoy || 0)}
                showBadge={false}
                showIcon={false}
                amountClassName="text-xl font-bold text-slate-900 leading-tight"
              />
            </div>
            <div className="mt-2 text-[11px] text-slate-600 font-medium">Capital, no ingreso</div>
          </div>

          {/* 4 · Capital Prestado */}
          <div className="group relative overflow-hidden rounded-2xl bg-white/80 backdrop-blur-sm min-w-0 p-3 border border-slate-200 shadow-[0_4px_20px_rgb(0,0,0,0.04)] transition-all">
            <div className="flex items-center justify-between gap-1 mb-2">
              <div className="text-[11px] font-bold uppercase text-slate-600">Cartera Activa</div>
              <div className="hidden min-[1500px]:flex h-6 w-6 items-center justify-center rounded-full bg-blue-50 text-blue-600 border border-blue-100">
                <CreditCard className="h-3.5 w-3.5" />
              </div>
            </div>
            <div className="min-w-0 w-full">
              <MoneyAmount
                value={kpiValue(resumenData.capitalEnCalle)}
                showBadge={false}
                showIcon={false}
                amountClassName="text-xl font-bold text-blue-900 leading-tight"
              />
            </div>
            <div className="mt-2 text-[11px] text-slate-600 font-medium">En cartera activa</div>
          </div>

          {/* 5 · Cajas Abiertas */}
          <div className="group relative overflow-hidden rounded-2xl bg-white/80 backdrop-blur-sm min-w-0 p-3 border border-slate-200 shadow-[0_4px_20px_rgb(0,0,0,0.04)] transition-all">
            <div className="flex items-center justify-between gap-1 mb-2">
              <div className="text-[11px] font-bold uppercase text-slate-600">Cajas Abiertas</div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold text-slate-500">Hoy</span>
                <div className="hidden min-[1500px]:flex h-6 w-6 items-center justify-center rounded-full bg-slate-50 text-slate-600 border border-slate-100">
                  <Briefcase className="h-3.5 w-3.5" />
                </div>
              </div>
            </div>
            <div className="text-xl font-black text-slate-900 leading-none">
              {cajas.filter((c) => c.estado === 'ABIERTA').length}
            </div>
            <div className="mt-2 text-[11px] text-slate-600 font-medium">Operativas hoy</div>
          </div>

        </section>

        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,30%)] gap-6">
          {/* Sección Movimientos Recientes (Restaurada) */}
          <section className="space-y-8">
            <div className="rounded-2xl bg-white/80 backdrop-blur-sm border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
            <div className="p-5 border-b border-slate-100 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="text-3xl font-black text-slate-900 tracking-tight">Panel Contable</h1>
                  <p className="text-slate-500 mt-1 font-medium">Control total de movimientos, cajas y cierres.</p>
                </div>
                <button
                  type="button"
                  onClick={openRegistrarTransferencia}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-accion px-5 py-2.5 text-sm font-bold text-white hover:bg-accion-fuerte"
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  Movimientos
                </button>
              </div>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-4">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Clase de movimiento
                  </div>
                  <Selector
                    value={filtroTipo}
                    onChange={(v) => setFiltroTipo(v as typeof filtroTipo)}
                    etiqueta="Clase de movimiento"
                    className="rounded-2xl px-4 py-2.5 text-xs font-bold text-slate-700 shadow-sm"
                    opciones={[
                      { value: 'TODOS', label: 'Todas las clases' },
                      { value: 'INGRESO', label: 'Ingresos contables' },
                      { value: 'EGRESO', label: 'Egresos' },
                      { value: 'TRANSFERENCIA', label: 'Transferencias / recepción entre cajas' },
                      { value: 'DEUDA_COBRADOR', label: 'Deudas de cobradores' },
                    ]}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Origen / Fuente
                  </div>
                  <Selector
                    value={filtroOrigen}
                    onChange={(v) => setFiltroOrigen(v as OrigenMovimientoContable)}
                    etiqueta="Origen o fuente"
                    className="rounded-2xl px-4 py-2.5 text-xs font-bold text-slate-700 shadow-sm"
                    opciones={[
                      { value: 'TODOS', label: 'Todas las fuentes' },
                      { value: 'EMPRESA', label: 'Empresa / Oficina' },
                      { value: 'COBRADOR', label: 'Cobrador / Ruta' },
                      { value: 'CLIENTE', label: 'Cliente' },
                      { value: 'SISTEMA', label: 'Sistema' },
                    ]}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Ruta / Caja
                  </div>
                  <FiltroRuta
                    onRutaChange={(r: string | null) => setFiltroRuta(r || 'TODOS')}
                    selectedRutaId={filtroRuta === 'TODOS' ? null : filtroRuta}
                    layout="wrap"
                    hideLabel={true}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Búsqueda rápida
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={busqueda}
                      onChange={(e) => setBusqueda(e.target.value)}
                      aria-label="Buscar movimientos"
                      placeholder="Buscar..."
                      className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-9 pr-9 text-xs font-bold text-slate-700 shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
                    />

                    {busqueda.trim() && (
                      <Tooltip texto="Limpiar búsqueda">
                        <button aria-label="Limpiar búsqueda"
                          type="button"
                          onClick={() => setBusqueda('')}
                          className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Tabla - escritorio */}
            <div className="hidden md:block overflow-x-auto w-full custom-scrollbar max-h-[520px]">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 uppercase tracking-wider font-bold">
                    <th className="px-4 py-2.5 text-left">Tipo</th>
                    <th className="px-4 py-2.5 text-left">Fecha</th>
                    <th className="px-4 py-2.5 text-left">Referencia / Concepto</th>
                    <th className="px-4 py-2.5 text-left">Caja</th>
                    <th className="px-4 py-2.5 text-left">Cuenta Contable</th>
                    <th className="px-4 py-2.5 text-left">Usuario</th>
                    <th className="px-4 py-2.5 text-right">Monto</th>
                    <th className="px-4 py-2.5 text-center">Detalle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movimientosFiltrados.map((m) => {
                    const d = datosMovimiento(m)
                    const tipoBadge = d.etiqueta.label;

                    return (
                      <tr key={m.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-2 align-middle">
                          <span className={cn(
                            "text-[10px] font-black px-2 py-1 rounded-md uppercase tracking-wider",
                            d.etiqueta.className
                          )}>
                            {tipoBadge}
                          </span>
                          {/*
                            * Un asiento puede reconocer INGRESO y COSTO a la
                            * vez -la venta de un articulo y la mercancia que
                            * salio- y una sola etiqueta solo puede contar una
                            * de las dos. Antes ganaba la de ingreso, porque la
                            * cuenta principal es la 3.4, y el costo no se veia
                            * en ninguna parte del listado aunque si estuviera
                            * en el resumen. El segundo chip dice cuanto costo.
                            */}
                          {d.esMixto && (
                            <Tooltip texto="Este asiento reconoce la venta y su costo a la vez. El costo tambien esta en el estado de resultados, en «Costo de ventas».">
                              <span className="ml-1 text-[10px] font-black px-2 py-1 rounded-md uppercase tracking-wider bg-orange-100 text-orange-700">
                                + Costo{' '}
                                {formatCurrency(d.costoVentas)}
                              </span>
                            </Tooltip>
                          )}
                        </td>
                        <td className="px-4 py-2 align-middle whitespace-nowrap">
                          <div className="flex flex-col">
                            <span className="text-xs font-bold text-slate-700">
                              {formatFechaBogota(m.fecha, { day: '2-digit', month: 'short', year: 'numeric' })}
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium">
                              {formatHoraBogota(m.fecha, { hour: '2-digit', minute: '2-digit', hour12: true })}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2 align-middle">
                          <div className="flex flex-col">
                            <Tooltip texto={d.conceptoMostrado}><span className="text-xs font-bold text-slate-900 truncate max-w-[200px]">
                              {d.conceptoMostrado}
                            </span></Tooltip>
                            {(m.referencia || m.referenciaId) && (
                              <span className="text-[10px] text-slate-400 font-medium">
                                Ref: {m.referencia || m.referenciaId}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2 align-middle">
                          <span className="text-xs font-medium text-slate-600 truncate max-w-[150px] block">
                            {d.cajaName}
                          </span>
                        </td>
                        <td className="px-4 py-2 align-middle">
                          {m.accountCode ? (
                            <div className="flex flex-col">
                              <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded w-fit">
                                {m.accountCode}
                              </span>
                              <Tooltip texto={(m.accountName) || ''}><span className="text-[10px] text-slate-500 truncate max-w-[150px]">
                                {m.accountName}
                              </span></Tooltip>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">No asignada</span>
                          )}
                        </td>
                        <td className="px-4 py-2 align-middle">
                          <Tooltip texto={d.usuarioNombre}><span className="text-xs font-medium text-slate-700 truncate max-w-[120px] block">
                            {d.usuarioNombre}
                          </span></Tooltip>
                        </td>
                        <td className="px-4 py-2 align-middle text-right">
                          <MoneyAmount
                            value={d.montoMostrar}
                            meaning={d.etiqueta.positivo ? 'signed' : 'expense'}
                            amountClassName={cn(
                              'text-sm font-black tracking-tight',
                              d.etiqueta.positivo ? 'text-emerald-700' : 'text-rose-700',
                            )}
                          />
                        </td>
                        <td className="px-4 py-2 align-middle text-center">
                          <Tooltip texto="Ver Asiento Contable">
                            <button aria-label="Ver Asiento Contable"
                              onClick={() => {
                                setMovimientoSeleccionado(m)
                                setShowVerMovimientoModal(true)
                              }}
                              className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors inline-flex"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                          </Tooltip>
                        </td>
                      </tr>
                    )
                  })}
                  {movimientosFiltrados.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-sm font-medium text-slate-500">
                        No se encontraron movimientos registrados
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Tarjetas - móvil: cada movimiento es una tarjeta, paginadas de a 10 */}
            <div className="md:hidden divide-y divide-slate-100">
              {movimientosMoviles.map((m) => {
                const d = datosMovimiento(m)
                return (
                  <article key={m.id} className="p-4 space-y-3">
                    {/* Encabezado: fecha como título + tipo/estado + monto */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {formatFechaBogota(m.fecha, { day: '2-digit', month: 'short', year: 'numeric' })}
                          {' · '}
                          {formatHoraBogota(m.fecha, { hour: '2-digit', minute: '2-digit', hour12: true })}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className={cn(
                            "text-[10px] font-black px-2 py-1 rounded-md uppercase tracking-wider",
                            d.etiqueta.className
                          )}>
                            {d.etiqueta.label}
                          </span>
                          {d.esMixto && (
                            <span className="text-[10px] font-black px-2 py-1 rounded-md uppercase tracking-wider bg-orange-100 text-orange-700">
                              + Costo {formatCurrency(d.costoVentas)}
                            </span>
                          )}
                          <span className={cn(
                            "text-[10px] font-black px-2 py-0.5 rounded-md uppercase tracking-wider border",
                            CLASES_ESTADO_MOVIMIENTO[m.estado] ?? 'bg-slate-50 text-slate-600 border-slate-200'
                          )}>
                            {ETIQUETAS_ESTADO_MOVIMIENTO[m.estado] ?? m.estado}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <MoneyAmount
                          value={d.montoMostrar}
                          meaning={d.etiqueta.positivo ? 'signed' : 'expense'}
                          amountClassName={cn(
                            'text-base font-black tracking-tight',
                            d.etiqueta.positivo ? 'text-emerald-700' : 'text-rose-700',
                          )}
                        />
                      </div>
                    </div>

                    {/* Concepto — lo primero que se lee */}
                    <p className="text-sm font-bold text-slate-900 break-words leading-snug">
                      {d.conceptoMostrado}
                    </p>
                    {(m.referencia || m.referenciaId || m.numero) && (
                      <p className="text-[11px] font-medium text-slate-400">
                        {[m.numero && `Nº ${m.numero}`, (m.referencia || m.referenciaId) && `Ref: ${m.referencia || m.referenciaId}`]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}

                    {/* Datos secundarios */}
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-100 pt-3">
                      <div className="min-w-0">
                        <dt className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Caja</dt>
                        <dd className="text-xs font-semibold text-slate-700 truncate">{d.cajaName}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Usuario</dt>
                        <dd className="text-xs font-semibold text-slate-700 truncate">{d.usuarioNombre}</dd>
                      </div>
                      <div className="min-w-0 col-span-2">
                        <dt className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Cuenta contable</dt>
                        <dd className="text-xs font-semibold text-slate-700 truncate">
                          {m.accountCode
                            ? `${m.accountCode}${m.accountName ? ` · ${m.accountName}` : ''}`
                            : 'No asignada'}
                        </dd>
                      </div>
                    </dl>

                    {/* Acción secundaria en menú de tres puntos */}
                    <div className="flex justify-end -mr-2">
                      <MenuAcciones
                        etiqueta={`Acciones del movimiento ${m.numero ?? m.id}`}
                        acciones={[
                          {
                            etiqueta: 'Ver asiento contable',
                            icono: <Eye className="h-4 w-4" />,
                            onClick: () => {
                              setMovimientoSeleccionado(m)
                              setShowVerMovimientoModal(true)
                            },
                          },
                        ]}
                      />
                    </div>
                  </article>
                )
              })}
              {movimientosFiltrados.length === 0 && (
                <p className="px-4 py-8 text-center text-sm font-medium text-slate-500">
                  No se encontraron movimientos registrados
                </p>
              )}
              {movimientosFiltrados.length > 0 && (
                <div className="px-4 py-3">
                  <Paginador
                    pagina={paginaMovimientos}
                    totalPaginas={totalPaginasMovimientos}
                    onCambiar={(p) => setCurrentPageMovimientos(p - 1)}
                    resumen={`${movimientosFiltrados.length} movimientos`}
                  />
                </div>
              )}
            </div>

          </div>
          </section>

        {/* Sección Cajas Registradas (Restaurada) */}
        <section className="w-full">
          <div className="rounded-2xl bg-white/80 backdrop-blur-sm border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-orange-500" />
                <div className="text-sm font-extrabold text-slate-900">Cajas Registradas</div>
              </div>
              <button
                type="button"
                onClick={() => setShowCrearCajaModal(true)}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-4 w-4" />
                Crear
              </button>
            </div>
            <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
              {cajasOrdenadas.map((c) => (
                <div
                  key={c.id}
                  className="w-full text-left p-5 hover:bg-slate-50 transition-colors border-b border-slate-100 last:border-0"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-slate-900 break-words">{c.nombre}</div>
                      <div className="mt-1 text-xs text-slate-600 font-medium break-words">{c.responsable}</div>
                      {c.rutaId && (
                        <Tooltip texto="Caja asociada a Ruta">
                          <div 
                            className="mt-1 text-[10px] text-blue-600 font-bold bg-blue-50 inline-block px-1.5 py-0.5 rounded border border-blue-100"
                          >
                            Ruta
                          </div>
                        </Tooltip>
                      )}
                    </div>
                    <div className="text-right shrink-0 flex flex-col items-end gap-2">
                      <div className={cn(
                        'inline-flex items-center rounded-full px-2 py-1 text-[10px] font-extrabold border',
                        c.estado === 'ABIERTA'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      )}>
                        {c.estado}
                      </div>
                      <MoneyAmount value={c.saldo} amountClassName="text-sm font-extrabold text-slate-900" />
                      <div className="flex items-center gap-2">
                        <BotonAccion
                          onClick={async () => {
                            setCajaSeleccionada(c)
                            setVerCajaRangoStats(null)
                            setCifraIncompleta(null)
                            try {
                              const inicioKey = fechaInicioModal || ''
                              const finKey = fechaFinModal || ''

                              /*
                               * Las dos cifras las SUMA EL SERVIDOR.
                               *
                               * Antes se bajaban hasta 5.000 asientos del
                               * libro con sus lineas para calcular dos
                               * numeros en el navegador, y si la caja tenia
                               * mas asientos que el tope el saldo previo
                               * salia corto sin avisar.
                               *
                               * El endpoint hace la MISMA cuenta en SQL.
                               * Verificado antes de cambiarlo: 5 cajas x 5
                               * rangos, 50 comparaciones contra el calculo
                               * de aqui, CERO discrepancias. (La primera
                               * version daba 0 en todo: faltaba el COALESCE
                               * que el navegador hace con `Number(x || 0)`,
                               * y en SQL una resta con NULL da NULL.)
                               *
                               * Si el endpoint falla se cae al camino de
                               * antes, que se conserva entero aqui debajo:
                               * lo peor que puede pasar es lo de ayer.
                               */
                              let saldoPrevio = 0
                              let totalRegistrado = 0
                              try {
                                const totales = await getSaldoDeCajaEnRango(
                                  c.id,
                                  inicioKey,
                                  finKey,
                                )
                                saldoPrevio = Number(totales?.saldoPrevio || 0)
                                totalRegistrado = Number(
                                  totales?.totalRegistrado || 0,
                                )
                                setCifraIncompleta(null)
                              } catch {
                                const respLedgerCaja = await getMovimientosLedger({ cajaId: c.id, limit: 5000 })
                                // Si quedaron asientos sin traer, el saldo previo
                                // y el total del rango salen cortos.
                                setCifraIncompleta(avisoDeCifraIncompleta(respLedgerCaja))
                                const movimientosLedgerCaja = Array.isArray(respLedgerCaja?.data)
                                  ? respLedgerCaja.data
                                  : []

                                const deltaCaja = (entry: ApiMovimientoLedger) => {
                                  return (entry.lineas || [])
                                    .filter((linea) => linea.cajaId === c.id)
                                    .reduce((acc, linea) => {
                                      return acc + Number(linea.debitAmount || 0) - Number(linea.creditAmount || 0)
                                    }, 0)
                                }

                                saldoPrevio = movimientosLedgerCaja.reduce((acc, entry) => {
                                  if (!inicioKey) return acc
                                  const fechaM = normalizeDateKey(entry.fecha)
                                  return fechaM < inicioKey ? acc + deltaCaja(entry) : acc
                                }, 0)

                                totalRegistrado = movimientosLedgerCaja.reduce((acc, entry) => {
                                  const fechaM = normalizeDateKey(entry.fecha)
                                  if (inicioKey && fechaM < inicioKey) return acc
                                  if (finKey && fechaM > finKey) return acc
                                  return acc + deltaCaja(entry)
                                }, 0)
                              }
                              setVerCajaRangoStats({
                                totalRegistrado,
                                saldoPrevio,
                                inicio: inicioKey || 'HISTÓRICO',
                                fin: finKey || 'HISTÓRICO',
                              })
                            } catch {
                              setVerCajaRangoStats(null)
                            }

                            setSaldoRutaSeleccionada(null)
                            setCajaHoyStats(null)
                            const hoy = getBogotaDateKey(new Date())
                            try {
                              if (c.tipo === 'RUTA' && c.rutaId) {
                                setSaldoRutaSeleccionada(await obtenerSaldoDisponibleRuta(c.rutaId, hoy))
                              } else {
                                const { movimientos, aviso } = await loadMovimientosDetalle(c.id, hoy, hoy)
                                setCifraIncompleta((previo) => previo || aviso)
                                setCajaHoyStats(movimientos.reduce((totales, movimiento) => {
                                  if (movimiento.cajaId !== c.id || movimiento.estado === 'RECHAZADO') return totales
                                  const delta = deltaDeCaja(movimiento) ?? 0
                                  if (delta > 0) totales.ingresos += delta
                                  if (delta < 0) totales.egresos -= delta
                                  return totales
                                }, { ingresos: 0, egresos: 0 }))
                              }
                            } catch {
                              // Un fallo de consulta no equivale a una caja sin movimientos.
                            }

                            setShowVerCajaModal(true)
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold hover:bg-slate-200 transition-colors"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Ver
                        </BotonAccion>
                        <button
                          onClick={() => openEditarCaja(c)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold hover:bg-blue-100 transition-colors"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                          Editar
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
        </div>

        {showCrearCajaModal && renderInPortal(
          <div className="fixed inset-0 capa-modal flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none" onClick={() => setShowCrearCajaModal(false)}>
            <div className="w-full max-w-xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Cajas</p>
                  <h3 className="text-lg font-bold text-slate-900">Crear Caja</h3>
                </div>
                <button aria-label="Cerrar"
                  type="button"
                  onClick={() => setShowCrearCajaModal(false)}
                  className="shrink-0 p-2 rounded-2xl hover:bg-slate-100 text-slate-500"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="p-6 space-y-5">
                <div className="grid grid-cols-1 gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setCrearCajaForm((p) => ({
                        ...p,
                        tipo: 'PRINCIPAL',
                        rutaId: '',
                      }))
                    }
                    className={cn(
                      'px-4 py-3 rounded-2xl border text-sm font-bold transition-colors w-full',
                      'bg-accion text-white border-accion'
                    )}
                  >
                    Caja Principal
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <FieldLabel htmlFor="page-nombre" required>Nombre</FieldLabel>
                    <input
                      id="page-nombre"
                      value={crearCajaForm.nombre}
                      onChange={(e) => setCrearCajaForm((p) => ({ ...p, nombre: e.target.value }))}
                      className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900"
                      placeholder={crearCajaForm.tipo === 'PRINCIPAL' ? 'Caja Principal Oficina' : 'Caja Ruta Norte'}
                    />
                  </div>

                  <div className="space-y-2">
                    <FieldLabel htmlFor="page-responsable" required>Responsable</FieldLabel>
                    <Selector
                      id="page-responsable"
                      value={crearCajaForm.responsableId}
                      onChange={(v) => setCrearCajaForm((p) => ({ ...p, responsableId: v }))}
                      etiqueta="Responsable"
                      placeholder="Seleccionar responsable..."
                      className="rounded-2xl px-4 py-3 text-sm font-medium text-slate-900"
                      opciones={usuariosList.map((u) => ({
                        value: u.id,
                        label:
                          u.nombres + ' ' + u.apellidos + ' (' + formatRoleLabel(u.rol) + ')',
                      }))}
                    />
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <FieldLabel htmlFor="page-saldo-inicial" required>Saldo inicial</FieldLabel>
                    <div className="relative">
                      <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                      <input
                        id="page-saldo-inicial"
                        type="text"
                        inputMode="numeric"
                        value={crearCajaForm.saldoInicialInput}
                        onChange={(e) =>
                          setCrearCajaForm((p) => ({
                            ...p,
                            saldoInicialInput: formatCOPInputValue(e.target.value),
                          }))
                        }
                        className="w-full pl-10 pr-4 py-3 rounded-2xl border border-slate-200 bg-white font-bold text-slate-900"
                        placeholder="0"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowCrearCajaModal(false)}
                  className="px-5 py-3 rounded-2xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleCrearCaja}
                  disabled={creandoCaja}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-accion text-white text-sm font-bold hover:bg-accion-fuerte disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {creandoCaja && <Loader2 className="h-4 w-4 animate-spin" />}
                  {creandoCaja ? 'Creando...' : 'Crear Caja'}
                </button>
              </div>
            </div>
          </div>
        )}

        {showEditarCajaModal && cajaSeleccionada && renderInPortal(
          <div className="fixed inset-0 capa-modal flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none" onClick={() => setShowEditarCajaModal(false)}>
            <div className="w-full max-w-xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Cajas</p>
                  <h3 className="text-lg font-bold text-slate-900">Editar Caja</h3>
                </div>
                <button aria-label="Cerrar"
                  type="button"
                  onClick={() => {
                    setShowEditarCajaModal(false)
                    setCajaSeleccionada(null)
                  }}
                  className="shrink-0 p-2 rounded-2xl hover:bg-slate-100 text-slate-500"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="p-6 space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <FieldLabel htmlFor="page-nombre-2" required>Nombre</FieldLabel>
                    <input
                      id="page-nombre-2"
                      value={editarCajaForm.nombre}
                      onChange={(e) => setEditarCajaForm((p) => ({ ...p, nombre: e.target.value }))}
                      className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900"
                    />
                  </div>
                  <div className="space-y-2">
                    <FieldLabel htmlFor="page-responsable-2" required>Responsable</FieldLabel>
                    <Selector
                      id="page-responsable-2"
                      value={editarCajaForm.responsableId}
                      onChange={(v) => setEditarCajaForm((p) => ({ ...p, responsableId: v }))}
                      etiqueta="Responsable"
                      placeholder="Seleccionar responsable..."
                      className="rounded-2xl px-4 py-3 text-sm font-medium text-slate-900"
                      opciones={usuariosList.map((u) => ({
                        value: u.id,
                        label:
                          u.nombres + ' ' + u.apellidos + ' (' + formatRoleLabel(u.rol) + ')',
                      }))}
                    />
                  </div>

                  {cajaSeleccionada.tipo === 'RUTA' && (
                    <div className="space-y-2 md:col-span-2">
                      <FieldLabel htmlFor="page-ruta" required>Ruta</FieldLabel>
                      <Selector
                        id="page-ruta"
                        value={editarCajaForm.rutaId}
                        onChange={(v) => setEditarCajaForm((p) => ({ ...p, rutaId: v }))}
                        etiqueta="Ruta"
                        placeholder="Seleccionar ruta..."
                        className="rounded-2xl px-4 py-3 text-sm font-medium text-slate-900"
                        opciones={(Array.isArray(rutasDisponibles) ? rutasDisponibles : []).map(
                          (r) => ({
                            value: r.id,
                            label:
                              r.nombre +
                              ' • ' +
                              (usuariosList.find((u) => u.id === r.cobradorId)?.nombres ||
                                'Sin asignar'),
                          }),
                        )}
                      />
                    </div>
                  )}

                  <div className="space-y-2">
                    <FieldLabel htmlFor="page-estado" required>Estado</FieldLabel>
                    <Selector
                      value={editarCajaForm.estado}
                      onChange={(v) =>
                        setEditarCajaForm((p) => ({
                          ...p,
                          estado: v as Caja['estado'],
                        }))
                      }
                      etiqueta="Estado de la caja"
                      className="rounded-2xl px-4 py-3 text-sm font-medium text-slate-900"
                      opciones={[
                        { value: 'ABIERTA', label: 'Abierta' },
                        { value: 'CERRADA', label: 'Cerrada' },
                      ]}
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700 flex justify-between">
                        Saldo
                        <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wide bg-slate-100 px-2 py-0.5 rounded">Solo Lectura</span>
                    </label>
                    <div className="relative opacity-60">
                      <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                      <input
                        id="page-estado"
                        type="text"
                        readOnly
                        disabled
                        value={editarCajaForm.saldoInput}
                        className="w-full pl-10 pr-4 py-3 rounded-2xl border border-slate-200 bg-slate-50 font-bold text-slate-500 cursor-not-allowed"
                        placeholder="0"
                      />
                    </div>
                    <p className="text-[10px] text-slate-400 px-1">
                        Para ajustar el saldo, debe registrar un Movimiento de Ingreso o Egreso (Ajuste de Caja).
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowEditarCajaModal(false)
                    setCajaSeleccionada(null)
                  }}
                  className="px-5 py-3 rounded-2xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <BotonAccion
                  type="button"
                  onClick={handleEditarCaja}
                  textoCargando="Guardando…"
                  className="px-6 py-3 rounded-2xl bg-accion text-white text-sm font-bold hover:bg-accion-fuerte"
                >
                  Guardar
                </BotonAccion>
              </div>
            </div>
          </div>
        )}

        {showRegistrarMovimientoModal && (
          <RegistrarMovimientoModal
            modoInicial="TRANSFERENCIA"
            cajaInicial={cajaInicialMovimiento}
            cajas={cajasOrdenadas}
            onClose={() => setShowRegistrarMovimientoModal(false)}
            onRegistrar={handleRegistrarMovimiento}
          />
        )}

        {showVerMovimientoModal && movimientoSeleccionado && renderInPortal(
          <div className={FONDO_HOJA_MODAL} style={{ zIndex: capaMovimiento }} onClick={(e) => fondoMovimiento(e, false)}>
            <div ref={refMovimiento} {...propsMovimiento} aria-labelledby="titulo-detalle-movimiento"
              className={`${PANEL_HOJA_MODAL} max-w-lg`} onClick={(e) => e.stopPropagation()}>
              <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
              <CabeceraModal idTitulo="titulo-detalle-movimiento" titulo="Detalle de Movimiento"
                icono={ArrowRightLeft} tono={tonoMovimiento} onClose={cerrarDetalleMovimiento} />

              <div className={`${CUERPO_HOJA_MODAL} space-y-5 bg-slate-50/65 p-4 sm:p-6`}>
                <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4', paletaMovimiento.superficie)}>
                  <div className="min-w-0">
                    <div className="mb-1 text-xs font-semibold text-slate-700">Monto de la operación</div>
                    <MoneyAmount value={movimientoSeleccionado.monto} amountClassName={cn('text-2xl font-bold', paletaMovimiento.texto)} />
                  </div>
                  <span className={cn('rounded-md px-2.5 py-1 text-xs font-bold', paletaMovimiento.insignia)}>
                    {movimientoSeleccionado.tipo}
                  </span>
                </div>

                {esMovimientoPagoRegularizado(movimientoSeleccionado) && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-full border border-amber-300 bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-700">
                        Pago regularizado
                      </span>
                      <span className="text-xs font-bold text-amber-800">
                        Asociado a la jornada {formatFechaOperativaRuta(movimientoSeleccionado.fechaOperativaRuta)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-y-5 gap-x-4">
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Fecha Registro</div>
                    <div className="font-semibold text-slate-900 text-sm">{new Date(movimientoSeleccionado.fecha).toLocaleString('es-CO')}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Estado</div>
                    <div className="font-semibold text-slate-900 text-sm">{movimientoSeleccionado.estado}</div>
                  </div>

                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Categoría</div>
                    <div className="font-semibold text-slate-900 text-sm bg-slate-100 px-2 py-0.5 rounded w-fit">
                      {movimientoSeleccionado.categoria}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                      {movimientoSeleccionado.tipo === 'TRANSFERENCIA' || movimientoSeleccionado.categoria === 'CONSOLIDACION'
                        ? (movimientoSeleccionado.tipo === 'INGRESO' ? 'Recibido De' : 'Enviado A')
                        : 'Origen'}
                    </div>
                    <div className="font-semibold text-slate-900 text-sm">
                      {(() => {
                        if (movimientoSeleccionado.tipo === 'TRANSFERENCIA' || movimientoSeleccionado.categoria === 'CONSOLIDACION') {
                          const desc = movimientoSeleccionado.concepto
                          const matchHacia = desc.match(/(?:hacia|a)\s+(.*?)(?::|\(|\)|$)/i)
                          const matchDesde = desc.match(/(?:desde|de)\s+(.*?)(?::|\(|\)|$)/i)
                          if (movimientoSeleccionado.tipo === 'EGRESO' || desc.includes('Salida') || desc.includes('hacia')) {
                            if (matchHacia && matchHacia[1]) return matchHacia[1].trim()
                          }
                          if (movimientoSeleccionado.tipo === 'INGRESO' || desc.includes('Entrada') || desc.includes('desde')) {
                            if (matchDesde && matchDesde[1]) return matchDesde[1].trim()
                          }
                        }
                        return movimientoSeleccionado.origen
                      })()}
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Responsable</div>
                  <div className="font-bold text-slate-900 flex items-center gap-2">
                    <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-[10px] text-slate-600">
                      {(() => {
                        const r = movimientoSeleccionado.responsable || '';
                        if (r === 'Sistema') return 'S';
                        if (!r.includes('-')) return r.charAt(0);
                        const user = usuariosList.find(u => u.id === r);
                        return user ? user.nombres.charAt(0) : r.charAt(0);
                      })()}
                    </div>
                    {(() => {
                        const r = movimientoSeleccionado.responsable || '';
                        if (r === 'Sistema') return r;
                        if (!r.includes('-')) return r;
                        const user = usuariosList.find(u => u.id === r);
                        return user ? `${user.nombres} ${user.apellidos}` : r;
                    })()}
                  </div>
                </div>

                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Concepto / Descripción</div>
                  <div className="font-medium text-slate-800 text-sm leading-relaxed">
                    {(() => {
                      let conceptoMostrar = normalizarConceptoContable(
                        movimientoSeleccionado.concepto,
                        movimientoSeleccionado,
                      )

                      if (movimientoSeleccionado.tipo === 'TRANSFERENCIA' || movimientoSeleccionado.categoria === 'CONSOLIDACION') {
                        const isIngreso =
                          movimientoSeleccionado.tipo === 'INGRESO' ||
                          movimientoSeleccionado.categoria.includes('INGRESO') ||
                          movimientoSeleccionado.concepto.includes('Entrada') ||
                          movimientoSeleccionado.concepto.includes('recibida')

                        if (isIngreso) {
                          const origen =
                            movimientoSeleccionado.concepto.match(/desde (.*?)[:\(]/i)?.[1] ||
                            movimientoSeleccionado.concepto.match(/de (.*?)($|[:\(])/i)?.[1] ||
                            'Caja Origen'
                          conceptoMostrar = `Ingreso de: ${origen}`
                        } else {
                          const destino =
                            movimientoSeleccionado.concepto.match(/hacia (.*?)[:\(]/i)?.[1] ||
                            movimientoSeleccionado.concepto.match(/a (.*?)($|[:\(])/i)?.[1] ||
                            'Caja Destino'
                          conceptoMostrar = `Egreso a: ${destino}`
                        }

                        conceptoMostrar = conceptoMostrar.replace('Caja Caja', 'Caja')
                      }

                      if (conceptoMostrar.includes('undefined') || conceptoMostrar.length < 5) {
                        conceptoMostrar = normalizarConceptoContable(
                          movimientoSeleccionado.concepto,
                          movimientoSeleccionado,
                        )
                      }

                      return conceptoMostrar.replace(/\$(\d+)/g, (match, p1) => formatCurrency(Number(p1)))
                    })()}
                  </div>
                </div>

                {movimientoSeleccionado.referencia && (
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Referencia Externa</div>
                    <div className="font-mono text-slate-700 text-sm bg-slate-50 px-2 py-1 rounded border border-slate-100 w-fit">
                      {movimientoSeleccionado.referencia}
                    </div>
                  </div>
                )}
              </div>

              <div className={`${PIE_HOJA_MODAL} flex justify-end`}>
                <button type="button" onClick={cerrarDetalleMovimiento}
                  className="min-h-11 rounded-lg border border-sky-200 bg-sky-50 px-4 text-sm font-semibold text-sky-900 hover:bg-sky-100">
                  Cerrar detalle
                </button>
              </div>
            </div>
          </div>
        )}

        {showVerCajaModal && cajaSeleccionada && renderInPortal(
          <div className={FONDO_HOJA_MODAL} style={{ zIndex: capaCaja }} onClick={(e) => fondoCaja(e, showDetalleModal)}>
            <div ref={refCaja} {...propsCaja} aria-labelledby="titulo-detalle-caja"
              inert={showDetalleModal} className={`${PANEL_HOJA_MODAL} max-w-lg`} onClick={(e) => e.stopPropagation()}>
              <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
              <CabeceraModal idTitulo="titulo-detalle-caja" titulo="Detalle de Caja" icono={Wallet} onClose={cerrarCaja} />

              <div className={`${CUERPO_HOJA_MODAL} space-y-6 bg-slate-50/65 p-4 sm:p-6`}>
                <div className="flex min-w-0 flex-col items-start gap-1 rounded-lg border border-sky-200 bg-sky-50 p-4">
                    <div className="text-xs font-semibold text-sky-900">Saldo Actual</div>
                    <MoneyAmount
                      value={cajaSeleccionada.saldo}
                      amountClassName="text-3xl font-bold text-sky-950"
                      badgeClassName="text-xs px-2 py-1"
                    />
                    {/*
                      Si alguna de las cifras de abajo se calculó sumando una
                      respuesta que llegó al tope, sale CORTA. Antes no se
                      decía: el número aparecía igual, con pinta de dato bueno.
                      Es la misma regla de siempre aquí: una cifra que no se
                      sabe entera no se presenta como si lo fuera.
                    */}
                    {cifraIncompleta ? (
                      <p
                        role="alert"
                        className="mt-3 w-full rounded-lg bg-amber-50 px-3 py-2 text-center text-xs font-semibold text-amber-800"
                      >
                        {cifraIncompleta}
                      </p>
                    ) : null}
                    {verCajaRangoStats && (
                      <div className="mt-2 flex w-full flex-col items-start gap-1 border-t border-sky-200 pt-3">
                        <p className="text-xs font-medium text-slate-500">Total registrado ({verCajaRangoStats.inicio} → {verCajaRangoStats.fin})</p>
                        <MoneyAmount value={verCajaRangoStats.totalRegistrado} meaning="signed" amountClassName="text-sm font-bold text-slate-900" />
                        <p className="text-xs font-medium text-slate-500">Saldo previo al rango</p>
                        <MoneyAmount value={verCajaRangoStats.saldoPrevio} amountClassName="text-sm font-bold text-slate-900" />
                      </div>
                    )}
                </div>

                <div className="grid grid-cols-2 gap-6">
                    <div>
                        <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Nombre Caja</label>
                        <div className="font-bold text-slate-900 text-lg">{cajaSeleccionada.nombre}</div>
                    </div>
                    <div>
                        <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Tipo / Ruta</label>
                        <div>
                            {cajaSeleccionada.tipo === 'RUTA' && !cajaSeleccionada.rutaId ? (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800">
                                    Supervisor
                                </span>
                            ) : cajaSeleccionada.tipo === 'RUTA' ? (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">
                                    Ruta
                                </span>
                            ) : (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800">
                                    Principal
                                </span>
                            )}
                        </div>
                    </div>
                    {esCajaSupervisor(cajaSeleccionada) && (
                        <div className="md:col-span-2">
                            <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Rutas Supervisadas</label>
                            {Array.isArray((cajaSeleccionada).rutasSupervisadas) &&
                            (cajaSeleccionada).rutasSupervisadas.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                    {(cajaSeleccionada).rutasSupervisadas.map((ruta) => (
                                        <span key={ruta.id} className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200">
                                            {ruta.nombre} ({ruta.codigo})
                                        </span>
                                    ))}
                                </div>
                            ) : (
                                <div className="text-xs font-medium text-slate-400">
                                    Este supervisor no tiene rutas asignadas.
                                </div>
                            )}
                        </div>
                    )}
                    <div>
                        <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Responsable</label>
                        <div className="font-medium text-slate-700 flex items-center gap-2">
                             <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center text-xs text-slate-600 font-bold">
                                {cajaSeleccionada.responsable.charAt(0)}
                             </div>
                             {cajaSeleccionada.responsable}
                        </div>
                    </div>
                    <div>
                        <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Estado</label>
                        <span className={cn(
                            "inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border",
                            cajaSeleccionada.estado === 'ABIERTA' 
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200" 
                                : "bg-slate-50 text-slate-700 border-slate-200"
                        )}>
                            {cajaSeleccionada.estado}
                        </span>
                    </div>
                </div>
              </div>

              {/* Información Operativa y de Rendimiento */}
              <div className="px-6 pb-6">
                 <h4 className="text-xs font-bold text-slate-500 uppercase mb-3 flex items-center gap-2">
                    <BarChart3 className="w-3.5 h-3.5" />
                    Rendimiento
                    <span className="ml-auto text-[9px] font-bold text-blue-500 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded-full">HOY</span>
                 </h4>
                 
                 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* Recaudado */}
                      <div 
                        onClick={async () => {
                            const hoy = getBogotaDateKey(new Date())
                            setFechaInicioModal(hoy)
                            setFechaFinModal(hoy)
                            setDetalleTipo('CAJA_TODOS');
                            setDetalleCajaFocus('RECAUDO')
                            setShowDetalleModal(true);
                        }}
                        className="bg-emerald-50 p-4 rounded-lg border border-emerald-200 cursor-pointer hover:bg-emerald-100/80 transition-colors group"
                      >
                         <div className="text-[10px] font-bold text-emerald-600 uppercase mb-1 flex items-center gap-1 justify-between">
                             <div className="flex items-center gap-1">
                                <TrendingUp className="w-3 h-3" />
                                {cajaSeleccionada.tipo === 'RUTA' ? 'Recaudado' : 'Entradas'}
                             </div>
                             <ArrowUpRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                         </div>
                         <div className="font-extrabold text-emerald-800 text-lg">
                           {(() => {
                             if (saldoRutaSeleccionada) {
                               const valor = saldoRutaSeleccionada.recaudoDelDia ?? saldoRutaSeleccionada.saldoCaja ?? cajaSeleccionada?.saldo ?? 0
                               return (
                                 <MoneyAmount
                                   value={valor}
                                   amountClassName="font-extrabold text-emerald-800 text-lg"
                                 />
                               )
                             }

                             if (cajaHoyStats != null) {
                               return (
                                 <MoneyAmount
                                   value={cajaHoyStats.ingresos}
                                   amountClassName="font-extrabold text-emerald-800 text-lg"
                                 />
                               )
                             }

                             return (
                               <div className="text-emerald-700 font-semibold text-xs mt-1">No disponible</div>
                             )
                           })()}
                         </div>
                    </div>

                    {/* Gastado/Invertido */}
                    <div 
                      onClick={async () => {
                          const hoy = getBogotaDateKey(new Date())
                          setFechaInicioModal(hoy)
                          setFechaFinModal(hoy)
                          setDetalleTipo('CAJA_TODOS');
                          setDetalleCajaFocus('GASTOS')
                          setShowDetalleModal(true);
                      }}
                      className="bg-rose-50 p-4 rounded-lg border border-rose-200 cursor-pointer hover:bg-rose-100/80 transition-colors group"
                    >
                       <div className="text-[10px] font-bold text-rose-600 uppercase mb-1 flex items-center gap-1 justify-between">
                           <div className="flex items-center gap-1">
                              <TrendingDown className="w-3 h-3" />
                              {cajaSeleccionada.tipo === 'RUTA' ? 'Egresos' : 'Salidas'}
                           </div>
                           <ArrowUpRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                       </div>
                       <div className="font-extrabold text-rose-800 text-lg">
                            {(() => {
                               if (saldoRutaSeleccionada) {
                                 return (
                                   <MoneyAmount
                                     value={saldoRutaSeleccionada.gastosDelDia}
                                     meaning="expense"
                                     amountClassName="text-lg font-extrabold text-rose-800"
                                   />
                                 )
                               }
                               if (cajaHoyStats != null) {
                                 return (
                                   <MoneyAmount
                                     value={cajaHoyStats.egresos}
                                     meaning="expense"
                                     amountClassName="text-lg font-extrabold text-rose-800"
                                   />
                                 )
                               }
                               return (
                                 <div className="text-rose-700 font-semibold text-xs mt-1">No disponible</div>
                               )
                              })()}
                         </div>
                      </div>
                 </div>

                 {cajaSeleccionada?.tipo === 'RUTA' && cajaSeleccionada?.rutaId && (
                   <div className="mt-4">
                     <div
                       onClick={async () => {
                         setDetalleTipo('CIERRES_RUTA')
                         setFechaInicioModal('')
                         setFechaFinModal('')
                         setMovimientosDetalle([])
                         setShowDetalleModal(true)
                       }}
                       className="bg-slate-50 p-4 rounded-2xl border border-slate-200 cursor-pointer hover:bg-slate-100 transition-colors group"
                     >
                       <div className="text-[10px] font-bold text-slate-600 uppercase mb-1 flex items-center gap-1 justify-between">
                         <div className="flex items-center gap-1">
                           <History className="w-3 h-3" />
                           Cierres de Ruta
                         </div>
                         <ArrowUpRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                       </div>
                       <div className="font-extrabold text-slate-900 text-lg">
                         {historialCierres.filter((c) => c.tipo === 'CIERRE_RUTA' && c.cajaId === cajaSeleccionada.id).length}
                         <span className="text-slate-400 font-bold text-sm"> registro(s)</span>
                       </div>
                     </div>
                   </div>
                 )}
              </div>

              <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex justify-end">

                <button
                  onClick={cerrarCaja}
                  className="px-6 py-2 rounded-2xl bg-slate-100 text-slate-700 font-bold hover:bg-slate-200 transition-all"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        )}
        
        {/* Modal de Detalle */}
        {showDetalleModal && renderInPortal(
          <div className={FONDO_HOJA_MODAL} style={{ zIndex: capaHistorial }} onClick={(e) => fondoHistorial(e, false)}>
            <div ref={refHistorial} {...propsHistorial} aria-labelledby="titulo-historial-contable"
              className={`${PANEL_HOJA_MODAL} max-w-2xl`} onClick={(e) => e.stopPropagation()}>
              <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
              <CabeceraModal idTitulo="titulo-historial-contable" titulo={tituloHistorial} subtitulo="Consulta detallada"
                icono={IconoHistorial} tono={tonoHistorial} onClose={cerrarMovimientos} />

              <div className={`${CUERPO_HOJA_MODAL} bg-slate-50/65 p-4 sm:p-6`}>
                  <div className="space-y-6">
                    {estadoDetalle?.aviso && (
                      <p role="status" className="text-sm text-amber-800">{estadoDetalle.aviso}</p>
                    )}
                    {/* Resumen Total Header */}
                    {detalleTipo === 'CIERRES' ? (
                        <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 sm:p-5', paletaHistorial.superficie, paletaHistorial.texto)}>
                            <div className="flex flex-col">
                                <span className="mb-1 text-xs font-semibold">
                                  Consolidaciones Automáticas
                                </span>
                                <span className="text-2xl font-bold tabular-nums sm:text-3xl">
                                  {historialCierres.length} registros
                                </span>
                            </div>
                            <div className={cn('grid size-11 shrink-0 place-items-center rounded-lg', paletaHistorial.insignia)}>
                                <History className="w-6 h-6"/>
                            </div>
                        </div>
                    ) : detalleTipo === 'CIERRES_RUTA' ? (
                      <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 sm:p-5', paletaHistorial.superficie, paletaHistorial.texto)}>
                        <div className="flex flex-col">
                          <span className="mb-1 text-xs font-semibold">
                            Cierres Registrados
                          </span>
                          <span className="text-2xl font-bold tabular-nums sm:text-3xl">
                            {(() => {
                              const cajaId = cajaSeleccionada?.id
                              if (!cajaId) return 0
                              return historialCierres.filter((c) => c.tipo === 'CIERRE_RUTA' && c.cajaId === cajaId).length
                            })()} registros
                          </span>
                        </div>
                        <div className={cn('grid size-11 shrink-0 place-items-center rounded-lg', paletaHistorial.insignia)}>
                          <History className="w-6 h-6" />
                        </div>
                      </div>
                    ) : (
                        <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 sm:p-5', paletaHistorial.superficie, paletaHistorial.texto)}>
                           <div className="flex flex-col">
                               <span className="mb-1 text-xs font-semibold">
                                 {etiquetaDetalleCajaModal(detalleCajaFocus, detalleTipo, vistaEgreso)}
                               </span>
                               <span className="text-2xl font-bold tabular-nums sm:text-3xl">
                                 {(() => {
                                    if (estadoDetalle?.cargando) return 'Consultando…'
                                    if (estadoDetalle?.error) return 'No disponible'
                                    const hoyKey = getBogotaDateKey(new Date())
                                    const filtered = movimientosVisibles
                                    const total = (() => {
                                      if (
                                        !cajaSeleccionada &&
                                        fechaInicioModal === hoyKey &&
                                        fechaFinModal === hoyKey
                                      ) {
                                        if (detalleTipo === 'CUOTAS_INICIALES') return Number(resumenData.cuotaInicialHoy || 0)
                                        if (detalleTipo === 'UTILIDAD') return Number(resumenData.utilidadNeta || 0)
                                      }

                                      if (movimientosDeCaja) {
                                        return filtered.reduce((acc, m) => {
                                          const delta = deltaDeCaja(m) ?? 0
                                          return acc + (detalleCajaFocus ? Math.abs(delta) : delta)
                                        }, 0)
                                      }

                                      if (detalleTipo !== 'UTILIDAD') {
                                        return filtered.reduce((acc, m) => acc + m.monto, 0)
                                      }
                                      const ingresos = filtered
                                        .filter((m) =>
                                          m.tipo === 'TRANSFERENCIA' &&
                                          String(m.tipoReferencia || '').toUpperCase() === 'RECOLECCION' &&
                                          String(m.concepto || '').toUpperCase().includes('RECIBIDA')
                                        )
                                        .reduce((acc, m) => acc + m.monto, 0)
                                      const egresos = filtered
                                        .filter((m) => esEgresoOperativo(m))
                                        .reduce((acc, m) => acc + m.monto, 0)
                                      return ingresos - egresos
                                    })()

                                    return formatCurrency(total);
                                 })()}
                               </span>
                           </div>
                           <div className={cn('grid size-11 shrink-0 place-items-center rounded-lg', paletaHistorial.insignia)}>
                             <IconoHistorial size={21} aria-hidden="true" />
                           </div>
                        </div>
                    )}

                    {detalleTipo === 'UTILIDAD' && resumenUtilidadModal && (
                      <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-3">
                        <div className="text-xs font-black uppercase tracking-widest text-indigo-700">
                          Estado de Resultados
                        </div>

                        {/*
                          * Las filas salen de `filasDelEstadoDeResultados`, no
                          * de una lista escrita aqui. Antes habia una sola
                          * linea de egresos rotulada «Gastos y costos
                          * (4.x / 5.x)» con el valor de `egresosHoy`, que es
                          * SOLO 4.x: medido contra el API, prometia 34,4
                          * millones y mostraba 6,4. Los 28 millones de costos
                          * no faltaban de la utilidad -entran restando dentro
                          * del margen- pero no se veian en ninguna linea, asi
                          * que el estado no cuadraba al leerlo.
                          */}
                        <div className="space-y-1.5">
                          {filasDelEstadoDeResultados(resumenUtilidadModal.resumenCrudo).map((fila) => {
                            if (fila.signo === 'total') {
                              /*
                               * La escalera tiene DOS subtotales -utilidad
                               * bruta y resultado operativo- y pintados igual
                               * se leen como si el primero fuera la cifra
                               * final. El ultimo va un punto mas grande.
                               */
                              const esElFinal = fila.clave === 'uaii'
                              const tamano = esElFinal ? 'text-sm' : 'text-xs'
                              return (
                                <div
                                  key={fila.clave}
                                  className="pt-2 mt-1 border-t border-indigo-200 flex items-center justify-between"
                                >
                                  <div className={`${tamano} font-black text-indigo-800`}>{fila.etiqueta}</div>
                                  <MoneyAmount value={fila.valor} amountClassName={`${tamano} font-black text-indigo-800`} />
                                </div>
                              )
                            }
                            return (
                              <div
                                key={fila.clave}
                                className={`flex items-center justify-between${fila.detalle ? ' pl-3' : ''}`}
                              >
                                <div className={`text-xs ${fila.detalle ? 'text-slate-500' : 'text-slate-600'}`}>
                                  {fila.etiqueta}
                                </div>
                                <MoneyAmount
                                  value={fila.valor}
                                  meaning={fila.signo === 'egreso' ? 'expense' : undefined}
                                  amountClassName={`text-xs ${fila.detalle ? 'font-semibold' : 'font-bold'} ${fila.signo === 'egreso' ? 'text-rose-700' : 'text-emerald-700'}`}
                                />
                              </div>
                            )
                          })}
                        </div>

                        {/*
                          * Si lo que se enseña no suma la utilidad que manda
                          * el servidor, se dice. Presentar como cuadrado un
                          * estado que no lo esta es como se colo el rotulo
                          * anterior sin que nadie lo notara.
                          */}
                        {!elEstadoCuadra(resumenUtilidadModal.resumenCrudo) && (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800">
                            Las lineas de arriba no suman la utilidad operativa que calcula el
                            servidor. Falta algun concepto por mostrar: revisa el plan de cuentas
                            antes de usar esta cifra.
                          </div>
                        )}

                        {/* Provisión */}
                        <div className="space-y-1.5 pt-2 border-t border-amber-100">
                          <div className="text-[10px] font-bold text-amber-600 uppercase tracking-widest flex items-center gap-1">
                            <span>Provisión de Cartera</span>
                            <span className="ml-auto text-[9px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">Reserva estimada</span>
                          </div>
                          {resumenUtilidadModal.saldoEnMora > 0 && (
                            <div className="flex items-center justify-between">
                              <div className="text-xs text-slate-600">En Mora (20% de <span className="font-medium">{formatCurrency(resumenUtilidadModal.saldoEnMora)}</span>)</div>
                              <MoneyAmount value={resumenUtilidadModal.provisionEnMora} meaning="expense" amountClassName="text-xs font-bold text-amber-700" />
                            </div>
                          )}
                          {resumenUtilidadModal.saldoIncumplido > 0 && (
                            <div className="flex items-center justify-between">
                              <div className="text-xs text-slate-600">Incumplido (60% de <span className="font-medium">{formatCurrency(resumenUtilidadModal.saldoIncumplido)}</span>)</div>
                              <MoneyAmount value={resumenUtilidadModal.provisionIncumplida} meaning="expense" amountClassName="text-xs font-bold text-orange-700" />
                            </div>
                          )}
                          {resumenUtilidadModal.saldoPerdida > 0 && (
                            <div className="flex items-center justify-between">
                              <div className="text-xs text-slate-600">Pérdida (100% de <span className="font-medium">{formatCurrency(resumenUtilidadModal.saldoPerdida)}</span>)</div>
                              <MoneyAmount value={resumenUtilidadModal.provisionPerdida} meaning="expense" amountClassName="text-xs font-bold text-red-700" />
                            </div>
                          )}
                          {resumenUtilidadModal.provisionTotal === 0 && (
                            <div className="text-xs text-slate-400 italic">Sin cartera en mora — provisión $0</div>
                          )}
                        </div>

                        {/* Utilidad Neta */}
                        <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                          <div className="text-sm font-black text-indigo-900">UTILIDAD NETA</div>
                          <MoneyAmount value={resumenUtilidadModal.totalUtilidad} amountClassName="text-sm font-black text-indigo-900" />
                        </div>
                      </div>
                    )}

                    {/* Lista de Movimientos / Arqueos */}
                    <div className="space-y-3">
                      {detalleTipo !== 'CIERRES' && detalleTipo !== 'CIERRES_RUTA' && (
                        <div className="mb-4 grid grid-cols-1 gap-3 rounded-lg border border-sky-100 bg-sky-50/65 p-3 sm:grid-cols-2">
                            <div className="flex-1">
                                <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">Desde</label>
                                                                <CampoFecha
                                  value={fechaInicioModal}
                                  etiqueta="Desde"
                                  onChange={(valorFecha) => setFechaInicioModal(valorFecha)}
                                  className="w-full text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-lg px-2 py-1.5 focus:ring-2 focus:ring-blue-100 outline-none"
                                />
                            </div>
                            <div className="flex-1">
                                <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">Hasta</label>
                                                                <CampoFecha
                                  value={fechaFinModal}
                                  etiqueta="Hasta"
                                  onChange={(valorFecha) => setFechaFinModal(valorFecha)}
                                  className="w-full text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-lg px-2 py-1.5 focus:ring-2 focus:ring-blue-100 outline-none"
                                />
                            </div>
                        </div>
                      )}

                      {!cajaSeleccionada && detalleTipo === 'EGRESOS' && (
                        <Selector etiqueta="Clase de egreso" value={vistaEgreso} onChange={setVistaEgreso}
                          opciones={[
                            { value: 'GASTOS', label: 'Gastos reconocidos' },
                            { value: 'COSTOS', label: 'Costos reconocidos' },
                            { value: 'SALIDAS_CAJA', label: 'Salidas de caja' },
                          ]} />
                      )}
                      <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                           <h4 className="text-sm font-bold text-slate-700">
                             {detalleTipo === 'CIERRES' 
                       ? 'Listado de Consolidaciones'
                               : detalleTipo === 'CIERRES_RUTA'
                                 ? 'Listado de Cierres de Ruta'
                                 : 'Historial de Movimientos'}
                           </h4>
                           <span className="text-xs font-medium text-slate-400">
                              {(estadoDetalle?.cargando || estadoDetalle?.error)
                                 ? '—'
                                 : detalleTipo === 'CIERRES'
                                 ? historialCierres.length
                                 : detalleTipo === 'CIERRES_RUTA'
                                   ? (() => {
                                        const cajaId = cajaSeleccionada?.id
                                        if (!cajaId) return 0
                                        return historialCierres.filter((c) => c.tipo === 'CIERRE_RUTA' && c.cajaId === cajaId).length
                                      })()
                                  : movimientosVisibles.length} {detalleTipo === 'CIERRES' ? 'consolidaciones'
                                    : detalleTipo === 'CIERRES_RUTA' ? 'cierres'
                                      : movimientosVisibles.length === 1 ? 'registro' : 'registros'}
                          </span>
                       </div>
                       
                       {detalleTipo === 'CIERRES' ? (
                           <div className="space-y-3">
                               {historialCierres.map(c => (
                                   <div key={c.id} className="p-4 border border-slate-200 bg-white rounded-xl hover:bg-slate-50 transition-all flex items-center justify-between">
                                       <div className="flex flex-col">
                                           <span className="text-xs font-black text-slate-900 uppercase">
                                              {formatFechaBogota(c.fecha, { day: '2-digit', month: 'long', year: 'numeric' })}
                                           </span>
                                           <span className="text-[10px] font-bold text-slate-500 uppercase">{c.caja}</span>
                                       </div>
                                       <div className="flex items-center gap-4">
                                           <div className="text-right">
                                               <div className="text-[10px] font-bold text-slate-400 uppercase leading-none mb-1 text-right">Monto Consolidado</div>
                                               <div className="text-sm font-black text-slate-900 leading-none text-right">{formatCurrency(c.saldoSistema)}</div>
                                           </div>
                                           <span className={cn(
                                               "px-2 py-0.5 rounded text-[8px] font-black uppercase border",
                                               "bg-blue-50 text-blue-600 border-blue-100"
                                           )}>
                                               AUTOMÁTICO
                                           </span>
                                           <Tooltip texto="Ver Detalles de Consolidación">
                                             <button aria-label="Ver Detalles de Consolidación" 
                                                onClick={() => {
                                                    setArqueoSeleccionado(c);
                                                    setShowVerArqueoModal(true);
                                                }}
                                                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400 hover:text-blue-600 transition-colors"
                                             >
                                                 <Eye className="w-4 h-4" />
                                             </button>
                                           </Tooltip>
                                       </div>
                                   </div>
                               ))}
                               {historialCierres.length === 0 && (
                                   <div className="py-10 text-center text-slate-400 font-bold text-sm">No hay arqueos en el historial</div>
                               )}
                           </div>
                       ) : detalleTipo === 'CIERRES_RUTA' ? (
                         <div className="space-y-3">
                           {(() => {
                             const cajaId = cajaSeleccionada?.id
                             if (!cajaId) return null
                             const cierresDeEstaRuta = historialCierres
                               .filter((c) => c.tipo === 'CIERRE_RUTA' && c.cajaId === cajaId)
                               .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime())
                             if (cierresDeEstaRuta.length === 0) {
                               return (
                                 <div className="py-10 text-center text-slate-400 font-bold text-sm">
                                   No hay cierres de ruta registrados
                                 </div>
                               )
                             }
                             return cierresDeEstaRuta.map((c) => {
                               const esDescuadre = c.estado === 'DESCUADRADA'
                               return (
                                 <div
                                   key={c.id}
                                   className="p-4 border border-slate-200 bg-white rounded-xl hover:bg-slate-50 transition-all flex items-center justify-between gap-4"
                                 >
                                   <div className="flex flex-col min-w-0">
                                     <span className="text-xs font-black text-slate-900 uppercase">
                                       {formatFechaBogota(c.fecha, { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                     </span>
                                     <span className="text-[10px] font-bold text-slate-500 truncate">{c.responsable}</span>
                                     {(c.clientesFaltantes ?? 0) > 0 && (
                                       <span className="text-[10px] font-bold text-amber-700">
                                         {c.clientesFaltantes} cliente{(c.clientesFaltantes ?? 0) > 1 ? 's' : ''} sin cobrar
                                       </span>
                                     )}
                                   </div>
                                   <div className="flex items-center gap-4 shrink-0">
                                     <span
                                       className={cn(
                                         "px-2 py-0.5 rounded text-[8px] font-black uppercase border",
                                         esDescuadre
                                           ? "bg-red-50 text-red-600 border-red-100"
                                           : "bg-emerald-50 text-emerald-600 border-emerald-100",
                                       )}
                                     >
                                       {esDescuadre ? 'DESCUADRE' : 'CUADRADA'}
                                     </span>
                                     <div className="text-right">
                                       <div className="text-[10px] font-bold text-slate-400 uppercase leading-none mb-1 text-right">
                                         Recaudo / Meta
                                       </div>
                                       <div className="text-sm font-black text-slate-900 leading-none text-right">
                                         {formatCurrency(Number(c.saldoReal))}
                                         <span className="text-slate-400 font-bold"> / {formatCurrency(Number(c.saldoSistema))}</span>
                                       </div>
                                       {c.efectividad != null && (
                                         <div
                                           className={cn(
                                             "text-[10px] font-bold mt-1",
                                             c.efectividad >= 100
                                               ? "text-emerald-700"
                                               : c.efectividad >= 75
                                                 ? "text-blue-700"
                                                 : "text-amber-700",
                                           )}
                                         >
                                           {c.efectividad}% META
                                         </div>
                                       )}
                                     </div>
                                   </div>
                                 </div>
                               )
                             })
                           })()}
                         </div>
                       ) : estadoDetalle?.cargando ? (
                         <p role="status" className="py-4 text-sm text-slate-600">Consultando movimientos…</p>
                       ) : estadoDetalle?.error ? (
                         <p role="alert" className="py-4 text-sm text-red-700">No se pudo cargar el historial de movimientos.</p>
                       ) : movimientosVisibles.length === 0 ? (
                         <p className="py-4 text-sm text-slate-600">
                           {mensajeDeHistorialVacio({
                             recibidos: movimientosRecibidos,
                             detalleTipo,
                             movimientosDeCaja,
                             detalleCajaFocus,
                           })}
                         </p>
                       ) : (
                         <>
                          {movimientosVisibles
                            .map((m) => {
                              let conceptoMostrar = normalizarConceptoContable(m.concepto, m);
                              const esRegularizado = esMovimientoPagoRegularizado(m)

                              const esIngresoRecoleccion =
                                m.tipo === 'TRANSFERENCIA' &&
                                String(m.tipoReferencia || '').toUpperCase() === 'RECOLECCION' &&
                                String(m.concepto || '').toUpperCase().includes('RECIBIDA')

                              const isPositivo = (() => {
                                if (detalleTipo === 'INGRESOS') return true
                                if (detalleTipo === 'CUOTAS_INICIALES') {
                                  return String(m.tipoReferencia || '').toUpperCase() !== 'REVERSO_CUOTA_INICIAL'
                                }
                                if (detalleTipo === 'EGRESOS') return m.monto < 0
                                if (detalleTipo === 'UTILIDAD') return esIngresoRecoleccion
                                if (movimientosDeCaja) return (deltaDeCaja(m) ?? 0) > 0
                                return false
                              })()
                              
                              if (!movimientosDeCaja && (m.tipo === 'TRANSFERENCIA' || m.categoria === 'CONSOLIDACION')) {
                                if (detalleTipo === 'INGRESOS' || detalleTipo === 'CUOTAS_INICIALES') {
                                  conceptoMostrar = `Ingreso de: ${m.concepto.match(/desde (.*?)[:\(]/i)?.[1] || m.concepto.match(/de (.*?)($|[:\(])/i)?.[1] || 'Caja Origen'}`;
                                } else if (detalleTipo === 'UTILIDAD' && isPositivo) {
                                  conceptoMostrar = `Ingreso de: ${m.concepto.match(/desde (.*?)[:\(]/i)?.[1] || m.concepto.match(/de (.*?)($|[:\(])/i)?.[1] || 'Caja Origen'}`;
                                } else {
                                  conceptoMostrar = `Egreso a: ${m.concepto.match(/hacia (.*?)[:\(]/i)?.[1] || m.concepto.match(/a (.*?)($|[:\(])/i)?.[1] || 'Caja Destino'}`;
                                }
                                conceptoMostrar = conceptoMostrar.replace('Caja Caja', 'Caja'); 
                              }
                              
                              if (conceptoMostrar.includes('undefined') || conceptoMostrar.length < 5) {
                                conceptoMostrar = normalizarConceptoContable(m.concepto, m);
                              }
                              
                              return (
                                <div key={m.id} className="rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
                                  <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                                    <div className="flex min-w-0 items-start gap-2">
                                      <div className={cn(
                                        "mt-1.5 size-2 shrink-0 rounded-full ring-2 ring-offset-2",
                                        isPositivo ? "bg-emerald-500 ring-emerald-100" : "bg-rose-500 ring-rose-100"
                                      )} />
                                      <div>
                                        <div className="break-words font-semibold text-slate-900 text-sm leading-snug">
                                          {formatearImportesEnConcepto(conceptoMostrar)}
                                        </div>
                                        {esRegularizado && (
                                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-700">
                                              Pago regularizado
                                            </span>
                                            <span className="text-[10px] font-bold text-slate-500">
                                              Jornada {formatFechaOperativaRuta(m.fechaOperativaRuta)}
                                            </span>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <div className={cn(
                                      "ml-auto shrink-0 rounded-md px-2 py-1 font-bold text-sm tabular-nums whitespace-nowrap sm:text-base",
                                      isPositivo ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"
                                    )}>
                                      {isPositivo ? '+' : '-'}{formatCurrency(movimientosDeCaja ? Math.abs(deltaDeCaja(m) ?? 0) : Math.abs(m.monto))}
                                    </div>
                                  </div>
                                  
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-3 gap-x-2 pt-3 border-t border-slate-100 mt-3">
                                    <div>
                                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Fecha y Hora</span>
                                      <div className="flex flex-col">
                                        <span className="text-[11px] font-black text-slate-900 uppercase leading-tight">
                                          {formatFechaBogota(m.fecha, { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' })}
                                        </span>
                                        <div className="flex items-center gap-1 mt-0.5 text-blue-600 font-bold">
                                          <Clock className="w-2.5 h-2.5" />
                                          <span className="text-[10px] uppercase">
                                            {formatHoraBogota(m.fecha, { hour: '2-digit', minute: '2-digit', hour12: true })}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                    
                                    <div>
                                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Categoría</span>
                                      <span className="inline-block truncate max-w-full text-xs font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                        {humanizeEnumLabel(m.categoria)}
                                      </span>
                                    </div>

                                    <div>
                                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Responsable</span>
                                      <div className="flex items-center gap-1.5">
                                        <div className="w-5 h-5 rounded-full bg-indigo-50 flex items-center justify-center text-[9px] font-bold text-indigo-700 border border-indigo-100 shrink-0">
                                          {(() => {
                                            const raw = cajaSeleccionada ? cajaSeleccionada.responsable : (m.responsable || 'A');
                                            if (raw === 'Sistema') return 'S';
                                            if (!raw.includes('-')) return raw.charAt(0);
                                            const user = usuariosList.find(u => u.id === raw);
                                            return user ? user.nombres.charAt(0) : raw.charAt(0);
                                          })()}
                                        </div>
                                        <span className="text-xs font-medium text-slate-700 truncate">
                                          {(() => {
                                            const raw = cajaSeleccionada ? cajaSeleccionada.responsable : (m.responsable || 'Admin');
                                            if (raw === 'Sistema') return raw;
                                            if (!raw.includes('-')) return raw;
                                            const user = usuariosList.find(u => u.id === raw);
                                            return user ? `${user.nombres} ${user.apellidos}` : raw;
                                          })()}
                                        </span>
                                      </div>
                                    </div>

                                    <div>
                                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">Origen</span>
                                      {(() => {
                                        const refCuota = String(m.tipoReferencia || '').toUpperCase()
                                        const isCuotaInicial = refCuota === 'CUOTA_INICIAL' || refCuota === 'RESTAURACION_CUOTA_INICIAL'
                                        const label = (detalleTipo === 'CUOTAS_INICIALES' && isCuotaInicial) ? 'CLIENTE' : m.origen
                                        const color = (detalleTipo === 'CUOTAS_INICIALES' && isCuotaInicial)
                                          ? "bg-orange-50 text-orange-700 border-orange-100"
                                          : m.origen === 'COBRADOR'
                                            ? "bg-orange-50 text-orange-700 border-orange-100"
                                            : "bg-blue-50 text-blue-700 border-blue-100"
                                        return (
                                          <span className={cn(
                                            "inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border w-fit",
                                            color,
                                          )}>
                                            <Briefcase className="w-2.5 h-2.5" />
                                            {label}
                                          </span>
                                        )
                                      })()}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                         </>
                       )}
                    </div>
                  </div>
              </div>
            </div>
          </div>
        )}
        {/* Modal: Ver Detalle Arqueo */}
        {showVerArqueoModal && arqueoSeleccionado && renderInPortal(
          <div className="fixed inset-0 capa-modal flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-300" onClick={() => setShowVerArqueoModal(false)}>
            <div className="w-full max-w-xl rounded-[2.5rem] bg-white border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300" onClick={(e) => e.stopPropagation()}>
                <div className="p-8 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-slate-50 to-white">
                    <div className="flex items-center gap-4">
                        <div className="shrink-0 p-3 bg-blue-600 rounded-2xl text-white shadow-lg shadow-blue-200 ring-4 ring-blue-50">
                            <History className="h-6 w-6" />
                        </div>
                        <div>
                            <h3 className="text-xl font-black text-slate-900 leading-none">Detalle de Consolidación</h3>
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mt-2 flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                                Registro Automático: {arqueoSeleccionado.id}
                            </p>
                        </div>
                    </div>
                    <button aria-label="Cerrar" 
                        onClick={() => setShowVerArqueoModal(false)} 
                        className="shrink-0 p-2.5 rounded-full hover:bg-slate-100 text-slate-400 transition-all active:scale-90"
                    >
                        <XCircle className="h-7 w-7" />
                    </button>
                </div>
                
                <div className="p-8 space-y-10">
                    <div className="grid grid-cols-2 gap-8">
                        <div className="space-y-2">
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                                <Clock className="w-3 h-3" />
                                Momento del Cierre
                            </span>
                            <div className="space-y-1">
                                <div className="font-black text-slate-900 text-base uppercase tracking-tight">
                                    {formatFechaBogota(arqueoSeleccionado.fecha, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}
                                </div>
                                <div className="inline-flex items-center px-2 py-0.5 rounded-lg bg-blue-50 text-blue-600 text-xs font-black">
                                    {formatHoraBogota(arqueoSeleccionado.fecha, { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()}
                                </div>
                            </div>
                        </div>
                        <div className="space-y-2">
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Tipo de Operación</span>
                            <div>
                                <span className={cn(
                                    "inline-flex items-center px-4 py-2 rounded-2xl text-xs font-black uppercase tracking-widest border shadow-sm",
                                    "bg-blue-50 text-blue-700 border-blue-200 shadow-blue-100"
                                )}>
                                    Consolidación Automática
                                </span>
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div className="p-5 rounded-[1.5rem] bg-slate-50 border border-slate-100 flex flex-col items-center justify-center gap-1 group hover:bg-white transition-colors duration-300">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-tighter">Monto Consolidado</span>
                            <span className="text-base font-black text-slate-900">{formatCurrency(Math.abs(arqueoSeleccionado.saldoSistema ?? arqueoSeleccionado.saldoEsperado ?? 0))}</span>
                        </div>
                        <div className="p-5 rounded-[1.5rem] border border-blue-100 bg-blue-50 flex flex-col items-center justify-center gap-1">
                            <span className="text-[9px] font-bold text-blue-600 uppercase tracking-tighter">Estado</span>
                            <span className="text-base font-black text-blue-800">AUTOMÁTICO</span>
                        </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-[2rem] p-6 flex items-center justify-between shadow-sm">
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center font-black text-white text-xl shadow-lg shadow-blue-200">
                                {(arqueoSeleccionado.responsable ?? '?').charAt(0)}
                            </div>
                            <div>
                                <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Responsable de Auditoría</div>
                                <div className="text-lg font-black text-slate-900">{arqueoSeleccionado.responsable}</div>
                            </div>
                        </div>
                        <div className="h-10 w-[1px] bg-slate-200 mx-4" />
                        <div className="text-right">
                           <div className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-1">Caja Origen</div>
                           <div className="text-sm font-bold text-slate-600">{arqueoSeleccionado.caja.toUpperCase()}</div>
                        </div>
                    </div>
                </div>

                <div className="p-8 border-t border-slate-100 bg-slate-50/30 flex justify-end">
                    <button 
                        onClick={() => setShowVerArqueoModal(false)}
                        className="w-full sm:w-auto px-12 py-4 rounded-2xl bg-accion text-white font-black hover:bg-accion-fuerte transition-all shadow-xl shadow-accion/30 active:scale-95 text-sm uppercase tracking-widest"
                    >
                        Confirmar Lectura
                    </button>
                </div>
            </div>
          </div>
        )}

      </div>

      {/* =============================================
          DEUDAS REALES DE COBRADORES — Tarjeta al fondo
      ============================================= */}
      <div className="px-6 pb-8">
        <DeudorasCobradorCard />
      </div>

    </div>
  )
}

// Envuelto en Suspense para que no se desoptimice la pagina completa
const ModuloContablePage = () => {
  return (
    <Suspense fallback={<div>Cargando...</div>}>
      <ModuloContableContent />

    </Suspense>
  )
}

export default ModuloContablePage

