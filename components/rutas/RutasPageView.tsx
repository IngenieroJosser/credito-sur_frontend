'use client'

import Buscador from '@/components/ui/Buscador'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras'
import type { VisitaRuta } from '@/lib/types/cobranza'
import type { ClienteCierrePendiente } from '@/types/rutas/cierre-pendiente'
import type { ObligacionDeJornada } from '@/types/obligacion-jornada'
import type { PrestamoParcial } from '@/types/domain'
import type { OfflineRuta } from '@/lib/offline/offlineDb'
import { useState, ChangeEvent, FormEvent, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  MapPin,
  Route,
  Users,
  User,
  Clock,
  Eye,
  Loader2,
  Plus,
  Search,
  TrendingUp,
  LayoutGrid,
  List,
  Pencil,
  X,
  CheckCircle2,
  Trash2,
  Save,
  ArrowRightLeft,
  XCircle,
  Wallet,
} from 'lucide-react'
import { formatCurrency, cn } from '@/lib/utils'
import { anchoDeBarraDeEficiencia, eficienciaDeLaJornada } from '@/lib/eficiencia-de-recaudo'
import { useAuth } from '@/hooks/useAuth'
import { routesService } from '@/services/routes-service'
import {
  esDomingoBogota,
  getBogotaDateKey,
  getEstadoRevisionOperacion,
  isPrestamoOperativo,
  resolveFechaEfectivaCuota,
} from '@/lib/rutas-core'
import { buildRutaHoyOperativa } from '@/lib/rutas/build-ruta-hoy-operativa'
import { rutasService } from '@/services/rutas-service'
import { clientesService } from '@/services/clientes-service'
import { useNotification } from '@/components/providers/NotificationProvider'
import { usePermission } from '@/hooks/usePermission'
import { offlineStore } from '@/lib/offline/offlineDb'
import CrearCreditoModal from '@/components/dashboards/shared/CrearCreditoModal'
import {
  getCajas,
  consolidarCaja,
  obtenerSaldoDisponibleRuta,
} from '@/services/contabilidad-service'
import { prestamosService } from '@/services/prestamos-service'
import {
  formatRoleLabel,
  riesgoBadgeClasses,
  riesgoOperativoLabel,
} from '@/lib/display-labels'
import { buildCrearPrestamoPayload } from '@/lib/creditos/crear-prestamo-payload'
import Paginador from '@/components/ui/Paginador'
import { normalizarCodigoRuta } from '@/lib/rutas/codigo-ruta'
import { logger } from '@/lib/logger'
import type { RutaDeLista } from '@/types/domain'
import { estaPendienteDeActivacion } from '@/lib/rutas/pendiente-de-activacion'

import { SkeletonTablero } from '@/components/ui/Skeleton'
import { Selector } from '@/components/ui/Selector'
import Tooltip from '@/components/ui/Tooltip'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'

/**
 * La ruta del listado. La forma la define `RutaDeLista` en `types/domain.ts`.
 *
 * `estado` dice solo si la ruta esta habilitada (ACTIVA / INACTIVA). Que haya
 * salido a operar hoy es `activadaHoy`, y de ahi sale la pestaña "Pendientes".
 */
/**
 * El resumen del dia de una ruta, tal como lo arma `fetchDailySummaries`.
 *
 * Las cuatro cifras salen de `buildRutaHoyOperativa` y las dos listas son sus dos salidas
 * (la visible y la del KPI), que ya tienen tipo.
 */
type ResumenDiarioDeRuta = {
  meta: number
  recaudo: number
  pendiente: number
  eficiencia: number
  clientesOperativosHoy: number
  visitasOperativasHoy: VisitaRuta[]
  obligacionesKpiHoy: VisitaRuta[]
}

type Ruta = RutaDeLista & {
  cobrador: string
  codigo: string
  // `RutaDeLista` ya los declara como `unknown`/`unknown[]`: aqui se afinan al tipo que el
  // modal de cierre recibe, que ya existe.
  cierrePendienteAnterior?: ClienteCierrePendiente | null
  cierresPendientes?: ClienteCierrePendiente[]
}

/** Clave de la pestaña que lista lo que no ha salido a operar hoy. */
const FILTRO_PENDIENTE_ACTIVACION = 'PENDIENTE_ACTIVACION' as const

// La regla de "pendiente de activar" vive en lib/rutas/pendiente-de-activacion,
// donde se puede probar.

interface PrestamoResumen {
  id: string
  tipo: 'EFECTIVO' | 'ARTICULO'
  articulo?: string
  frecuencia: string
  saldoPendiente: number
}

interface ClienteSelection {
  id: string
  nombre?: string
  codigo?: string
  prestamos?: PrestamoResumen[]
  // Se permiten otras propiedades para no acoplar esta vista a la forma exacta de la respuesta del backend
  [key: string]: unknown
}

interface RutasPageViewProps {
  readOnly?: boolean
  rutasBasePath?: string
  rutas?: Ruta[]
  cobradores?: { id: string; nombre: string; rol?: string }[]
  supervisores?: { id: string; nombre: string; rol?: string }[]
}

/** La asignacion tal como la trae el detalle de ruta, con lo que este mapeo lee. */
type AsignacionDeSeleccion = {
  cliente?: {
    id?: string
    nombres?: string | null
    apellidos?: string | null
    dni?: string | null
    telefono?: string | null
    prestamos?: PrestamoParcial[] | null
  } | null
}

export const mapAsignacionesToClientesRuta = (
  asignaciones: AsignacionDeSeleccion[] = [],
): ClienteSelection[] => {
  const uniqueByClienteId = new Map<string, ClienteSelection>()

  asignaciones.forEach((a) => {
    const clienteId = a?.cliente?.id
    if (!clienteId || uniqueByClienteId.has(clienteId)) return

    uniqueByClienteId.set(clienteId, {
      id: clienteId,
      // Los `?.` y los `?? undefined` los pidio el tipo: el cliente puede no venir (el
      // `clienteId` de arriba sale de `a?.cliente?.id`) y los tres campos son nulables en la
      // base. Con `any[]` esto era un `a.cliente.nombres` a pelo.
      nombre: `${a.cliente?.nombres ?? ''} ${a.cliente?.apellidos ?? ''}`.trim(),
      codigo: a.cliente?.dni ?? undefined,
      direccion: a.cliente?.telefono ?? undefined,
      prestamos: (a.cliente?.prestamos || [])
        .filter((p) => isPrestamoOperativo(p))
        .map((p) => ({
          id: p.id,
          tipo: p.tipo === 'ARTICULO' || p.tipoPrestamo === 'ARTICULO' ? 'ARTICULO' : 'EFECTIVO',
          articulo: p.articulo || p.descripcionArticulo || undefined,
          frecuencia: p.frecuenciaPago || 'DIARIO',
          saldoPendiente: Number(p.saldoPendiente || 0),
        })) as PrestamoResumen[],
    })
  })

  return Array.from(uniqueByClienteId.values())
}

const getEstadoSistemaLabel = (estado: Ruta['estado']) => {
  if (estado === 'ACTIVA') return 'Habilitada'
  if (estado === 'INACTIVA') return 'Inhabilitada'
  return estado
}

export const mapObligacionToRutaListVisita = (o: ObligacionDeJornada, hoyKey: string) => {
  const prestamo = o?.prestamo || {}
  const estadoRevision = getEstadoRevisionOperacion({ ...prestamo, ...o })
  const cuotaObjetivo = o?.cuotaObjetivo || prestamo?.cuotaObjetivo || prestamo?.proximaCuota || {}

  const fechaCuota =
    resolveFechaEfectivaCuota(cuotaObjetivo) ||
    cuotaObjetivo?.fechaVencimientoProrroga ||
    cuotaObjetivo?.fechaVencimiento ||
    prestamo?.proximaCuota?.fechaVencimientoProrroga ||
    prestamo?.proximaCuota?.fechaVencimiento ||
    o?.proximaVisita ||
    o?.fechaVisita ||
    hoyKey

  const estadoGestion = String(
    o?.estadoGestion || o?.estadoVisita || prestamo?.estadoGestion || prestamo?.estadoVisita || '',
  ).toUpperCase()

  const estadoCuota = String(
    cuotaObjetivo?.estadoActual ||
      cuotaObjetivo?.estado ||
      prestamo?.proximaCuota?.estadoActual ||
      prestamo?.proximaCuota?.estado ||
      '',
  ).toUpperCase()

  const metaPendiente = Number(
    o?.montoMetaOperativaPendiente ??
      prestamo?.montoMetaOperativaPendiente ??
      cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
      prestamo?.cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
      cuotaObjetivo?.montoCuota ??
      cuotaObjetivo?.monto ??
      0,
  )

  const cuotaNormal = Number(
    o?.montoCuotaNormal ??
      cuotaObjetivo?.montoCuota ??
      cuotaObjetivo?.montoNominal ??
      cuotaObjetivo?.monto ??
      prestamo?.valorCuota ??
      prestamo?.montoCuota ??
      metaPendiente,
  )

  // HALLAZGO: el segundo eslabon era `recaudoDelDia`, sin la segunda "a". El campo se llama
  // `recaudadoDelDia`, que es justo el de arriba, asi que era una lectura muerta por un error
  // de tipeo. `montoPagadoHoy` tampoco existe en la obligacion. Los dos valian `undefined` y
  // la cascada resolvia por el primero, que es el correcto: el resultado no cambia.
  const recaudo = Number(o?.recaudadoDelDia ?? o?.recaudado ?? 0)

  const saldoRaw = prestamo?.saldoPendiente ?? o?.saldoPendiente

  const tieneSaldoInformado =
    saldoRaw !== undefined && saldoRaw !== null && String(saldoRaw).trim() !== ''

  const estaPagado = estadoCuota.includes('PAGAD') || (tieneSaldoInformado && Number(saldoRaw) <= 0)

  const estaEnMora =
    Boolean(cuotaObjetivo?.enMoraEnFechaOperativa) ||
    estadoCuota.includes('VENC') ||
    estadoCuota.includes('MORA')

  return {
    id: o?.id || o?.prestamoId || prestamo?.id || `${o?.clienteId || 'cliente'}-${fechaCuota}`,
    clienteId: o?.clienteId || (typeof o?.cliente === 'object' ? o.cliente?.id : undefined) || '',
    prestamoId: o?.prestamoId || prestamo?.id || '',
    estado: estadoGestion.includes('REPROGRAM')
      ? 'reprogramado'
      : estaPagado
        ? 'pagado'
        : estaEnMora
          ? 'en_mora'
          : 'pendiente',
    estadoGestion,
    estadoVisita: o?.estadoVisita || prestamo?.estadoVisita,
    proximaVisita: fechaCuota,
    montoCuota: cuotaNormal,
    montoCuotaNormal: cuotaNormal,
    montoCuotaPendiente: metaPendiente,
    pendienteAprobacion: estadoRevision.esProvisional,
    estadoAprobacion: o?.estadoAprobacion ?? prestamo?.estadoAprobacion ?? undefined,
    estadoEfectoProvisional:
      o?.estadoEfectoProvisional ?? prestamo?.estadoEfectoProvisional ?? null,
    esProvisional: estadoRevision.esProvisional,
    esRevertido: estadoRevision.esRevertido,
    etiquetaRevision: estadoRevision.etiquetaRevision,
    recaudadoDelDia: recaudo,
    cuotaObjetivo,
    proximaCuota: prestamo?.proximaCuota || cuotaObjetivo,
  }
}

/**
 * Llave para que una recolección no se registre dos veces si se reintenta.
 *
 * Vive fuera del componente a propósito: usa `Date.now()` y `Math.random()`, y
 * declararla dentro del render hacía que React la tratara como código de render
 * impuro (el resultado cambiaría en cada pintado). Aquí solo depende de su
 * argumento y se llama desde el manejador del botón, no al pintar.
 */
const buildRecolectarIdempotencyKey = (cajaRutaId: string) => {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12)

  return `RECOLECCION:${cajaRutaId}:${Date.now()}:${random}`
}

export const RutasPageView = ({
  readOnly = false,
  rutasBasePath = '/admin/rutas',
  rutas = [],
  cobradores = [],
  supervisores = [],
}: RutasPageViewProps) => {
  const router = useRouter()
  const { user: currentUser } = useAuth()
  const { can, canForPath } = usePermission()
  const puedeCrear = can('RUTAS_CREATE') || canForPath(rutasBasePath || '/admin/rutas')
  const puedeEditar = can('RUTAS_EDIT') || canForPath(rutasBasePath || '/admin/rutas')
  const [busqueda, setBusqueda] = useState('')
  const [estadoFiltro, setEstadoFiltro] = useState('TODAS')
  const [vista, setVista] = useState<'grid' | 'list'>(() => {
    const p = (rutasBasePath || '').toLowerCase()
    if (p.includes('/coordinador') || p.includes('/admin') || p.includes('/supervisor')) {
      return 'list'
    }
    return 'grid'
  })
  // Arranca en `true`: la primera pintada es ANTES de que lleguen las rutas, y con
  // `false` la pantalla salia con la lista vacia. Eso hacia creer que no habia rutas
  // cuando solo estaban tardando, y llevaba a crear una que ya existia.
  const [loading, setLoading] = useState(true)
  const [totalRutasServidor, setTotalRutasServidor] = useState<number | null>(null)
  const { showNotification } = useNotification()
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showCrearCreditoModal, setShowCrearCreditoModal] = useState(false)
  const permitido = can('RUTAS_VIEW') || canForPath(rutasBasePath || '/admin/rutas')

  const [formData, setFormData] = useState({
    nombre: '',
    codigo: '',
    zona: '',
    frecuenciaVisita: 'DIARIO',
    estado: 'ACTIVA',
    cobradorId: '',
    supervisorId: '',
    coordinadorId: '',
    descripcion: '',
  })

  // Mocks removed. Data now passed via props.
  // const [cobradores]... removed
  // const [supervisores]... removed

  const [clientesRuta, setClientesRuta] = useState<ClienteSelection[]>([]) // Typed array
  const [clientesDisponibles, setClientesDisponibles] = useState<ClienteSelection[]>([])
  const [loadingClientes, setLoadingClientes] = useState(false)
  const [isAddingCliente, setIsAddingCliente] = useState(false)

  // Las rutas se guardan en estado para poder actualizarlas desde el cliente
  const [rutasList, setRutasList] = useState<Ruta[]>(rutas as Ruta[])

  const displayRutas: Ruta[] = rutasList

  // State for lists with fallback fetching
  const [cobradoresList, setCobradoresList] = useState(cobradores)
  const [supervisoresList, setSupervisoresList] = useState(supervisores)
  const [coordinadoresList, setCoordinadoresList] = useState<
    { id: string; nombre: string; rol?: string }[]
  >([])
  const catalogosRutaCargados = useRef(false)
  const [cargandoCatalogosRuta, setCargandoCatalogosRuta] = useState(false)
  /*
   * Aqui habia un `confirmarEnvioA(destinoId)` con su modal «Seleccionar Caja
   * Principal», y los dos eran inalcanzables: nada llamaba a
   * `setShowSelectPrincipalModal(true)` ni a `setPrincipalOptions(...)`, asi
   * que la lista de cajas destino era siempre `[]`.
   *
   * Tampoco habria funcionado como decia: pedia elegir la caja destino y luego
   * llamaba a `consolidarCaja(cajaRuta.id, undefined, key)` —cuyo segundo
   * parametro es el MONTO, no el destino: `POST
   * /accounting/cajas/:id/consolidar` no recibe destino ninguno— y acto
   * seguido avisaba «Dinero enviado a {destino.nombre}», nombrando una caja
   * que el backend nunca vio.
   *
   * El flujo que si funciona es `handleRecolectarDinero` ->
   * `handleConfirmarRecolectar`, con saldo, monto y clave de idempotencia.
   */
  const [processingTransfer, setProcessingTransfer] = useState(false)
  const [routeForTransfer, setRouteForTransfer] = useState<Ruta | null>(null)
  const showRecolectar = currentUser?.rol === 'SUPER_ADMINISTRADOR' || currentUser?.rol === 'ADMIN'
  const [showRecolectarModal, setShowRecolectarModal] = useState(false)
  const [montoRecolectar, setMontoRecolectar] = useState('') // valor formateado con puntos
  const [saldoDisponibleRecolectar, setSaldoDisponibleRecolectar] = useState<number | null>(null)
  const [cajaRutaIdRecolectar, setCajaRutaIdRecolectar] = useState<string | null>(null)
  const [errorRecolectar, setErrorRecolectar] = useState<string | null>(null)
  // El resumen del dia por ruta: lo que `fetchDailySummaries` mete y las pantallas leen.
  // Antes era `Record<string, any>` en los dos lados, asi que ni lo que se guarda ni lo que
  // se lee se comprobaba contra nada.
  const [dailySummaries, setDailySummaries] = useState<Record<string, ResumenDiarioDeRuta>>({})
  // `true` hasta que el primer lote de resúmenes del día termina (bien o mal).
  // Mientras tanto las cifras operativas son desconocidas y se muestra '…'
  // en vez del `clientesAsignados` del listado, que es OTRA métrica: mostrarlo
  // como "operativos hoy" hacía ver 127 y luego corregir a 105.
  const [resumenDiarioListo, setResumenDiarioListo] = useState(false)

  const recolectarIdempotencyKeyRef = useRef<string | null>(null)

  const fetchDailySummaries = useCallback(async (rutas: Ruta[]) => {
    if (!rutas || rutas.length === 0) {
      setResumenDiarioListo(true)
      return
    }

    const hoyKey = getBogotaDateKey(new Date())
    const newSummaries: Record<string, ResumenDiarioDeRuta> = {}

    try {
      // Ya no se baja el historial de pagos: `daily-visits` trae por crédito el
      // recaudo de hoy, el total pagado y la fecha del último pago, que es todo
      // lo que `buildRutaHoyOperativa` leía de esa lista. Para una sola ruta eran
      // 25 peticiones; aquí se pedían UNA vez para todas, pero igual de grandes.
      const dailyVisitsByRoute = await rutasService.obtenerVisitasDelDiaEnLote(
        rutas.map((ruta) => ruta.id),
        hoyKey,
      )

      await Promise.all(
        rutas.map(async (ruta) => {
          try {
            const dailyVisits = dailyVisitsByRoute[ruta.id]
            if (!dailyVisits) {
              throw new Error('La ruta no fue incluida en la respuesta del lote')
            }

            // Usar helper compartido para construir fuente completa de KPI
            const result = await buildRutaHoyOperativa({
              ruta,
              dailyVisits,
              hoyBogotaKey: hoyKey,
              cobradorId: ruta.cobradorId || '',
            })

            const clientesOperativosHoy = new Set(
              result.visibleItems.map((v) => v.clienteId).filter(Boolean),
            ).size

            newSummaries[ruta.id] = {
              meta: result.stats.meta,
              recaudo: result.stats.recaudo,
              pendiente: result.stats.pendiente,
              eficiencia: result.stats.eficiencia,
              clientesOperativosHoy,
              visitasOperativasHoy: result.visibleItems,
              obligacionesKpiHoy: result.kpiItems,
            }
          } catch (e) {
            console.warn(`Error fetching daily summary for route ${ruta.id}:`, e)
          }
        }),
      )

      setDailySummaries(newSummaries)
    } catch (e) {
      // Sin este catch el fallo era invisible. `obtenerVisitasDelDiaEnLote`
      // pedía `POST /routes/daily-visits/batch`, que NO existía en el backend
      // (404 medido contra el servidor en marcha), así que esta función se
      // cortaba aquí y las tarjetas se quedaban con las cifras del LISTADO
      // (`ruta.metaDelDia`, `ruta.cobranzaDelDia`) mientras el detalle mostraba
      // las operativas: la misma ruta con dos metas según dónde se mirara. El
      // endpoint ya existe; este aviso es para que la próxima vez se vea.
      showNotification(
        'error',
        mensajeDeError(e, 'No se pudo cargar el resumen del día de las rutas.'),
        'Error',
      )
    } finally {
      // También en error: si no, las cifras se quedarían en '…' para siempre.
      // Con el aviso de arriba, el fallback al listado es lo menos malo.
      setResumenDiarioListo(true)
    }
  }, [])

  // Formatea numero con puntos de miles: 200000 -> '200.000'
  const formatInputMonto = (raw: string): string => {
    const numeros = raw.replace(/[^0-9]/g, '')
    if (!numeros) return ''
    return parseInt(numeros, 10).toLocaleString('es-CO')
  }
  // Parsea el valor formateado a numero
  const parseMonto = (formatted: string): number => {
    return parseFloat(formatted.replace(/\./g, '').replace(',', '.')) || 0
  }

  // El id se saca a una variable a proposito. Con `currentUser?.id` dentro del array
  // de dependencias, el compilador de React no ve a traves del `?.` y ensancha la
  // dependencia al objeto completo; al no coincidir con lo escrito, renuncia a
  // optimizar TODO este componente ("Compilation Skipped"). El cuerpo solo usa el id,
  // asi que la dependencia no cambia de significado.
  /*
   * Cuantas rutas se piden de una vez.
   *
   * Eran 100 y esta pantalla pagina en local de nueve en nueve: una empresa con
   * mas de cien rutas veria cien, y el paginador no diria nada. `getAll`
   * devuelve `meta.total`, asi que se puede decir.
   */
  const RUTAS_POR_PETICION = 500

  const currentUserId = currentUser?.id
  const fetchRutas = useCallback(async () => {
    setLoading(true)
    try {
      const isSupervisorPath = (rutasBasePath || '').toLowerCase().includes('/supervisor')
      const response = await routesService.getAll({
        limit: RUTAS_POR_PETICION,
        ...(isSupervisorPath && currentUserId ? { supervisorId: currentUserId } : {}),
      })
      // `getAll` devuelve `PaginatedRoutes`, o sea que `response.data` ya es el arreglo.
      // El segundo desempaquetado (`payload.data`) era de una forma doblemente envuelta
      // que no existe.
      const data = Array.isArray(response?.data) ? response.data : []
      setTotalRutasServidor(response?.meta?.total ?? null)

      // Se acepta la respuesta aunque venga vacía: cero rutas es un resultado
      // válido (un supervisor sin rutas asignadas, o todas dadas de baja).
      // Exigir length > 0 dejaba en pantalla las rutas de la consulta anterior.
      if (Array.isArray(data)) {
        // La lista base viene de routesService.getAll, pero las métricas operativas de HOY
        // se recalculan con obtenerVisitasDelDia y dailySummaries.
        // No se mezcla con saldo de caja porque ahí entran regularizaciones,
        // bases y movimientos contables que no son productividad de HOY.
        setRutasList(data as Ruta[])
      }
    } catch {
      try {
        const offRutas = await offlineStore.getAll<OfflineRuta>('rutas')
        if (offRutas.length > 0) {
          setRutasList(
            offRutas.map(
              (r) =>
                ({
                  id: r.id,
                  nombre: r.nombre,
                  codigo: r.codigo,
                  zona: r.zona || '',
                  estado: r.activa ? 'ACTIVA' : 'INACTIVA',
                  cobrador: '',
                  cobradorId: r.cobradorId || '',
                  supervisorId: r.supervisorId || '',
                  clientesAsignados: 0,
                  clientesNuevos: 0,
                  cobranzaDelDia: 0,
                  metaDelDia: 0,
                }) as Ruta,
            ),
          )
        }
      } catch (error) {
        // Es el respaldo sin conexion: si no hay nada guardado, no hay nada que mostrar.
        // Se avisa solo en desarrollo, que es donde sirve.
        logger.warn('No se pudieron leer las rutas guardadas sin conexion', error)
      }
    } finally {
      // `setLoading(true)` estaba al entrar pero NUNCA se apagaba: con el estado
      // arrancando en `true` eso habria dejado la pantalla cargando para siempre.
      setLoading(false)
    }
  }, [currentUserId, rutasBasePath])

  useEffect(() => {
    void fetchRutas()
  }, [fetchRutas])

  useEffect(() => {
    if (readOnly || !showModal || catalogosRutaCargados.current) return
    let abierto = true
    setCargandoCatalogosRuta(true)
    void Promise.allSettled([
      routesService.getCobradores(),
      routesService.getSupervisores(),
      routesService.getCoordinadores(),
    ]).then(([cobradores, supervisores, coordinadores]) => {
      if (!abierto) return
      setCargandoCatalogosRuta(false)
      if (cobradores.status === 'fulfilled') setCobradoresList(cobradores.value)
      if (supervisores.status === 'fulfilled') setSupervisoresList(supervisores.value)
      if (coordinadores.status === 'fulfilled') setCoordinadoresList(coordinadores.value)
      catalogosRutaCargados.current = [cobradores, supervisores, coordinadores]
        .every((catalogo) => catalogo.status === 'fulfilled')
      if (!catalogosRutaCargados.current) {
        showNotification('error', 'No se pudieron cargar todas las opciones de asignación.', 'Error')
      }
    })
    return () => { abierto = false }
  }, [readOnly, showModal, showNotification])

  // Tiempo real: rutas o clientes actualizados
  useRealtimeData(
    ['rutas_actualizadas', 'clientes_actualizados', 'dashboards_actualizados'],
    fetchRutas,
  )
  usePageFocusRefresh(fetchRutas)

  useEffect(() => {
    if (rutasList.length > 0) {
      fetchDailySummaries(rutasList)
    }
  }, [rutasList, fetchDailySummaries])

  const [clienteSearch, setClienteSearch] = useState('')
  const [clienteAMover, setClienteAMover] = useState<string | null>(null)
  const [rutaDestinoId, setRutaDestinoId] = useState('')
  // Numero de la ultima busqueda de clientes disponibles en vuelo.
  const busquedaClientesPeticionRef = useRef(0)
  // Mapa de prestamoId -> rutaId destino para mover créditos individualmente
  const [rutaDestinoMap, setRutaDestinoMap] = useState<Record<string, string>>({})

  const loadClientesRuta = useCallback(async (rutaId: string) => {
    const rutaDetalle = await routesService.getById(rutaId)
    setClientesRuta(mapAsignacionesToClientesRuta(rutaDetalle.asignaciones || []))
  }, [])

  // Efecto para buscar clientes disponibles
  useEffect(() => {
    if (!isAddingCliente) {
      setClientesDisponibles([])
      return
    }

    /*
     * El clearTimeout cancela la espera, no la peticion ya en vuelo: una
     * busqueda anterior lenta puede llegar despues y pisar la nueva.
     * Solo la ultima respuesta manda.
     */
    const peticion = ++busquedaClientesPeticionRef.current
    const searchTimer = setTimeout(async () => {
      setLoadingClientes(true)
      try {
        // Si no hay búsqueda, traemos los más recientes (omitiendo el filtro search)
        const results = await clientesService.obtenerTodos({
          search: clienteSearch.length >= 1 ? clienteSearch : undefined,
        })
        if (peticion !== busquedaClientesPeticionRef.current) return

        setClientesDisponibles(
          results.map((c) => ({
            id: c.id,
            nombre: `${c.nombres} ${c.apellidos}`,
            codigo: c.dni,
            direccion: c.direccion || '',
            deuda: c.montoTotal || 0,
          })),
        )
      } catch (error) {
        if (peticion !== busquedaClientesPeticionRef.current) return
        console.error('Error buscando clientes:', error)
      } finally {
        if (peticion === busquedaClientesPeticionRef.current) setLoadingClientes(false)
      }
    }, 300) // Un poco más rápido

    return () => clearTimeout(searchTimer)
  }, [clienteSearch, isAddingCliente])

  const handleCreateClick = () => {
    if (!puedeCrear) return
    setEditingId(null)
    setFormData({
      nombre: '',
      codigo: '',
      zona: '',
      frecuenciaVisita: 'DIARIO',
      estado: 'ACTIVA',
      cobradorId: '',
      supervisorId: '',
      coordinadorId: '',
      descripcion: '',
    })
    setShowModal(true)
  }

  const handleEditClick = async (ruta: Ruta) => {
    if (!puedeEditar) return
    setEditingId(ruta.id)
    setFormData({
      nombre: ruta.nombre,
      codigo: ruta.codigo,
      zona: ruta.zona || '',
      frecuenciaVisita: ruta.frecuenciaVisita || 'DIARIO',
      estado: ruta.estado || 'ACTIVA',
      cobradorId: ruta.cobradorId || '',
      supervisorId: ruta.supervisorId || '',
      coordinadorId: ruta.coordinadorId || '',
      descripcion: ruta.descripcion || '',
    })

    // Cargar clientes de la ruta
    try {
      await loadClientesRuta(ruta.id)
    } catch (error) {
      console.error('Error cargando clientes de la ruta:', error)
      setClientesRuta([])
    }

    setShowModal(true)
  }

  const handleInputChange = (
    e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
  }

  /**
   * Lo mismo que `handleInputChange`, pero por nombre y valor.
   *
   * El `Selector` propio devuelve el valor, no un evento del DOM. Fabricar un
   * evento falso para reusar el manejador de arriba seria mentirle al tipo;
   * esto es la misma linea sin el disfraz.
   */
  const cambiarCampo = (nombre: string, valor: string) => {
    setFormData((prev) => ({ ...prev, [nombre]: valor }))
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()

    try {
      if (editingId) {
        await routesService.update(editingId, {
          nombre: formData.nombre,
          codigo: formData.codigo,
          zona: formData.zona,
          cobradorId: formData.cobradorId,
          supervisorId: formData.supervisorId || undefined,
          coordinadorId: formData.coordinadorId || undefined,
          descripcion: formData.descripcion,
          activa: formData.estado === 'ACTIVA',
        })
        showNotification('success', 'Ruta actualizada correctamente', 'Éxito')
      } else {
        await routesService.create({
          nombre: formData.nombre,
          codigo: formData.codigo,
          zona: formData.zona,
          cobradorId: formData.cobradorId,
          supervisorId: formData.supervisorId || undefined,
          coordinadorId: formData.coordinadorId || undefined,
          descripcion: formData.descripcion,
        })
        showNotification('success', 'Ruta creada correctamente', 'Éxito')
      }

      setShowModal(false)

      // Refrescar la lista en el cliente para que la UI se actualice de inmediato
      try {
        await fetchRutas()
      } catch {
        /* Error refreshing routes */
      }
    } catch (error) {
      // `mensajeDeError` ya une la lista de campos del ValidationPipe, asi que el
      // `Array.isArray(...)` de aqui sobraba.
      const errorMessage = mensajeDeError(error, 'No se pudo guardar la ruta')
      showNotification('error', errorMessage, 'Error')
    }
  }

  const handleToggleEstado = async (id: string) => {
    try {
      await routesService.toggleActive(id)

      // Refrescar el estado local desde el backend
      try {
        await fetchRutas()
      } catch {
        /* Error al recargar las rutas */
      }

      showNotification('success', 'Estado de la ruta actualizado', 'Éxito')
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo cambiar el estado'), 'Error')
    }
  }
  const handleRecolectarDinero = async (ruta: Ruta) => {
    recolectarIdempotencyKeyRef.current = null
    setErrorRecolectar(null)
    setMontoRecolectar('')
    setSaldoDisponibleRecolectar(null)
    setCajaRutaIdRecolectar(null)
    setRouteForTransfer(ruta)
    setShowRecolectarModal(true)
    // Cargar saldo y buscar caja de la ruta en paralelo
    try {
      const [saldoResp, cajasResp] = await Promise.all([
        obtenerSaldoDisponibleRuta(ruta.id),
        getCajas(),
      ])
      const saldo = saldoResp?.saldoCaja ?? saldoResp?.saldoDisponible ?? 0
      setSaldoDisponibleRecolectar(saldo)
      const cajaIdBackend = saldoResp?.cajaId as string | undefined
      const cajaRuta = cajaIdBackend
        ? cajasResp.find((c) => c.id === cajaIdBackend)
        : cajasResp.find((c) => c.rutaId === ruta.id)
      setCajaRutaIdRecolectar(cajaRuta?.id || null)
    } catch (e) {
      console.error('Error cargando saldo:', e)
      setErrorRecolectar(mensajeDeError(e, 'No se pudo cargar el saldo de la ruta'))
    }
  }

  const handleConfirmarRecolectar = async () => {
    if (processingTransfer) return

    const monto = parseMonto(montoRecolectar)
    if (!monto || monto <= 0) {
      setErrorRecolectar('Ingresa un monto valido')
      return
    }
    if (saldoDisponibleRecolectar !== null && monto > saldoDisponibleRecolectar) {
      setErrorRecolectar(
        `El monto supera el saldo disponible (${formatCurrency(saldoDisponibleRecolectar)})`,
      )
      return
    }
    if (!cajaRutaIdRecolectar) {
      setErrorRecolectar('No se encontro la caja de la ruta')
      return
    }
    setProcessingTransfer(true)
    setErrorRecolectar(null)
    try {
      const idempotencyKey =
        recolectarIdempotencyKeyRef.current ?? buildRecolectarIdempotencyKey(cajaRutaIdRecolectar)

      recolectarIdempotencyKeyRef.current = idempotencyKey

      const result = await consolidarCaja(cajaRutaIdRecolectar, monto, idempotencyKey)
      setShowRecolectarModal(false)
      recolectarIdempotencyKeyRef.current = null

      if (result?.idempotente) {
        showNotification(
          'info',
          'Esta recolección ya había sido procesada previamente.',
          'Recolección Idempotente',
        )
      } else {
        showNotification(
          'success',
          `Se recolectaron ${formatCurrency(monto)} de la ruta hacia Caja de Oficina`,
          'Recoleccion exitosa',
        )
      }

      await fetchRutas()
    } catch (e) {
      setErrorRecolectar(mensajeDeError(e, 'No se pudo recolectar. Intenta de nuevo.'))
    } finally {
      setProcessingTransfer(false)
    }
  }
  const handleMoveCliente = async (clienteId: string) => {
    if (!editingId || !rutaDestinoId) return

    try {
      await routesService.moveClient(clienteId, editingId, rutaDestinoId)
      showNotification('success', 'Cliente movido exitosamente', 'Éxito')

      setClientesRuta((prev) => prev.filter((c) => c.id !== clienteId))
      setClienteAMover(null)
      setRutaDestinoId('')

      try {
        await fetchRutas()
      } catch (error) {
        // El refresco es secundario: la accion ya se hizo.
        // Se avisa solo en desarrollo, que es donde sirve.
        logger.warn('Fallo el refresco del listado de rutas', error)
      }
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo mover el cliente'), 'Error')
    }
  }

  const handleMoveLoan = async (prestamoId: string) => {
    const toRutaId = rutaDestinoMap[prestamoId]
    if (!toRutaId) return
    try {
      await routesService.moveLoan(prestamoId, toRutaId)
      showNotification('success', 'Crédito asignado a la ruta correctamente', 'Éxito')
      setRutaDestinoMap((prev) => {
        const n = { ...prev }
        delete n[prestamoId]
        return n
      })
      if (editingId) {
        await loadClientesRuta(editingId)
      }
      await fetchRutas()
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo mover el crédito'), 'Error')
    }
  }

  /** Que cliente se esta asignando a la ruta ahora mismo, si alguno. */
  const [asignandoClienteId, setAsignandoClienteId] = useState<string | null>(null)

  const confirmAddCliente = async (cliente: ClienteSelection) => {
    if (!editingId || !formData.cobradorId) {
      showNotification('warning', 'Seleccione un cobrador para la ruta primero', 'Atención')
      return
    }
    // Asignar son tres viajes al servidor seguidos; sin esto la lista se
    // quedaba quieta y se podia pulsar otro cliente encima.
    if (asignandoClienteId) return

    setAsignandoClienteId(cliente.id)
    try {
      await routesService.assignClient(editingId, cliente.id, formData.cobradorId)
      showNotification('success', `Cliente ${cliente.nombre} asignado a la ruta`, 'Éxito')

      await loadClientesRuta(editingId)
      setIsAddingCliente(false)
      setClienteSearch('')

      try {
        await fetchRutas()
      } catch (error) {
        // El refresco es secundario: la accion ya se hizo.
        // Se avisa solo en desarrollo, que es donde sirve.
        logger.warn('Fallo el refresco del listado de rutas', error)
      }
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo asignar el cliente'), 'Error')
    } finally {
      setAsignandoClienteId(null)
    }
  }
  const [activeTab, setActiveTab] = useState<'info' | 'clientes'>('info')

  // PAGINACIÓN
  const [currentPage, setCurrentPage] = useState(1)
  const itemsPerPage = 9

  // ... (Rest of code)

  const rutasFiltradas = displayRutas.filter((ruta) => {
    const cumpleEstado =
      estadoFiltro === 'TODAS'
        ? true
        : estadoFiltro === FILTRO_PENDIENTE_ACTIVACION
          ? estaPendienteDeActivacion(ruta)
          : ruta.estado === estadoFiltro
    const cumpleBusqueda = coincideConBusqueda(
      [ruta.nombre, ruta.codigo, ruta.cobrador],
      busqueda,
    )

    return cumpleEstado && cumpleBusqueda
  })

  // Lógica de Paginación
  const indexOfLastItem = currentPage * itemsPerPage
  const indexOfFirstItem = indexOfLastItem - itemsPerPage
  const currentRutas = rutasFiltradas.slice(indexOfFirstItem, indexOfLastItem)
  const totalPages = Math.ceil(rutasFiltradas.length / itemsPerPage)

  // Reiniciar la página al filtrar
  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(1)
    }
  }, [currentPage, totalPages])

  // Forzar la vista de lista para Coordinador, Admin y Supervisor
  useEffect(() => {
    const shouldForceList =
      rutasBasePath.includes('/coordinador') ||
      rutasBasePath.includes('/admin') ||
      rutasBasePath.includes('/supervisor')

    if (shouldForceList && vista !== 'list') {
      setVista('list')
    }
  }, [rutasBasePath, vista])

  const esDiaNoLaboral = esDomingoBogota()
  // Mientras el primer lote de resúmenes del día no llega, las cifras
  // operativas son desconocidas: se pinta '…' en vez de inventar un número.
  const resumenDiarioPendiente = !resumenDiarioListo && rutasList.length > 0
  const rutasActivas = displayRutas.filter((ruta) => ruta.estado === 'ACTIVA').length
  const rutasOperativasHoy = esDiaNoLaboral
    ? 0
    : displayRutas.filter((ruta) => {
        const clientesOperativos = Number(
          dailySummaries[ruta.id]?.clientesOperativosHoy ?? ruta.clientesAsignados ?? 0,
        )

        return ruta.estado === 'ACTIVA' && clientesOperativos > 0
      }).length
  const rutasPendientes = displayRutas.filter(estaPendienteDeActivacion).length
  const totalClientes = displayRutas.reduce(
    (acc, curr) => acc + Number(curr.clientesAsignados ?? 0),
    0,
  )

  const { objetivoTotalShown, porcentajeAvance } = useMemo(() => {
    if (esDiaNoLaboral) {
      return {
        objetivoTotalShown: 0,
        porcentajeAvance: 0,
      }
    }

    const rutasOperativas = (Array.isArray(displayRutas) ? displayRutas : []).filter((r) => {
      if (!r || r.estado !== 'ACTIVA') return false

      const clientesOperativos = Number(
        dailySummaries[r.id]?.clientesOperativosHoy ?? r.clientesAsignados ?? 0,
      )

      return clientesOperativos > 0
    })

    const objetivoTotal = rutasOperativas.reduce((acc, curr) => {
      const summary = dailySummaries[curr.id]
      const meta = summary ? Number(summary.meta ?? 0) : Number(curr?.metaDelDia ?? 0)
      if (meta <= 0) return acc
      return acc + meta
    }, 0)

    const recTotal = rutasOperativas.reduce((acc, curr) => {
      const summary = dailySummaries[curr.id]
      const recaudo = summary ? Number(summary.recaudo ?? 0) : Number(curr?.cobranzaDelDia ?? 0)
      return acc + recaudo
    }, 0)

    return {
      objetivoTotalShown: objetivoTotal,
      porcentajeAvance: objetivoTotal > 0 ? Math.min(100, (recTotal / objetivoTotal) * 100) : 0,
    }
  }, [displayRutas, esDiaNoLaboral, dailySummaries])

  const getRecaudoOperativoRuta = useCallback(
    (ruta: Ruta) => {
      if (esDiaNoLaboral) return 0
      const summary = dailySummaries[ruta.id]
      return summary ? Number(summary.recaudo ?? 0) : Number(ruta?.cobranzaDelDia ?? 0)
    },
    [esDiaNoLaboral, dailySummaries],
  )

  const getMetaOperativoRuta = useCallback(
    (ruta: Ruta) => {
      if (esDiaNoLaboral) return 0

      const summary = dailySummaries[ruta.id]
      return summary ? Number(summary.meta ?? 0) : Number(ruta?.metaDelDia ?? 0)
    },
    [dailySummaries, esDiaNoLaboral],
  )

  const getClientesOperativosRuta = useCallback(
    (ruta: Ruta): number | null => {
      if (esDiaNoLaboral) return 0

      const summary = dailySummaries[ruta.id]
      if (summary) return Number(summary.clientesOperativosHoy ?? 0)
      // Sin resumen todavía: el dato correcto es desconocido (`null` → '…').
      // `clientesAsignados` es OTRA métrica — usarlo aquí mostraba 127 y
      // luego corregía a 105 cuando llegaba el resumen real.
      if (resumenDiarioPendiente) return null
      return Number(ruta?.clientesAsignados ?? 0)
    },
    [dailySummaries, esDiaNoLaboral, resumenDiarioPendiente],
  )

  const getAvanceOperativoRuta = useCallback(
    (ruta: Ruta) => {
      /*
       * Sin techo: esta cifra se IMPRIME en tres sitios con `.toFixed(1)}%`,
       * no solo pinta la barra, y `Math.min(100, ...)` dejaba una ruta por
       * encima de su meta igual que una justa. Las barras se recortan con
       * `anchoDeBarraDeEficiencia`.
       */
      return (
        eficienciaDeLaJornada({
          recaudo: getRecaudoOperativoRuta(ruta),
          meta: getMetaOperativoRuta(ruta),
        }) ?? 0
      )
    },
    [getRecaudoOperativoRuta, getMetaOperativoRuta],
  )

  /*
   * El color del riesgo operativo sale de `lib/display-labels`.
   *
   * Aqui estaba la misma escala de cinco valores con los tonos un paso mas
   * claros -`bg-emerald-50 text-emerald-700` contra el
   * `bg-emerald-100 text-emerald-800` del resto-, asi que la MISMA ruta se
   * veia de un color en esta pantalla y de otro en la siguiente. La cadena
   * vacia sigue devolviendo `hidden`: quien llama cuenta con eso para no
   * pintar el distintivo cuando no hay dato.
   */
  const getRiesgoColor = (riesgo: string) =>
    riesgo ? riesgoBadgeClasses(riesgo) : 'hidden'

  if (!permitido) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 font-bold border border-slate-200">
            <Route className="h-3.5 w-3.5" />
            <span>Acceso no autorizado</span>
          </div>
          <p className="mt-4 text-slate-500 font-medium">No tienes permisos para ver Rutas.</p>
        </div>
      </div>
    )
  }

  // Despues del guard de permisos: quien no puede ver las rutas tampoco debe ver su
  // esqueleto. Antes aqui no habia nada y la lista salia vacia mientras cargaba.
  if (loading && rutasList.length === 0) {
    return (
      <div className="p-4 sm:p-6">
        <SkeletonTablero />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Fondo Arquitectónico */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-primary opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 px-6 md:px-8 py-8 space-y-8">
        {/* Header Standard */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 tracking-wide font-bold border border-slate-200 mb-2">
              <Route className="h-3.5 w-3.5" />
              <span>Gestión de Territorios</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Rutas y </span>
              <span className="text-orange-500">Cobradores</span>
            </h1>
            <p className="text-slate-500 mt-1 font-medium text-sm max-w-2xl">
              Administra la asignación geográfica de clientes y monitorea el rendimiento de cada
              zona operativa.
            </p>
          </div>
          <div className="flex gap-4">
            {!readOnly && currentUser?.rol !== 'COBRADOR' && puedeCrear && (
              <button
                onClick={handleCreateClick}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-white border border-slate-300 text-slate-700 rounded-xl hover:border-slate-400 hover:bg-slate-50 transition-all duration-200 shadow-sm font-bold text-sm group"
              >
                <Plus className="w-4 h-4 text-slate-500 group-hover:text-slate-900 transition-colors" />
                <span>Nueva Ruta</span>
              </button>
            )}
            {!readOnly && currentUser?.rol !== 'COBRADOR' && (
              <Tooltip texto={esDiaNoLaboral
                    ? 'Domingo no laborable: creación operativa deshabilitada'
                    : 'Crear crédito'}><button
                onClick={() => setShowCrearCreditoModal(true)}
                disabled={esDiaNoLaboral}
                className={cn(
                  'inline-flex items-center gap-2 px-6 py-2.5 rounded-xl transition-all duration-200 shadow-sm font-bold text-sm group',
                  esDiaNoLaboral
                    ? 'cursor-not-allowed bg-slate-200 text-slate-500'
                    : 'bg-accion text-white hover:bg-accion-fuerte',
                )}
              >
                <Plus className="w-4 h-4" />
                <span>Crear Crédito</span>
              </button></Tooltip>
            )}
          </div>
        </div>

        <div className="space-y-8">
          {/* Tarjetas de Resumen (Stats) */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            {[
              {
                label: 'Rutas habilitadas',
                value: rutasActivas,
                sub: 'Habilitadas en sistema',
                icon: MapPin,
                color: 'text-slate-900',
                subColor: 'text-slate-500',
                iconColor: 'text-emerald-600',
                bgIcon: 'bg-emerald-50',
              },
              {
                label: 'Operativas hoy',
                value: resumenDiarioPendiente ? '…' : rutasOperativasHoy,
                sub: esDiaNoLaboral ? 'Domingo no laborable' : `De ${rutasActivas} habilitadas`,
                icon: Clock,
                color: 'text-slate-900',
                subColor: esDiaNoLaboral ? 'text-amber-600' : 'text-emerald-600',
                iconColor: esDiaNoLaboral ? 'text-amber-600' : 'text-blue-600',
                bgIcon: esDiaNoLaboral ? 'bg-amber-50' : 'bg-blue-50',
              },
              {
                label: 'Avance Cobranza',
                value: resumenDiarioPendiente ? '…' : `${porcentajeAvance.toFixed(1)}%`,
                sub: `Objetivo: ${formatCurrency(objetivoTotalShown)}`,
                icon: TrendingUp,
                color: 'text-slate-900',
                subColor: 'text-slate-500',
                iconColor: 'text-indigo-600',
                bgIcon: 'bg-indigo-50',
              },
              {
                label: 'Clientes Asignados',
                value: totalClientes,
                sub: `En ${rutasActivas} habilitadas`,
                icon: Users,
                color: 'text-slate-900',
                subColor: 'text-slate-500',
                iconColor: 'text-blue-600',
                bgIcon: 'bg-blue-50',
              },
            ].map((stat, i) => (
              <div
                key={i}
                className="bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group"
              >
                <div className="flex justify-between items-start mb-4">
                  <div className={`p-3 rounded-xl transition-colors ${stat.bgIcon}`}>
                    <stat.icon className={`h-6 w-6 ${stat.iconColor}`} />
                  </div>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    {stat.label}
                  </p>
                  <h3 className={`text-3xl font-bold ${stat.color} tracking-tight`}>
                    {stat.value}
                  </h3>
                </div>
                <div
                  className={`mt-4 text-xs font-medium ${stat.subColor} flex items-center gap-1.5`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  {stat.sub}
                </div>
              </div>
            ))}
          </div>

          {/* Filtros y Búsqueda */}
          <div className="flex flex-col md:flex-row gap-6 bg-white/80 backdrop-blur-sm p-4 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
            <div className="w-full min-w-0 md:flex-1 buscador-3d">
              <Buscador relieve
                etiqueta="Buscar por nombre, código o cobrador..."
                valor={busqueda} cambiar={setBusqueda}
                buscando={loading}
                opciones={rutasList.flatMap(r => [r.nombre, r.codigo, r.cobrador])}
              />
            </div>
            <div className="flex gap-2 overflow-x-auto pb-2 md:pb-0 scrollbar-hide">
              {(['TODAS', 'PENDIENTE_ACTIVACION', 'ACTIVA', 'INACTIVA'] as const).map((estado) => {
                const count = estado === FILTRO_PENDIENTE_ACTIVACION ? rutasPendientes : null
                const label =
                  estado === 'TODAS'
                    ? 'Todas'
                    : estado === 'PENDIENTE_ACTIVACION'
                      ? 'Pendientes'
                      : estado === 'ACTIVA'
                        ? 'Habilitadas'
                        : estado === 'INACTIVA'
                          ? 'Inhabilitadas'
                          : getEstadoSistemaLabel(estado)

                return (
                  <button
                    key={estado}
                    onClick={() => setEstadoFiltro(estado)}
                    className={cn(
                      'px-6 py-2.5 rounded-xl text-sm font-bold transition-all whitespace-nowrap flex items-center gap-2',
                      estadoFiltro === estado
                        ? 'bg-primary text-white shadow-lg shadow-primary/20'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200',
                    )}
                  >
                    {label}
                    {count !== null && count > 0 && (
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-xs font-bold',
                          estadoFiltro === estado
                            ? 'bg-orange-500 text-white'
                            : 'bg-orange-100 text-orange-600',
                        )}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>

            {!rutasBasePath.includes('/coordinador') && !rutasBasePath.includes('/admin') && (
              <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
                <button aria-label="Ver como cuadrícula"
                  onClick={() => setVista('grid')}
                  className={cn(
                    'p-2.5 rounded-lg transition-all',
                    vista === 'grid'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-400 hover:text-slate-600',
                  )}
                >
                  <LayoutGrid className="h-5 w-5" />
                </button>
                <button aria-label="Ver como lista"
                  onClick={() => setVista('list')}
                  className={cn(
                    'p-2.5 rounded-lg transition-all',
                    vista === 'list'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-400 hover:text-slate-600',
                  )}
                >
                  <List className="h-5 w-5" />
                </button>
              </div>
            )}
          </div>

          {/* Contenido Principal */}
          {vista === 'grid' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-8">
              {currentRutas.map((ruta) => (
                <div
                  key={ruta.id}
                  className={cn(
                    'group bg-white/80 backdrop-blur-sm rounded-2xl border shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] hover:-translate-y-1 transition-all duration-300 overflow-hidden flex flex-col',
                    ruta.nivelRiesgo === 'ALTO_RIESGO'
                      ? 'border-rose-200 shadow-rose-100'
                      : ruta.nivelRiesgo === 'RIESGO_MODERADO'
                        ? 'border-amber-200 shadow-amber-100'
                        : ruta.nivelRiesgo === 'PRECAUCION'
                          ? 'border-yellow-200 shadow-yellow-100'
                          : ruta.nivelRiesgo === 'LEVE_RETRASO'
                            ? 'border-blue-200 shadow-blue-100'
                            : ruta.nivelRiesgo === 'PELIGRO_MINIMO'
                              ? 'border-emerald-200 shadow-emerald-100'
                              : 'border-slate-200',
                  )}
                >
                  <div className="p-8 flex-1 space-y-6">
                    <div className="flex justify-between items-start">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-slate-100 text-xs font-bold text-slate-600 tracking-wide border border-slate-200">
                            {ruta.codigo}
                          </span>
                          {ruta.clientesNuevos > 0 && (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-blue-50 text-xs font-bold text-blue-700 tracking-wide border border-blue-200">
                              +{ruta.clientesNuevos} nuevos
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-3">
                          <h3 className="text-xl font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
                            {ruta.nombre}
                          </h3>
                          {ruta.tieneCierrePendiente && (
                            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-1 text-xs font-bold text-red-700">
                              {ruta.totalCierresPendientes === 1
                                ? 'Pendiente de cierre'
                                : `${ruta.totalCierresPendientes} jornadas pendientes`}
                            </span>
                          )}
                        </div>
                      </div>
                      <div
                        className={cn(
                          'px-3 py-1 rounded-full text-xs font-bold border',
                          ruta.estado === 'ACTIVA'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200',
                        )}
                      >
                        {getEstadoSistemaLabel(ruta.estado)}
                      </div>
                      {/* Habilitada y sin salir a operar son dos cosas distintas, asi
                          que van en dos chips y no en uno. Antes el estado tenia una
                          rama naranja para 'PENDIENTE_ACTIVACION', un valor que el
                          backend nunca manda. */}
                      {estaPendienteDeActivacion(ruta) && (
                        <div className="ml-2 px-3 py-1 rounded-full text-xs font-bold border bg-orange-50 text-orange-700 border-orange-200">
                          Sin activar hoy
                        </div>
                      )}
                      {ruta.nivelRiesgo && (
                        <div
                          className={cn(
                            'px-3 py-1 rounded-full text-[10px] font-bold border uppercase ml-2',
                            getRiesgoColor(ruta.nivelRiesgo),
                          )}
                        >
                          {riesgoOperativoLabel(ruta.nivelRiesgo)}
                        </div>
                      )}
                    </div>

                    <div className="space-y-4 pt-2">
                      <div className="flex items-center gap-4 group/item">
                        <div className="shrink-0 p-2 bg-slate-50 rounded-lg text-slate-400 group-hover/item:bg-blue-50 group-hover/item:text-blue-600 transition-colors">
                          <User className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                            Cobrador
                          </p>
                          <p className="font-bold text-slate-900">{ruta.cobrador}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 group/item">
                        <div className="shrink-0 p-2 bg-slate-50 rounded-lg text-slate-400 group-hover/item:bg-blue-50 group-hover/item:text-blue-600 transition-colors">
                          <Users className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                            Clientes operativos hoy
                          </p>
                          <p className="font-bold text-slate-900">
                            {getClientesOperativosRuta(ruta) ?? '…'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 group/item">
                        <div className="shrink-0 p-2 bg-slate-50 rounded-lg text-slate-400 group-hover/item:bg-blue-50 group-hover/item:text-blue-600 transition-colors">
                          <Clock className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                            Frecuencia
                          </p>
                          <p className="font-bold text-slate-900">{ruta.frecuenciaVisita}</p>
                        </div>
                      </div>
                    </div>

                    {/* Barra de progreso de objetivo diario */}
                    {ruta.estado === 'ACTIVA' && (
                      <div className="pt-6 border-t border-slate-100">
                        <div className="flex justify-between items-end mb-2">
                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1">
                              Recaudo Diario
                            </p>
                            <p className="font-bold text-slate-900">
                              {formatCurrency(getRecaudoOperativoRuta(ruta))}
                            </p>
                            {Number(ruta.recaudoRegularizadoHoy || 0) > 0 && (
                              <p className="mt-0.5 text-[10px] font-bold text-amber-600">
                                Regularizado hoy:{' '}
                                {formatCurrency(Number(ruta.recaudoRegularizadoHoy || 0))}
                              </p>
                            )}
                          </div>
                          <span className="text-sm font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
                            {getAvanceOperativoRuta(ruta).toFixed(1)}%
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                          <div
                            className="bg-slate-900 h-2 rounded-full transition-all duration-1000 ease-out"
                            style={{
                              width: `${anchoDeBarraDeEficiencia(getAvanceOperativoRuta(ruta))}%`,
                            }}
                          ></div>
                        </div>
                        <p className="text-xs text-right text-slate-400 mt-2 font-medium">
                          Objetivo: {formatCurrency(getMetaOperativoRuta(ruta))}
                        </p>
                      </div>
                    )}
                  </div>

                  <div
                    className="p-4 bg-slate-50/50 border-t border-slate-100 group-hover:bg-blue-50/30 transition-colors"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex justify-between items-center gap-3">
                      <span className="text-xs text-slate-400 font-bold">ID: {ruta.id}</span>

                      <div className="flex items-center gap-2">
                        {/* Botones de acción (siempre visibles) */}
                        <div className="flex items-center gap-1">
                          {!readOnly && (
                            <Tooltip texto="Editar">
                              <button aria-label="Editar"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleEditClick(ruta)
                                }}
                                className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-all"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            </Tooltip>
                          )}
                          {!readOnly && (
                            <Tooltip texto={ruta.estado === 'ACTIVA' ? 'Inhabilitar ruta' : 'Habilitar ruta'}><button
                              aria-label={ruta.estado === 'ACTIVA' ? 'Inhabilitar ruta' : 'Habilitar ruta'}
                              onClick={(e) => {
                                e.stopPropagation()
                                handleToggleEstado(ruta.id)
                              }}
                              className={cn(
                                'p-2 rounded-lg transition-all',
                                ruta.estado === 'ACTIVA'
                                  ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                                  : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50',
                              )}
                            >
                              {ruta.estado === 'ACTIVA' ? (
                                <Trash2 className="h-4 w-4" />
                              ) : (
                                <CheckCircle2 className="h-4 w-4" />
                              )}
                            </button></Tooltip>
                          )}
                          <Link
                            href={`${rutasBasePath}/${ruta.id}`}
                            className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                            title="Ver detalle"
                            onClick={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              router.push(`${rutasBasePath}/${ruta.id}`)
                            }}
                          >
                            <Eye className="h-4 w-4" />
                          </Link>
                          {showRecolectar && (
                            <Tooltip texto="Recolectar Dinero">
                              <button aria-label="Recolectar dinero"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleRecolectarDinero(ruta)
                                }}
                                disabled={processingTransfer}
                                className="p-2 text-white bg-accion hover:bg-accion-fuerte rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-accion/30"
                              >
                                <Wallet className="h-4 w-4" />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}

              {/* Card para añadir nueva ruta */}
              {!readOnly && (
                <button
                  onClick={handleCreateClick}
                  className="group flex flex-col items-center justify-center p-8 rounded-2xl border-2 border-dashed border-slate-300 hover:border-slate-900 hover:bg-slate-50 transition-all duration-300 min-h-[400px]"
                >
                  <div className="shrink-0 p-6 rounded-full bg-slate-100 group-hover:bg-white group-hover:shadow-md transition-all mb-6 duration-300 border border-slate-200">
                    <Plus className="h-8 w-8 text-slate-400 group-hover:text-slate-900" />
                  </div>
                  <h3 className="text-xl font-bold text-slate-900">Crear nueva ruta</h3>
                  <p className="text-sm text-slate-500 mt-3 text-center max-w-[200px] leading-relaxed font-medium">
                    Define un nuevo territorio y asigna un cobrador responsable.
                  </p>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Tabla - Desktop */}
              <div className="hidden md:block bg-white/80 backdrop-blur-sm rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-200 overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-500">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-200">
                      <tr>
                        <th className="px-6 py-4 font-bold tracking-wider">Ruta / Código</th>
                        <th className="px-6 py-4 font-bold tracking-wider">Estado</th>
                        <th className="px-6 py-4 font-bold tracking-wider">Cobrador</th>
                        <th className="px-6 py-4 font-bold tracking-wider">
                          Clientes operativos hoy
                        </th>
                        <th className="px-6 py-4 font-bold tracking-wider">Avance Diario</th>
                        <th className="px-6 py-4 font-bold tracking-wider text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {currentRutas.map((ruta) => (
                        <tr
                          key={ruta.id}
                          onClick={() => router.push(`${rutasBasePath}/${ruta.id}`)}
                          className="hover:bg-slate-50/50 transition-colors group cursor-pointer"
                        >
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-xl bg-blue-50 text-primary flex items-center justify-center border border-blue-100">
                                <Route className="w-5 h-5" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <div className="font-bold text-slate-900">
                                    {String(ruta.nombre || 'Ruta sin nombre')}
                                  </div>
                                  {ruta.tieneCierrePendiente && (
                                    <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-1 text-xs font-bold text-red-700">
                                      {ruta.totalCierresPendientes === 1
                                        ? 'Pendiente de cierre'
                                        : `${ruta.totalCierresPendientes} jornadas pendientes`}
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-500">
                                  {String(ruta.codigo || 'S/C')}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <span
                              className={cn(
                                'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border',
                                ruta.estado === 'ACTIVA'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                                  : 'bg-slate-50 text-slate-600 border-slate-100',
                              )}
                            >
                              {getEstadoSistemaLabel(ruta.estado)}
                            </span>
                            {ruta.nivelRiesgo && (
                              <span
                                className={cn(
                                  'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ml-2 lowercase first-letter:uppercase',
                                  getRiesgoColor(ruta.nivelRiesgo),
                                )}
                              >
                                {riesgoOperativoLabel(ruta.nivelRiesgo)}
                              </span>
                            )}
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-2">
                              <div className="w-6 h-6 rounded-full bg-slate-100 flex items-center justify-center text-xs font-bold text-slate-600 border border-slate-200">
                                {ruta.cobrador.charAt(0)}
                              </div>
                              <span className="text-slate-700 font-medium">{ruta.cobrador}</span>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-1.5 text-slate-600 font-medium">
                              <Users className="w-4 h-4 text-slate-400" />
                              <span>{getClientesOperativosRuta(ruta) ?? '…'}</span>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            {ruta.estado === 'ACTIVA' ? (
                              <div className="w-32 space-y-1">
                                <div className="flex justify-between text-xs">
                                  <span className="font-bold text-primary">
                                    {getAvanceOperativoRuta(ruta).toFixed(1)}%
                                  </span>
                                  <span className="text-slate-500 font-medium">
                                    {formatCurrency(getRecaudoOperativoRuta(ruta))}
                                  </span>
                                </div>
                                {Number(ruta.recaudoRegularizadoHoy || 0) > 0 && (
                                  <div className="text-[10px] font-bold text-amber-600">
                                    Regularizado hoy:{' '}
                                    {formatCurrency(Number(ruta.recaudoRegularizadoHoy || 0))}
                                  </div>
                                )}
                                <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden border border-slate-200">
                                  <div
                                    className="bg-slate-900 h-1.5 rounded-full"
                                    style={{ width: `${anchoDeBarraDeEficiencia(getAvanceOperativoRuta(ruta))}%` }}
                                  ></div>
                                </div>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400 font-medium">-</span>
                            )}
                          </td>
                          <td className="px-6 py-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Tooltip texto="Ver detalle">
                                <button aria-label="Ver detalle"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    router.push(`${rutasBasePath}/${ruta.id}`)
                                  }}
                                  className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                              </Tooltip>
                              {!readOnly && (
                                <Tooltip texto="Editar">
                                  <button aria-label="Editar"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handleEditClick(ruta)
                                    }}
                                    className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                </Tooltip>
                              )}
                              {!readOnly && (
                                <Tooltip texto={ruta.estado === 'ACTIVA' ? 'Inhabilitar ruta' : 'Habilitar ruta'}><button
                                  aria-label={ruta.estado === 'ACTIVA' ? 'Inhabilitar ruta' : 'Habilitar ruta'}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleToggleEstado(ruta.id)
                                  }}
                                  className={cn(
                                    'p-2 rounded-lg transition-all',
                                    ruta.estado === 'ACTIVA'
                                      ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                                      : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50',
                                  )}
                                >
                                  {ruta.estado === 'ACTIVA' ? (
                                    <Trash2 className="w-4 h-4" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4" />
                                  )}
                                </button></Tooltip>
                              )}
                              {showRecolectar && (
                                <Tooltip texto="Recolectar Dinero">
                                  <button aria-label="Recolectar dinero"
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault()
                                      e.stopPropagation()
                                      handleRecolectarDinero(ruta)
                                    }}
                                    disabled={processingTransfer}
                                    className="p-2 text-white bg-accion hover:bg-accion-fuerte rounded-lg transition-colors"
                                  >
                                    <Wallet className="w-4 h-4" />
                                  </button>
                                </Tooltip>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Vista de Cards - Móvil */}
              <div className="md:hidden space-y-4">
                {currentRutas.map((ruta) => (
                  <div
                    key={ruta.id}
                    className="bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4 hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all"
                    onClick={() => router.push(`${rutasBasePath}/${ruta.id}`)}
                  >
                    {/* Header */}
                    <div className="flex items-start justify-between mb-3 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-blue-50 text-primary flex items-center justify-center border border-blue-100 flex-shrink-0">
                          <Route className="w-5 h-5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-slate-900 truncate">{ruta.nombre}</div>
                          <div className="text-xs text-slate-500">{ruta.codigo}</div>
                          {ruta.tieneCierrePendiente && (
                            <span className="mt-1 inline-flex w-fit items-center rounded-full border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-bold text-red-700">
                              {ruta.totalCierresPendientes === 1
                                ? 'Pendiente de cierre'
                                : `${ruta.totalCierresPendientes} jornadas pendientes`}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={cn(
                          'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border flex-shrink-0 ml-2',
                          ruta.estado === 'ACTIVA'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                            : 'bg-slate-50 text-slate-600 border-slate-100',
                        )}
                      >
                        {getEstadoSistemaLabel(ruta.estado)}
                      </span>
                    </div>

                    {/* Cobrador */}
                    <div className="mb-3">
                      <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">
                        Cobrador
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-slate-100 flex items-center justify-center text-xs font-bold text-slate-600 border border-slate-200">
                          {ruta.cobrador.charAt(0)}
                        </div>
                        <span className="text-slate-700 font-medium">{ruta.cobrador}</span>
                      </div>
                    </div>

                    {/* Clientes */}
                    <div className="mb-3">
                      <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">
                        Clientes operativos hoy
                      </div>
                      <div className="flex items-center gap-1.5 text-slate-700 font-bold">
                        <Users className="w-4 h-4 text-slate-400" />
                        <span>{getClientesOperativosRuta(ruta) ?? '…'}</span>
                      </div>
                    </div>

                    {/* Avance Diario */}
                    {ruta.estado === 'ACTIVA' && (
                      <div className="mb-3 pb-3 border-b border-slate-100">
                        <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-2">
                          Avance Diario
                        </div>
                        <div className="space-y-2">
                          <div className="flex justify-between items-center">
                            <span className="text-sm font-bold text-slate-900">
                              {formatCurrency(getRecaudoOperativoRuta(ruta))}
                            </span>
                            <span className="text-sm font-bold text-primary">
                              {getAvanceOperativoRuta(ruta).toFixed(1)}%
                            </span>
                          </div>
                          {Number(ruta.recaudoRegularizadoHoy || 0) > 0 && (
                            <div className="text-[10px] font-bold text-amber-600">
                              Regularizado hoy:{' '}
                              {formatCurrency(Number(ruta.recaudoRegularizadoHoy || 0))}
                            </div>
                          )}
                          <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                            <div
                              className="bg-slate-900 h-2 rounded-full"
                              style={{ width: `${anchoDeBarraDeEficiencia(getAvanceOperativoRuta(ruta))}%` }}
                            ></div>
                          </div>
                          <div className="text-xs text-slate-500">
                            Objetivo: {formatCurrency(getMetaOperativoRuta(ruta))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Acciones */}
                    <div
                      className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Tooltip texto="Ver detalle">
                        <button aria-label="Ver detalle"
                          onClick={(e) => {
                            e.stopPropagation()
                            router.push(`${rutasBasePath}/${ruta.id}`)
                          }}
                          className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </Tooltip>
                      {!readOnly && puedeEditar && (
                        <Tooltip texto="Editar">
                          <button aria-label="Editar"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleEditClick(ruta)
                            }}
                            className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        </Tooltip>
                      )}
                      {!readOnly && (
                        <Tooltip texto={ruta.estado === 'ACTIVA' ? 'Inhabilitar ruta' : 'Habilitar ruta'}><button
                          aria-label={ruta.estado === 'ACTIVA' ? 'Inhabilitar ruta' : 'Habilitar ruta'}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleToggleEstado(ruta.id)
                          }}
                          className={cn(
                            'p-2 rounded-lg transition-all',
                            ruta.estado === 'ACTIVA'
                              ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                              : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50',
                          )}
                        >
                          {ruta.estado === 'ACTIVA' ? (
                            <Trash2 className="w-4 h-4" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4" />
                          )}
                        </button></Tooltip>
                      )}
                      {showRecolectar && (
                        <Tooltip texto="Recolectar Dinero">
                          <button aria-label="Recolectar dinero"
                            type="button"
                            onClick={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              handleRecolectarDinero(ruta)
                            }}
                            disabled={processingTransfer}
                            className="p-2 text-white bg-accion hover:bg-accion-fuerte rounded-lg transition-colors"
                          >
                            <Wallet className="w-4 h-4" />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Paginación Elegante Estandarizada */}
          {/* Paginación Elegante Estandarizada */}
          <div className="p-4 border-t border-slate-100 bg-slate-50/30 rounded-2xl">
            <Paginador
              pagina={currentPage}
              totalPaginas={totalPages}
              onCambiar={setCurrentPage}
              resumen={
                (totalRutasServidor ?? 0) > RUTAS_POR_PETICION
                  ? `Mostrando ${currentRutas.length} de ${rutasFiltradas.length} · se cargaron ${RUTAS_POR_PETICION} de ${totalRutasServidor} rutas`
                  : `Mostrando ${currentRutas.length} de ${rutasFiltradas.length} resultados`
              }
              className="mt-0"
            />
          </div>
        </div>
      </div>

      {/* Modal Nueva Ruta */}
      {!readOnly && showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
          <div
            className="absolute inset-0 bg-slate-900/30 backdrop-blur-sm transition-opacity"
            onClick={() => setShowModal(false)}
          />

          <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl ring-1 ring-slate-900/5 transform transition-all animate-in fade-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
            <div className="flex flex-col h-full max-h-[90vh]">
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/50 sticky top-0 z-10 backdrop-blur-sm shrink-0">
                <div className="flex items-center gap-3">
                  <div className="shrink-0 p-2 bg-blue-50 text-orange-500 rounded-lg">
                    <Route className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold">
                      <span className="text-blue-600">{editingId ? 'Editar' : 'Nueva'}</span>{' '}
                      <span className="text-orange-500">Ruta</span>
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      {editingId
                        ? 'Modifique los datos de la ruta existente'
                        : 'Configure una nueva zona de cobranza'}
                    </p>
                  </div>
                </div>
                <button aria-label="Cerrar"
                  onClick={() => setShowModal(false)}
                  className="shrink-0 p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Tabs */}
              {editingId && (
                <div className="flex px-6 border-b border-slate-100 bg-white shrink-0">
                  <button
                    onClick={() => setActiveTab('info')}
                    className={cn(
                      'px-4 py-3 text-sm font-bold border-b-2 transition-colors',
                      activeTab === 'info'
                        ? 'border-blue-600 text-blue-600'
                        : 'border-transparent text-slate-500 hover:text-slate-700',
                    )}
                  >
                    Información General
                  </button>
                  <button
                    onClick={() => setActiveTab('clientes')}
                    className={cn(
                      'px-4 py-3 text-sm font-bold border-b-2 transition-colors',
                      activeTab === 'clientes'
                        ? 'border-blue-600 text-blue-600'
                        : 'border-transparent text-slate-500 hover:text-slate-700',
                    )}
                  >
                    Clientes Asignados
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-6">
                {activeTab === 'info' ? (
                  <form onSubmit={handleSubmit} className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Nombre de la Ruta
                          <span className="ml-1 text-red-500" aria-label="obligatorio">
                            *
                          </span>
                        </label>
                        <input
                          type="text"
                          name="nombre"
                          value={formData.nombre}
                          onChange={handleInputChange}
                          placeholder="Ej: Ruta Centro - Comercial"
                          className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-blue-600/10 focus:border-blue-600 outline-none transition-all font-bold text-slate-900 placeholder:text-slate-400"
                          required
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Código Identificador
                          <span className="ml-1 text-red-500" aria-label="obligatorio">
                            *
                          </span>
                        </label>
                        <input
                          type="text"
                          name="codigo"
                          value={formData.codigo}
                          onChange={handleInputChange}
                          placeholder="Ej: RT-CEN-01"
                          className="w-full px-4 py-2.5 rounded-xl border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-all font-medium text-slate-900 placeholder:text-slate-400"
                          required
                        />
                        {formData.codigo.trim() && (
                          <p className="text-xs font-medium text-slate-500">
                            Se guardará como{' '}
                            <span className="font-bold text-slate-700">
                              {normalizarCodigoRuta(formData.codigo)}
                            </span>
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Zona
                          <span className="ml-1 text-red-500" aria-label="obligatorio">
                            *
                          </span>
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            name="zona"
                            value={formData.zona}
                            onChange={handleInputChange}
                            placeholder="Ej: Sector Norte"
                            className="w-full px-4 py-2.5 rounded-xl border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-all font-medium text-slate-900 placeholder:text-slate-400"
                            required
                          />
                          <MapPin className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Cobrador Asignado
                          <span className="ml-1 text-red-500" aria-label="obligatorio">
                            *
                          </span>
                        </label>
                        <div className="relative">
                          <Selector
                            required
                            name="cobradorId"
                            value={formData.cobradorId}
                            onChange={(v) => cambiarCampo('cobradorId', v)}
                            etiqueta="Cobrador"
                            disabled={cargandoCatalogosRuta}
                            placeholder={cargandoCatalogosRuta ? 'Cargando…' : 'Seleccione un cobrador'}
                            className="bg-slate-50 font-medium text-slate-900"
                            opciones={cobradoresList.map((c) => ({
                              value: c.id,
                              label: c.nombre,
                            }))}
                          />
                          <User className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Asignar supervisor
                          <span className="ml-1 text-red-500" aria-label="obligatorio">
                            *
                          </span>
                        </label>
                        <div className="relative">
                          <Selector
                            required
                            name="supervisorId"
                            value={formData.supervisorId}
                            onChange={(v) => cambiarCampo('supervisorId', v)}
                            etiqueta="Supervisor"
                            disabled={cargandoCatalogosRuta}
                            placeholder={cargandoCatalogosRuta ? 'Cargando…' : 'Seleccione un supervisor'}
                            className="bg-slate-50 font-medium text-slate-900"
                            opciones={supervisoresList.map((s) => ({
                              value: s.id,
                              label: `${s.nombre}${s.rol ? ` (${formatRoleLabel(s.rol)})` : ''}`,
                            }))}
                          />
                          <CheckCircle2 className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Asignar coordinador
                        </label>
                        <div className="relative">
                          <Selector
                            name="coordinadorId"
                            value={formData.coordinadorId}
                            onChange={(v) => cambiarCampo('coordinadorId', v)}
                            etiqueta="Coordinador"
                            disabled={cargandoCatalogosRuta}
                            placeholder={cargandoCatalogosRuta ? 'Cargando…' : 'Seleccione un coordinador'}
                            className="bg-slate-50 font-medium text-slate-900"
                            opciones={coordinadoresList.map((s) => ({
                              value: s.id,
                              label: `${s.nombre}${s.rol ? ` (${formatRoleLabel(s.rol)})` : ''}`,
                            }))}
                          />
                          <CheckCircle2 className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Estado de la Ruta
                        </label>
                        <div className="flex bg-slate-100 p-1 rounded-xl">
                          <button
                            type="button"
                            onClick={() => setFormData((prev) => ({ ...prev, estado: 'ACTIVA' }))}
                            className={cn(
                              'flex-1 py-2.5 text-sm font-bold rounded-lg transition-all flex items-center justify-center gap-2',
                              formData.estado === 'ACTIVA'
                                ? 'bg-white text-emerald-700 shadow-sm ring-1 ring-black/5'
                                : 'text-slate-400 hover:text-slate-600',
                            )}
                          >
                            <CheckCircle2
                              className={cn(
                                'h-4 w-4',
                                formData.estado === 'ACTIVA'
                                  ? 'text-emerald-500'
                                  : 'text-slate-400',
                              )}
                            />
                            Habilitada
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormData((prev) => ({ ...prev, estado: 'INACTIVA' }))}
                            className={cn(
                              'flex-1 py-2.5 text-sm font-bold rounded-lg transition-all flex items-center justify-center gap-2',
                              formData.estado === 'INACTIVA'
                                ? 'bg-white text-slate-700 shadow-sm ring-1 ring-black/5'
                                : 'text-slate-400 hover:text-slate-600',
                            )}
                          >
                            <XCircle className="h-4 w-4" />
                            Inhabilitada
                          </button>
                        </div>
                      </div>

                      <div className="col-span-full space-y-2">
                        <label className="text-xs uppercase tracking-wider font-bold text-slate-500">
                          Descripción
                        </label>
                        <textarea
                          name="descripcion"
                          value={formData.descripcion}
                          onChange={handleInputChange}
                          rows={3}
                          className="w-full px-4 py-3 rounded-xl border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-all font-medium text-slate-900 resize-none"
                          placeholder="Detalles de la ruta..."
                        />
                      </div>
                    </div>

                    <div className="flex gap-3 pt-4 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setShowModal(false)}
                        className="flex-1 px-4 py-2.5 bg-white border border-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-50 transition-colors"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="flex-1 px-4 py-2.5 bg-accion text-white font-bold rounded-xl hover:bg-accion-fuerte shadow-lg shadow-accion/20 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Save className="h-4 w-4" />
                        <span>Guardar</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-6">
                    <div className="flex justify-between items-center bg-blue-50 p-4 rounded-xl border border-blue-100 mb-6">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-white rounded-full text-blue-600 shadow-sm">
                          <Users className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-blue-600 uppercase tracking-wider">
                            Total Clientes
                          </p>
                          <p className="text-2xl font-bold text-slate-900">{clientesRuta.length}</p>
                        </div>
                      </div>
                      {!isAddingCliente ? (
                        <button
                          onClick={() => setIsAddingCliente(true)}
                          type="button"
                          className="px-4 py-2 bg-white text-blue-600 font-bold text-sm rounded-lg shadow-sm border border-blue-100 hover:bg-blue-50 transition-colors flex items-center gap-2"
                        >
                          <Plus className="h-4 w-4" />
                          Agregar Cliente
                        </button>
                      ) : (
                        <div className="relative w-72">
                          <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                            <input
                              autoFocus
                              type="text"
                              placeholder="Buscar por nombre..."
                              className="w-full pl-9 pr-9 py-2.5 text-sm border border-blue-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 shadow-sm text-slate-900"
                              value={clienteSearch}
                              onChange={(e) => setClienteSearch(e.target.value)}
                            />
                            <button aria-label="Cerrar"
                              onClick={() => {
                                setIsAddingCliente(false)
                                setClienteSearch('')
                              }}
                              className="shrink-0 absolute right-2 top-1/2 -translate-y-1/2 p-1 hover:bg-slate-100 rounded-full text-slate-400 hover:text-slate-600 transition-colors"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>

                          {/* Dropdown Results */}
                          {isAddingCliente &&
                            (clientesDisponibles.length > 0 || loadingClientes) && (
                              <div className="absolute top-full mt-2 left-0 w-full bg-white rounded-xl shadow-xl border border-slate-100 max-h-64 overflow-y-auto z-50 animate-in fade-in slide-in-from-top-2">
                                {loadingClientes && (
                                  <div className="sticky top-0 z-10 bg-blue-50/90 backdrop-blur-sm px-4 py-2 border-b border-blue-100">
                                    <p className="text-[10px] text-blue-600 font-bold uppercase tracking-widest animate-pulse">
                                      Actualizando lista...
                                    </p>
                                  </div>
                                )}

                                {clientesDisponibles.filter(
                                  (c) =>
                                    !clientesRuta.some((existing) => existing.id === c.id) &&
                                    coincideConBusqueda([c.nombre], clienteSearch),
                                ).length > 0 ? (
                                  <div className="divide-y divide-slate-50">
                                    {clientesDisponibles
                                      .filter(
                                        (c) =>
                                          !clientesRuta.some((existing) => existing.id === c.id) &&
                                          coincideConBusqueda([c.nombre], clienteSearch),
                                      )
                                      .map((cliente) => (
                                        <button
                                          key={cliente.id}
                                          onClick={() => confirmAddCliente(cliente)}
                                          disabled={asignandoClienteId !== null}
                                          aria-busy={asignandoClienteId === cliente.id}
                                          className="w-full text-left px-4 py-3 hover:bg-blue-50 transition-colors group flex items-center justify-between disabled:opacity-60 disabled:hover:bg-transparent"
                                        >
                                          <div className="flex-1 min-w-0">
                                            <p className="font-bold text-sm text-slate-900 group-hover:text-blue-700 truncate">
                                              {String(cliente.nombre || 'Sin nombre')}
                                            </p>
                                            <div className="flex items-center gap-2 text-[10px] text-slate-500 mt-0.5">
                                              <span className="font-bold bg-slate-100 px-1.5 py-0.5 rounded uppercase">
                                                {String(cliente.codigo || 'S/D')}
                                              </span>
                                              <span className="truncate">
                                                {String(cliente.direccion || 'Sin dirección')}
                                              </span>
                                            </div>
                                          </div>
                                          {asignandoClienteId === cliente.id ? (
                                            <Loader2
                                              className="h-4 w-4 text-blue-500 animate-spin flex-shrink-0 ml-2"
                                              aria-hidden="true"
                                            />
                                          ) : (
                                            <Plus className="h-4 w-4 text-slate-300 group-hover:text-blue-500 flex-shrink-0 ml-2" />
                                          )}
                                        </button>
                                      ))}
                                  </div>
                                ) : (
                                  !loadingClientes && (
                                    <div className="shrink-0 p-8 text-center bg-slate-50">
                                      <Search className="h-8 w-8 text-slate-200 mx-auto mb-2" />
                                      <p className="text-xs text-slate-500 font-medium">
                                        No se encontraron clientes disponibles
                                      </p>
                                    </div>
                                  )
                                )}
                              </div>
                            )}
                        </div>
                      )}
                    </div>

                    <div className="space-y-4">
                      {clientesRuta.map((cliente) => {
                        const prestamos = (cliente.prestamos as PrestamoResumen[]) || []
                        const FREQ_LABEL: Record<string, string> = {
                          DIARIO: 'Diario',
                          SEMANAL: 'Semanal',
                          QUINCENAL: 'Quincenal',
                          MENSUAL: 'Mensual',
                        }
                        const FREQ_COLOR: Record<string, string> = {
                          DIARIO: 'bg-blue-50 text-blue-700 border-blue-200',
                          SEMANAL: 'bg-purple-50 text-purple-700 border-purple-200',
                          QUINCENAL: 'bg-amber-50 text-amber-700 border-amber-200',
                          MENSUAL: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                        }
                        return (
                          <div
                            key={cliente.id}
                            className="bg-white border border-slate-200 rounded-xl hover:shadow-md transition-shadow group overflow-hidden"
                          >
                            {/* Cabecera del cliente */}
                            <div className="flex items-center gap-4 p-4">
                              <div className="h-10 w-10 bg-slate-100 rounded-full flex items-center justify-center text-slate-500 font-bold border border-slate-200 flex-shrink-0">
                                {String(cliente.nombre || '?').charAt(0)}
                              </div>
                              <div className="flex-1 min-w-0">
                                <h4 className="font-bold text-slate-900 truncate">
                                  {String(cliente.nombre || 'Sin nombre')}
                                </h4>
                                <p className="text-xs text-slate-500 truncate">
                                  {String(cliente.codigo || cliente.direccion || '')}
                                </p>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <p className="text-[10px] text-slate-400 font-bold uppercase">
                                  {prestamos.length} crédito{prestamos.length !== 1 ? 's' : ''}
                                </p>
                              </div>
                            </div>

                            {/* Créditos individuales con selector de ruta por crédito */}
                            {prestamos.length > 0 ? (
                              <div className="border-t border-slate-100 divide-y divide-slate-100">
                                {prestamos.map((p) => (
                                  <div key={p.id} className="px-4 py-3 space-y-2">
                                    <div className="flex items-center justify-between gap-3">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span
                                          className={`flex-shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                            p.tipo === 'ARTICULO'
                                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                                              : 'bg-slate-100 text-slate-600 border-slate-200'
                                          }`}
                                        >
                                          {p.tipo === 'ARTICULO'
                                            ? `Artículo${p.articulo ? `: ${p.articulo}` : ''}`
                                            : 'Efectivo'}
                                        </span>
                                        <span
                                          className={`flex-shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${FREQ_COLOR[p.frecuencia] || 'bg-slate-100 text-slate-600 border-slate-200'}`}
                                        >
                                          {FREQ_LABEL[p.frecuencia] || p.frecuencia}
                                        </span>
                                      </div>
                                      <div className="text-right flex-shrink-0">
                                        <p className="font-bold text-slate-900 text-sm">
                                          {formatCurrency(p.saldoPendiente)}
                                        </p>
                                        <p className="text-[10px] text-slate-400">
                                          Saldo pendiente<AyudaContextual ayuda="saldoPendiente" de="el saldo pendiente" tamano="pequeno" />
                                        </p>
                                      </div>
                                    </div>
                                    {/* Selector de ruta individual por crédito */}
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1 relative">
                                        <Selector
                                          value={rutaDestinoMap[p.id] || ''}
                                          onChange={(v) =>
                                            setRutaDestinoMap((prev) => ({
                                              ...prev,
                                              [p.id]: v,
                                            }))
                                          }
                                          etiqueta="Asignar a otra ruta"
                                          placeholder="Asignar a otra ruta..."
                                          className="pl-8 pr-3 py-1.5 text-xs text-slate-600"
                                          opciones={rutas
                                            .filter((r) => r.id !== editingId)
                                            .map((r) => ({ value: r.id, label: r.nombre }))}
                                        />
                                        <ArrowRightLeft className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400 pointer-events-none" />
                                      </div>
                                      <button
                                        disabled={!rutaDestinoMap[p.id]}
                                        onClick={() => handleMoveLoan(p.id)}
                                        className="px-3 py-1.5 bg-accion text-white text-xs font-bold rounded-lg hover:bg-accion-fuerte disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                                      >
                                        Asignar
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="border-t border-slate-100 px-4 py-3">
                                <p className="text-xs text-slate-400 italic">
                                  Sin créditos vigentes
                                </p>
                              </div>
                            )}
                          </div>
                        )
                      })}

                      {clientesRuta.length === 0 && (
                        <div className="text-center py-10 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50">
                          <Users className="h-10 w-10 text-slate-300 mx-auto mb-3" />
                          <p className="text-slate-500 font-medium">
                            No hay clientes asignados a esta ruta.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Recolectar Dinero con monto personalizable */}
      {showRecolectarModal && routeForTransfer && (
        <div
          className="fixed inset-0 capa-modal flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200 motion-reduce:animate-none"
          onClick={() => setShowRecolectarModal(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200 ease-out motion-reduce:animate-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-emerald-600 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Wallet className="h-5 w-5 text-white" />
                <div>
                  <h2 className="text-white font-bold text-base">Recolectar Dinero<AyudaContextual
                      ayuda="recolectarDinero"
                      de="recolectar dinero"
                      className="text-white/70 hover:bg-white/15 hover:text-white"
                    /></h2>
                  <p className="text-emerald-100 text-xs">{routeForTransfer.nombre}</p>
                </div>
              </div>
              <button aria-label="Cerrar"
                onClick={() => setShowRecolectarModal(false)}
                className="p-1 rounded-full hover:bg-white/20 transition-colors"
              >
                <X className="h-5 w-5 text-white" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Saldo disponible */}
              <div className="bg-slate-50 rounded-xl p-4 border border-slate-200">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Saldo disponible en ruta
                </p>
                {saldoDisponibleRecolectar === null ? (
                  <div className="flex items-center gap-2 text-slate-400 text-sm" />
                ) : (
                  <Cifra
                    valor={saldoDisponibleRecolectar}
                    tamano="grande"
                    className="font-bold text-emerald-700"
                  />
                )}
                <p className="text-xs text-slate-400 mt-1">
                  Sera enviado a la <strong>Caja de Oficina</strong>
                </p>
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-2">
                  Monto a recolectar
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 font-bold">
                    $
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={montoRecolectar}
                    onChange={(e) => {
                      setMontoRecolectar(formatInputMonto(e.target.value))
                      setErrorRecolectar(null)
                    }}
                    placeholder="0"
                    className="w-full pl-8 pr-4 py-3 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 text-slate-900 text-lg font-bold tracking-wide"
                  />
                </div>
                {saldoDisponibleRecolectar !== null && saldoDisponibleRecolectar > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setMontoRecolectar(formatInputMonto(saldoDisponibleRecolectar.toString()))
                    }
                    className="mt-1 text-xs text-emerald-600 font-bold hover:underline"
                  >
                    Recolectar monto completo
                  </button>
                )}
              </div>

              {errorRecolectar && (
                <div className="shrink-0 flex items-start gap-2 p-3 bg-rose-50 rounded-xl border border-rose-200">
                  <XCircle className="h-4 w-4 text-rose-500 mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-rose-700">{errorRecolectar}</p>
                </div>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  onClick={() => setShowRecolectarModal(false)}
                  className="flex-1 py-3 rounded-xl border border-slate-200 text-slate-700 font-bold hover:bg-slate-50 transition-colors"
                  disabled={processingTransfer}
                >
                  Cancelar
                </button>
                <button
                  onClick={handleConfirmarRecolectar}
                  disabled={processingTransfer || !montoRecolectar || !cajaRutaIdRecolectar}
                  className="flex-1 py-3 rounded-xl bg-accion text-white font-bold hover:bg-accion-fuerte transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {processingTransfer ? (
                    'Recolectando...'
                  ) : (
                    <>
                      <Wallet className="h-4 w-4" /> Confirmar
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}


      {/* Modal de Crear Crédito */}
      <CrearCreditoModal
        isOpen={showCrearCreditoModal}
        onClose={() => setShowCrearCreditoModal(false)}
        onConfirm={async (data) => {
          try {
            const payload = buildCrearPrestamoPayload(data, currentUser?.id)

            await prestamosService.crearPrestamo(payload)

            showNotification('success', 'Crédito creado exitosamente', 'Operación completada')
            setShowCrearCreditoModal(false)
            try {
              await fetchRutas()
            } catch (error) {
              // El refresco es secundario: la accion ya se hizo.
              // Se avisa solo en desarrollo, que es donde sirve.
              logger.warn('Fallo el refresco del listado de rutas', error)
            }
          } catch (error) {
            console.error('Error al crear crédito:', error)
            showNotification('error', mensajeDeError(error, 'No se pudo crear el crédito'), 'Error')
          }
        }}
      />
    </div>
  )
}
