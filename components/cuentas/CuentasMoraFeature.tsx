'use client'

/**
 * ============================================================================
 * CUENTAS EN MORA — Componente compartido (Admin, Coordinador, Supervisor, Contador)
 * ============================================================================
 *
 * Fuente única de verdad para la vista de cuentas en mora.
 * Todos los roles ven exactamente el mismo UI. El acceso (exportar, ver perfil)
 * se controla internamente según el rol del usuario autenticado.
 *
 * Uso:
 *   import CuentasMoraFeature from '@/components/cuentas/CuentasMoraFeature'
 *   <CuentasMoraFeature />
 */

import Buscador from '@/components/ui/Buscador'
import { nivelMoraBadgeClasses } from '@/lib/display-labels'
import { nivelDePrioridadDeCobranza } from '@/lib/rutas/riesgo-obligacion'
import { useState, useEffect, useCallback } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh'
import {
  AlertCircle, User,
  CheckCircle, AlertTriangle, LayoutGrid, List, RefreshCw,
  Clock, Timer, DollarSign, CircleDot, Flame, Zap, ShieldAlert,
  ChevronDown
} from 'lucide-react'
import { formatCurrency, cn } from '@/lib/utils'
import { ExportButton } from '@/components/ui/ExportButton'
import Cifra from '@/components/ui/Cifra'
import FiltroRuta from '@/components/filtros/FiltroRuta'
import ClientePortalModal from '@/components/cliente/ClientePortalModal'
import Paginador from '@/components/ui/Paginador'
import { usePermission } from '@/hooks/usePermission'
import { apiRequest } from '@/lib/api/api'
import { formatErrorForComponent } from '@/lib/api/api'
import { exportService } from '@/services/export-service'
import { toast } from 'sonner'
import { SkeletonTarjetas } from '@/components/ui/Skeleton'
import { estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import Tooltip from '@/components/ui/Tooltip'
import AyudaContextual from '@/components/ui/AyudaContextual'
import MenuAcciones from '@/components/ui/MenuAcciones'

type NivelRiesgo = 'VERDE' | 'LEVE' | 'PRECAUCION' | 'ROJO' | 'LISTA_NEGRA'
type EstadoPrestamo = 'EN_MORA' | 'INCUMPLIDO' | 'PERDIDA'
type ViewMode = 'list' | 'grid'

interface CuentaMora {
  id: string
  numeroPrestamo: string
  clienteId?: string
  cliente: {
    id?: string
    nombre: string
    documento: string
    telefono: string
    direccion: string
  }
  diasMora: number
  montoMora: number
  montoTotalDeuda: number
  montoOriginal: number
  cuotasVencidas: number
  ruta: string
  cobrador: string
  nivelRiesgo: NivelRiesgo
  estado: EstadoPrestamo
  ultimoPago?: string
  fechaVencimiento?: string
  etiquetaMora?: string
  fechaProrroga?: string
  diasProrroga?: number
  tieneProrroga?: boolean
}

/**
 * Los totales que vienen CON las filas, en la misma respuesta.
 *
 * Antes esta pantalla pedia aparte `/reports/estadisticas-mora` y declaraba
 * cinco campos —`totalDeudaRiesgo`, `totalClientesAfectados`,
 * `clientesCriticos`, `variacionMensual`— que ese endpoint NO manda: el suyo
 * se llama `deudaTotal`, `totalPrestamosMora` y `casosCriticos`. Los cinco
 * valian `undefined`, el `??` caia al respaldo y la peticion entera se
 * descartaba; encima la tarjeta decia 36 cuentas y la lista de abajo traia 41,
 * porque la estadistica contaba la columna `estado = EN_MORA` y la lista
 * calcula la mora de las CUOTAS.
 *
 * Y el respaldo sumaba `cuentas`, que es una PAGINA: con la cartera del cliente
 * habria mostrado menos dinero del que hay. Medido en vencidas, que tenia el
 * mismo defecto: con una pagina de 10 sobre 20 cuentas se escondia el 61% del
 * saldo.
 *
 * `totales` lo calcula el backend sobre el conjunto filtrado completo, no sobre
 * la pagina, y sale de la misma consulta que las filas: una cifra, un origen.
 */
interface TotalesMora {
  totalMora: number
  totalDeuda: number
  totalCasosCriticos: number
  totalRegistros: number
}

export type NivelMoraKey = 'VERDE' | 'LEVE' | 'PRECAUCION' | 'ROJO' | 'LISTA_NEGRA'

const NIVEL_LABEL: Record<NivelMoraKey, string> = {
  VERDE:      'Mínimo',
  LEVE:       'Leve',
  PRECAUCION: 'Precaución',
  ROJO:       'Moderado',
  LISTA_NEGRA: 'Crítico',
}

const NIVELES_MORA: NivelMoraKey[] = ['VERDE', 'LEVE', 'PRECAUCION', 'ROJO', 'LISTA_NEGRA']

/**
 * El nivel de una cuenta en mora: la prioridad de cobranza, con los nombres
 * de esta pantalla.
 *
 * ── Qué cambió ────────────────────────────────────────────────────────────
 *
 * Esta función tenía la tabla de días y cuotas escrita a mano, y
 * `lib/rutas/riesgo-obligacion.ts` tenía la MISMA tabla, con una diferencia
 * en la última fila: aquí `ROJO` y allá `LEVE`. Con las etiquetas de esta
 * pantalla —`ROJO` se lee «Moderado»— la de aquí decía que cualquier mora es
 * al menos moderada, y el comentario lo decía explícitamente. O sea que no
 * era un descuido: era una política distinta escondida en una copia.
 *
 * Ahora la tabla vive una sola vez y esta pantalla usa la MISMA que las de
 * ruta: un día de atraso con una cuota es `LEVE`, que es la regla del
 * negocio —mora leve, con seguimiento desde el primer día—.
 *
 * ── Por qué esta pantalla no pide `escalarMoraMinima` ────────────────────
 *
 * La opción sigue existiendo en la función compartida, pero aquí no se usa, y
 * la razón es comprobable: escalando la mora mínima a `ROJO`, esta función no
 * podría devolver `LEVE` nunca. Y `LEVE` es uno de los cinco chips de filtro
 * que esta pantalla pinta (`NIVELES_MORA`, abajo): su contador quedaría
 * siempre en 0 y pulsarlo mostraría una lista vacía, que se lee como «no hay
 * cuentas leves» siendo indistinguible de la verdad. Es el mismo defecto que
 * el chip «Reciente» de la pantalla de cuentas vencidas.
 *
 * El motivo que daba la excepción —que nada en mora parezca inofensivo— ya
 * está cubierto: esta pantalla lista exclusivamente cartera atrasada, así que
 * aparecer en ella es la señal.
 *
 * `VERDE` —«Mínimo»— es lo que corresponde cuando no hay mora: la función
 * compartida devuelve `null` y aquí eso se traduce.
 */
function calcularNivelMora(cuenta: CuentaMora): NivelMoraKey {
  const nivel = nivelDePrioridadDeCobranza(
    cuenta.diasMora,
    cuenta.cuotasVencidas,
  )
  return nivel ?? 'VERDE'
}

/*
 * Las claves de esta pantalla son la escala de DIAS DE MORA con los nombres de
 * la del cliente puestos encima: mirando `NIVEL_LABEL`, `VERDE` es «Minimo» y
 * `LISTA_NEGRA` es «Critico». No es el riesgo del cliente, aunque lo parezca.
 *
 * El distintivo, por tanto, sale de `nivelMoraBadgeClasses`. Antes estaba
 * escrito a mano y divergia: `ROJO` en naranja aqui y en rosa en el resto,
 * `PRECAUCION` en ambar aqui y en amarillo en el resto. La barra y el icono se
 * quedan locales -son adornos de esta pantalla- pero con el tono de la escala.
 */
const NIVEL_COLORS: Record<string, { badge: string; bar: string; icon: string }> = {
  VERDE:       { badge: nivelMoraBadgeClasses('minimo'),     bar: 'bg-emerald-400', icon: 'text-emerald-500' },
  LEVE:        { badge: nivelMoraBadgeClasses('leve'),       bar: 'bg-blue-400',    icon: 'text-blue-600'    },
  PRECAUCION:  { badge: nivelMoraBadgeClasses('precaucion'), bar: 'bg-yellow-500',  icon: 'text-yellow-600'  },
  ROJO:        { badge: nivelMoraBadgeClasses('moderado'),   bar: 'bg-amber-500',   icon: 'text-amber-600'   },
  LISTA_NEGRA: { badge: nivelMoraBadgeClasses('critico'),    bar: 'bg-rose-600',    icon: 'text-rose-600'    },
}

function NivelIcon({ nivel, className }: { nivel: string; className?: string }) {
  const cls = cn(NIVEL_COLORS[nivel]?.icon, className)
  if (nivel === 'LISTA_NEGRA') return <Flame className={cls} />
  if (nivel === 'ROJO')       return <ShieldAlert className={cls} />
  if (nivel === 'PRECAUCION') return <AlertTriangle className={cls} />
  if (nivel === 'LEVE')       return <Zap className={cls} />
  return <CheckCircle className={cls} />
}

function diasRestantesGracia(fechaVencimiento?: string): number | null {
  if (!fechaVencimiento) return null
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0)
  const limite = new Date(fechaVencimiento); limite.setHours(0, 0, 0, 0)
  return Math.ceil((limite.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24))
}

function diasRestantesHasta(fecha?: string): number | null {
  if (!fecha) return null
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0)
  const limite = new Date(fecha); limite.setHours(0, 0, 0, 0)
  return Math.ceil((limite.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24))
}

function GracePeriodBadge({ fechaVencimiento, montoMora, fechaProrroga, diasProrroga, tieneProrroga }: {
  fechaVencimiento?: string
  montoMora: number
  fechaProrroga?: string
  diasProrroga?: number
  tieneProrroga?: boolean
}) {
  if (tieneProrroga && fechaProrroga) {
    const dias = diasProrroga ?? diasRestantesHasta(fechaProrroga) ?? 0
    if (dias < 0) {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-100 border border-rose-200 text-rose-700 text-[10px] font-black">
          <Timer className="h-3 w-3" />
          Prorroga vencida
        </div>
      )
    }
    if (dias === 0) {
      return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-black animate-pulse">
          <Timer className="h-3 w-3" />
          Prorroga vence HOY
        </div>
      )
    }
    const color = dias <= 2
      ? 'bg-amber-50 border-amber-200 text-amber-700'
      : 'bg-blue-50 border-blue-200 text-blue-700'
    return (
      <div className={cn('flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-black', color)}>
        <Timer className="h-3 w-3" />
        Prorroga: {dias}d restante{dias !== 1 ? 's' : ''}
      </div>
    )
  }

  if (!fechaVencimiento || montoMora <= 0) return null
  /*
   * Días que FALTAN, no de mora.
   *
   * Se llamaba `dias` a secas en una pantalla cuyo asunto es la mora, y las
   * comparaciones de abajo -`dias <= 2`, `dias <= 5`- se leían como umbrales
   * de banda cuando son el color de un plazo de gracia que todavía no se ha
   * agotado. Es la clase de nombre que ya hizo que la misma cifra significara
   * cosas distintas en dos pantallas de este sistema.
   */
  const diasRestantes = diasRestantesGracia(fechaVencimiento)
  if (diasRestantes === null) return null

  if (diasRestantes < 0) {
    return (
      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-100 border border-rose-200 text-rose-700 text-[10px] font-black">
        <Timer className="h-3 w-3" />
        Plazo vencido
      </div>
    )
  }
  if (diasRestantes === 0) {
    return (
      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-black animate-pulse">
        <Timer className="h-3 w-3" />
        Vence HOY
      </div>
    )
  }
  const color = diasRestantes <= 2 ? 'bg-rose-50 border-rose-200 text-rose-700'
              : diasRestantes <= 5 ? 'bg-amber-50 border-amber-200 text-amber-700'
              : 'bg-blue-50 border-blue-200 text-blue-700'
  return (
    <div className={cn('flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-black', color)}>
      <Timer className="h-3 w-3" />
      {diasRestantes} dia{diasRestantes !== 1 ? 's' : ''} para pagar
    </div>
  )
}

// ── Componente principal exportable ──────────────────────────────────────────

/**
 * Tarjeta móvil de una cuenta en mora (vista lista).
 * Lo importante va siempre visible —cliente, nivel de mora con color, deuda y
 * mora— y el resto (ruta/cobrador, plazo, detalle de mora) se despliega.
 * Las acciones van en el menú de tres puntos.
 */
function TarjetaCuentaMora({
  cuenta, nivel, cfg, cuotasVencidas, puedeVerPerfil, onVerPerfil,
}: {
  cuenta: CuentaMora
  nivel: NivelMoraKey
  cfg: { badge: string; bar: string; icon: string } | undefined
  cuotasVencidas: number
  puedeVerPerfil: boolean
  onVerPerfil: () => void
}) {
  const [abierta, setAbierta] = useState(false)
  return (
    <article className="px-4 py-4">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center border border-slate-200 font-bold shrink-0">
          {cuenta.cliente.nombre.charAt(0)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-bold text-slate-900 truncate">{cuenta.cliente.nombre}</div>
          <div className="text-xs text-slate-500 font-mono truncate">{cuenta.cliente.documento}</div>
        </div>
        <span className={cn('px-2.5 py-1 rounded-full text-[10px] font-black border inline-flex items-center gap-1.5 shrink-0', cfg?.badge)}>
          <NivelIcon nivel={nivel} className="h-3 w-3" />
          {NIVEL_LABEL[nivel] ?? nivel}
        </span>
        {puedeVerPerfil && (
          <MenuAcciones
            etiqueta={`Acciones de ${cuenta.cliente.nombre}`}
            acciones={[{ etiqueta: 'Ver perfil', icono: <User className="h-4 w-4" />, onClick: onVerPerfil }]}
          />
        )}
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Deuda total</div>
          <div className="font-black text-slate-900 text-lg tabular-nums">{formatCurrency(cuenta.montoTotalDeuda)}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{cuenta.diasMora}d en mora</div>
          <div className="text-xs font-bold text-slate-600">{cuotasVencidas} cuota{cuotasVencidas !== 1 ? 's' : ''} vencida{cuotasVencidas !== 1 ? 's' : ''}</div>
        </div>
      </div>

      {cuenta.montoMora > 0 && (
        <div className="mt-2 text-sm font-black text-rose-600 tabular-nums">
          Mora asignada: {formatCurrency(cuenta.montoMora)}
        </div>
      )}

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
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Ruta</span>
            <span className="font-bold text-slate-700 text-right">{cuenta.ruta || 'Sin ruta'}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Cobrador</span>
            <span className="font-bold text-slate-700 text-right">{cuenta.cobrador || 'Sin cobrador'}</span>
          </div>
          <GracePeriodBadge
            fechaVencimiento={cuenta.fechaVencimiento}
            montoMora={cuenta.montoMora}
            fechaProrroga={cuenta.fechaProrroga}
            diasProrroga={cuenta.diasProrroga}
            tieneProrroga={cuenta.tieneProrroga}
          />
        </div>
      )}
    </article>
  )
}

export default function CuentasMoraFeature() {
  const { can, rol } = usePermission()

  const rolesConAcceso = ['SUPER_ADMINISTRADOR', 'ADMIN', 'COORDINADOR', 'CONTADOR', 'SUPERVISOR']
  const puedeExportar = can('CUENTAS_MORA_EXPORTAR') || rolesConAcceso.includes(rol || '')
  const puedeVerPerfil = can('CUENTAS_MORA_VER_PERFIL') || rolesConAcceso.includes(rol || '')

  const [cuentas, setCuentas] = useState<CuentaMora[]>([])
  const [totales, setTotales] = useState<TotalesMora | null>(null)
  const [isStatsLoading, setIsStatsLoading] = useState(true)
  const [isDataLoading, setIsDataLoading] = useState(true)

  const [busqueda, setBusqueda] = useState('')
  const [filtroRiesgo] = useState<NivelRiesgo | 'TODOS'>('TODOS')
  const [filtroRuta, setFiltroRuta] = useState<string | null>(null)
  const [filtroNivel, setFiltroNivel] = useState<string>('TODOS')
  const [viewMode, setViewMode] = useState<ViewMode>('list')

  // Paginacion local: la consulta ya trae un tope, esto solo parte lo que se ve.
  const CUENTAS_POR_PAGINA = 5

  /*
   * Cuantas cuentas se le piden al servidor de una vez.
   *
   * Eran 50, y encima esta pantalla pagina EN LOCAL de cinco en cinco: con 800
   * morosos se veian 50 y el paginador decia «10 paginas», sin una palabra de
   * que habia 750 mas. Un techo silencioso.
   *
   * No se pagina en el servidor porque el nivel de mora («LEVE», «ROJO»...) lo
   * calcula el frontend con `calcularNivelMora` —el `nivelRiesgo` que manda el
   * backend es el del CLIENTE, no el de la mora— y filtrar por nivel sobre una
   * pagina daria un filtro que miente. Mientras el nivel no viva en el backend,
   * el filtro necesita el conjunto.
   *
   * Pedir mas no le cuesta nada al servidor: desde que se arreglaron los
   * totales, `obtenerPrestamosEnMora` ya trae y filtra TODOS los candidatos y
   * solo despues corta la pagina. Lo unico que crece es el tamaño de la
   * respuesta.
   *
   * Y si algun dia se pasa de aqui, la pantalla lo DICE (ver `hayTope`), que es
   * lo que no hacia.
   */
  const LIMITE_DE_LA_PETICION = 1000
  const [pagina, setPagina] = useState(1)
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null)
  const [isClientModalOpen, setIsClientModalOpen] = useState(false)

  const fetchData = useCallback(async () => {
    setIsDataLoading(true)
    try {
      // Espejo de `PrestamosMoraFiltrosDto` (prestamo-mora.dto.ts:99).
      const params: {
        pagina: number
        limite: number
        busqueda?: string
        nivelRiesgo?: NivelRiesgo
        rutaId?: string
      } = { pagina: 1, limite: LIMITE_DE_LA_PETICION }
      if (busqueda) params.busqueda = busqueda
      if (filtroRiesgo !== 'TODOS') params.nivelRiesgo = filtroRiesgo
      if (filtroRuta) params.rutaId = filtroRuta

      const response = await apiRequest<{
        prestamos?: CuentaMora[]
        totales?: TotalesMora
      }>('GET', '/reports/prestamos-mora', undefined, { params })

      // Los totales viajan con las filas: el backend los calcula sobre el
      // conjunto filtrado completo, no sobre la pagina.
      setTotales(response?.totales ?? null)
      setIsStatsLoading(false)

      // El endpoint devuelve SIEMPRE `{ prestamos, totales, total, pagina, limite }`
      // (PrestamosMoraResponseDto, responses.dto.ts:9). Aqui habia una cadena de tres
      // formas -arreglo suelto, `.prestamos`, `.data`- y dos de las tres no existen.
      const raw = Array.isArray(response?.prestamos) ? response.prestamos : []

      const enriched: CuentaMora[] = raw.map(p => ({
        ...p,
        // Calcular nivel en frontend (ignorar nivel del backend que es incorrecto)
        etiquetaMora: calcularNivelMora(p),
      }))

      const soloEnMora = enriched.filter((c) => {
        const dias = Number(c?.diasMora || 0)
        const vencidas = Number(c?.cuotasVencidas || 0)
        return dias > 0 || vencidas > 0
      })

      const filtradas = filtroNivel === 'TODOS'
        ? soloEnMora
        : soloEnMora.filter(c => c.etiquetaMora === filtroNivel)

      setCuentas(filtradas)
    } catch (error) {
      const msg = formatErrorForComponent(error)
      console.error('Error al cargar cuentas en mora:', {
        error,
        statusCode: estadoDeError(error),
        message: mensajeDeError(error, ''),
        serialized: (() => {
          try { return JSON.stringify(error) } catch { return String(error) }
        })(),
      })
      toast.error(msg)
    } finally {
      setIsDataLoading(false)
    }
  }, [busqueda, filtroRiesgo, filtroRuta, filtroNivel])

  useEffect(() => {
    const t = setTimeout(() => fetchData(), 400)
    return () => clearTimeout(t)
  }, [fetchData])

  useRealtimeData(
    ['pagos_actualizados', 'prestamos_actualizados', 'dashboards_actualizados'],
    () => { fetchData() },
  )

  usePageFocusRefresh(() => { fetchData() })

  /*
   * El servidor tenia mas cuentas de las que cabian en la peticion.
   *
   * `totales.totalRegistros` es el conjunto completo —el backend lo calcula
   * antes de cortar la pagina—, asi que comparado con lo que llego dice si se
   * esta viendo todo. Es lo unico que faltaba para que el tope deje de ser
   * silencioso: antes la pantalla mostraba 50 de 800 con la misma cara que
   * mostraba 41 de 41.
   */
  const recibidas = cuentas.length
  const hayTope =
    (totales?.totalRegistros ?? 0) > LIMITE_DE_LA_PETICION &&
    filtroNivel === 'TODOS'

  const totalPaginas = Math.max(1, Math.ceil(cuentas.length / CUENTAS_POR_PAGINA))
  const paginaSegura = Math.min(pagina, totalPaginas)
  const cuentasPagina = cuentas.slice(
    (paginaSegura - 1) * CUENTAS_POR_PAGINA,
    paginaSegura * CUENTAS_POR_PAGINA,
  )

  const handleVerCliente = (id?: string) => {
    const clientId = id || ''
    if (!clientId) { toast.warning('El perfil de este cliente no esta disponible'); return }
    setSelectedClientId(clientId)
    setIsClientModalOpen(true)
  }

  const handleExportExcel = async () => {
    try {
      await exportService.exportMora('excel', { busqueda, nivelRiesgo: filtroRiesgo !== 'TODOS' ? filtroRiesgo : undefined, rutaId: filtroRuta || undefined })
      toast.success('Reporte descargado')
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar')) }
  }

  const handleExportPDF = async () => {
    try {
      await exportService.exportMora('pdf', { busqueda, nivelRiesgo: filtroRiesgo !== 'TODOS' ? filtroRiesgo : undefined, rutaId: filtroRuta || undefined })
      toast.success('Reporte descargado')
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar')) }
  }

  // Del mismo origen que las filas (ver la nota de `TotalesMora`). El respaldo
  // sigue siendo la suma de lo cargado, para no escribir «$ 0» mientras llega.
  const totalMora = totales?.totalMora ?? cuentas.reduce((a, c) => a + c.montoMora, 0)
  const totalDeuda = totales?.totalDeuda ?? cuentas.reduce((a, c) => a + c.montoTotalDeuda, 0)
  const clientesAfectados = totales?.totalRegistros ?? cuentas.length
  const clientesCriticos = totales?.totalCasosCriticos
    ?? cuentas.filter(c => calcularNivelMora(c) === 'LISTA_NEGRA').length

  const porNivel: Partial<Record<NivelMoraKey, number>> = {}
  cuentas.forEach(c => {
    const n = (c.etiquetaMora || calcularNivelMora(c)) as NivelMoraKey
    porNivel[n] = (porNivel[n] || 0) + 1
  })

  return (
    <div className="min-h-screen bg-slate-50 relative">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]" />
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-rose-500 opacity-20 blur-[100px]" />
      </div>

      <div className="relative z-10 px-6 md:px-8 py-8 space-y-6">

        {/* Header */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700 mb-2 border border-rose-100">
              <AlertCircle className="h-3.5 w-3.5" />
              <span>Seguimiento de Cartera en Mora</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Cuentas en </span>
              <span className="text-orange-500">Mora</span>
            </h1>
            <p className="text-sm text-slate-500 max-w-2xl mt-1 font-medium">
              Listado de cuentas con retrasos en sus pagos.
              <span className="text-slate-400 ml-2">({cuentas.length} registros)</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Tooltip texto="Actualizar">
              <button aria-label="Actualizar"
                onClick={() => { fetchData() }}
                className="p-2 text-slate-400 hover:text-blue-600 bg-white border border-slate-200 rounded-xl shadow-sm hover:shadow-md transition-all"
              >
                <RefreshCw className={cn('h-5 w-5', isDataLoading && 'animate-spin')} />
              </button>
            </Tooltip>
            {puedeExportar && (
              <ExportButton label="Exportar" onExportExcel={handleExportExcel} onExportPDF={handleExportPDF} />
            )}
          </div>
        </div>

        {/* Metricas */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[
            { label: 'Interes de Mora', value: formatCurrency(totalMora), cifra: totalMora, icon: <DollarSign className="h-5 w-5 text-rose-600" />, bg: 'bg-rose-50' },
            { label: 'Deuda Total Cartera', value: formatCurrency(totalDeuda), cifra: totalDeuda, icon: <AlertCircle className="h-5 w-5 text-amber-600" />, bg: 'bg-amber-50' },
            { label: 'Clientes Afectados', value: String(clientesAfectados), cifra: null, icon: <User className="h-5 w-5 text-sky-600" />, bg: 'bg-sky-50' },
            { label: 'Clientes Criticos', value: String(clientesCriticos), cifra: null, icon: <Flame className="h-5 w-5 text-rose-700" />, bg: 'bg-rose-100' },
          ].map(m => (
            <div key={m.label} className="bg-white/80 backdrop-blur-sm p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
              <div className={cn('p-2.5 rounded-xl shrink-0', m.bg)}>{m.icon}</div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{m.label}</p>
                {m.cifra != null ? (
                  <Cifra valor={m.cifra} tamano="grande" className="font-black text-slate-900 mt-0.5" />
                ) : (
                  <p className="text-lg sm:text-xl font-black text-slate-900 mt-0.5">{isStatsLoading ? '—' : m.value}</p>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Filtros nivel de mora */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            key="TODOS"
            onClick={() => setFiltroNivel('TODOS')}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border transition-all',
              filtroNivel === 'TODOS'
                ? 'bg-primary text-white border-primary shadow-sm'
                : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
            )}
          >
            <CircleDot className="h-3 w-3" />
            Todos
            <span className={cn(
              'ml-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-black',
              filtroNivel === 'TODOS' ? 'bg-white/20' : 'bg-slate-100 text-slate-500'
            )}>
              {cuentas.length}
            </span>
          </button>

          {NIVELES_MORA.map(key => {
            const cfg = NIVEL_COLORS[key]
            const count = porNivel[key] || 0
            const isActive = filtroNivel === key
            return (
              <button
                key={key}
                onClick={() => setFiltroNivel(key)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border transition-all',
                  isActive
                    ? cn(cfg?.badge, 'border-current shadow-sm')
                    : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                )}
              >
                <NivelIcon nivel={key} className="h-3 w-3" />
                {NIVEL_LABEL[key]}
                <span className={cn(
                  'ml-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-black',
                  isActive ? 'bg-white/30' : 'bg-slate-100 text-slate-500'
                )}>
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        {/* Filtros busqueda */}
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
          <div className="relative w-full min-w-0 md:flex-1">
            <Buscador
              etiqueta="Buscar por cliente, documento o préstamo..."
              valor={busqueda} cambiar={setBusqueda}
              buscando={isDataLoading}
              opciones={cuentas.flatMap(c => [c.cliente.nombre, c.numeroPrestamo, c.cliente.documento])}
            />
          </div>
          <div className="bg-slate-50 p-2 rounded-xl border border-slate-200 w-full md:w-auto">
            <FiltroRuta onRutaChange={(r) => setFiltroRuta(r)} selectedRutaId={filtroRuta} layout="wrap" showAllOption hideLabel />
          </div>
          <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-sm">
            <button aria-label="Ver como lista" onClick={() => setViewMode('list')} className={cn('p-2 rounded-lg transition-all', viewMode === 'list' ? 'bg-white text-primary shadow-sm' : 'text-slate-400')}>
              <List className="h-4 w-4" />
            </button>
            <button aria-label="Ver como cuadrícula" onClick={() => setViewMode('grid')} className={cn('p-2 rounded-lg transition-all', viewMode === 'grid' ? 'bg-white text-primary shadow-sm' : 'text-slate-400')}>
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Contenido */}
        {isDataLoading ? (
          <SkeletonTarjetas cantidad={6} />
        ) : cuentas.length === 0 ? (
          <div className="col-span-full text-center py-16 bg-white rounded-2xl border border-slate-200 border-dashed">
            <div className="shrink-0 inline-flex p-4 rounded-full bg-emerald-50 mb-4">
              <CheckCircle className="h-8 w-8 text-emerald-500" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-1">Todo en orden</h3>
            <p className="text-slate-500 font-medium">No se encontraron cuentas en mora con los filtros actuales.</p>
          </div>
        ) : viewMode === 'list' ? (

          /* LISTA */
          <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm border border-slate-200 overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-500">
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4 font-bold tracking-wider">Cliente</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Nivel Mora</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Ruta / Cobrador</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Deuda Total</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Interes Mora</th>
                    <th className="px-6 py-4 font-bold tracking-wider">Plazo</th>
                    {puedeVerPerfil && <th className="px-6 py-4 font-bold tracking-wider text-right">Perfil</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cuentasPagina.map(cuenta => {
                    const nivel = (cuenta.etiquetaMora || calcularNivelMora(cuenta)) as NivelMoraKey
                    const cfg = NIVEL_COLORS[nivel]
                    const cuotasVencidasUI = Number(cuenta.cuotasVencidas || 0)
                    return (
                      <tr key={cuenta.id} className="hover:bg-slate-50/50 transition-colors group">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center border border-slate-200 font-bold text-sm">
                              {cuenta.cliente.nombre.charAt(0)}
                            </div>
                            <div>
                              <div className="font-bold text-slate-900 group-hover:text-primary transition-colors">{cuenta.cliente.nombre}</div>
                              <div className="text-xs text-slate-500 font-mono">{cuenta.cliente.documento}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex flex-col gap-1">
                            <span className={cn('px-2.5 py-1 rounded-full text-[10px] font-black border inline-flex items-center gap-1.5 w-fit', cfg?.badge)}>
                              <NivelIcon nivel={nivel} className="h-3 w-3" />
                              {NIVEL_LABEL[nivel] ?? nivel} · {cuenta.diasMora}d
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium">{cuotasVencidasUI} cuota{cuotasVencidasUI !== 1 ? 's' : ''} vencida{cuotasVencidasUI !== 1 ? 's' : ''}</span>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="text-xs font-bold text-slate-700">{cuenta.ruta || 'Sin ruta'}</div>
                          <div className="text-[10px] text-slate-500">{cuenta.cobrador || 'Sin cobrador'}</div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="font-black text-slate-900">{formatCurrency(cuenta.montoTotalDeuda)}</div>
                          <div className="text-[10px] text-slate-400 uppercase tracking-tight">Saldo pendiente<AyudaContextual ayuda="saldoPendiente" de="el saldo pendiente" tamano="pequeno" /></div>
                        </td>
                        <td className="px-6 py-4">
                          {cuenta.montoMora > 0 ? (
                            <div>
                              <div className="font-black text-rose-600">{formatCurrency(cuenta.montoMora)}</div>
                              <div className="text-[10px] text-slate-400">Asignado</div>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-6 py-4">
                          <GracePeriodBadge
                            fechaVencimiento={cuenta.fechaVencimiento}
                            montoMora={cuenta.montoMora}
                            fechaProrroga={cuenta.fechaProrroga}
                            diasProrroga={cuenta.diasProrroga}
                            tieneProrroga={cuenta.tieneProrroga}
                          />
                        </td>
                        {puedeVerPerfil && (
                          <td className="px-6 py-4 text-right">
                            <Tooltip texto="Ver Perfil">
                              <button aria-label="Ver Perfil"
                                onClick={() => handleVerCliente(cuenta.cliente.id || cuenta.clienteId)}
                                className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                              >
                                <User className="w-4 h-4" />
                              </button>
                            </Tooltip>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {/* Móvil: cada cuenta es una tarjeta; lo secundario se despliega */}
            <div className="md:hidden divide-y divide-slate-100">
              {cuentasPagina.map(cuenta => {
                const nivel = (cuenta.etiquetaMora || calcularNivelMora(cuenta)) as NivelMoraKey
                const cfg = NIVEL_COLORS[nivel]
                const cuotasVencidasUI = Number(cuenta.cuotasVencidas || 0)
                return (
                  <TarjetaCuentaMora
                    key={cuenta.id}
                    cuenta={cuenta}
                    nivel={nivel}
                    cfg={cfg}
                    cuotasVencidas={cuotasVencidasUI}
                    puedeVerPerfil={puedeVerPerfil}
                    onVerPerfil={() => handleVerCliente(cuenta.cliente.id || cuenta.clienteId)}
                  />
                )
              })}
            </div>
            <Paginador
              pagina={paginaSegura}
              totalPaginas={totalPaginas}
              onCambiar={setPagina}
              resumen={
                hayTope
                  ? `${recibidas} de ${totales?.totalRegistros} cuentas en mora · afine la búsqueda o el filtro de ruta para ver el resto`
                  : `${recibidas} cuenta(s) en mora`
              }
              className="px-6 pb-4"
            />
          </div>

        ) : (
          <>
          {/* GRID */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {cuentasPagina.map(cuenta => {
              const nivel = (cuenta.etiquetaMora || calcularNivelMora(cuenta)) as NivelMoraKey
              const cfg = NIVEL_COLORS[nivel]
              const cuotasVencidasUI = Number(cuenta.cuotasVencidas || 0)
              return (
                <div key={cuenta.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-lg hover:-translate-y-1 transition-all duration-300 overflow-hidden flex flex-col group">
                  <div className={cn('h-1 w-full', cfg?.bar)} />

                  <div className="p-5 flex-1 space-y-4">
                    <div className="flex items-start justify-between">
                      <div className="min-w-0">
                        <div className="font-black text-slate-900 group-hover:text-primary transition-colors">{cuenta.cliente.nombre}</div>
                        <div className="text-xs text-slate-500 font-mono">{cuenta.cliente.documento}</div>
                      </div>
                      <span className={cn('px-2.5 py-1 rounded-full text-[10px] font-black border flex items-center gap-1', cfg?.badge)}>
                        <NivelIcon nivel={nivel} className="h-3 w-3" />
                        {NIVEL_LABEL[nivel] ?? nivel}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-sm">
                      <Clock className="h-4 w-4 text-slate-400" />
                      <span className="font-bold text-slate-700">{cuenta.diasMora} dias en mora</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500 text-xs">{cuotasVencidasUI} cuota{cuotasVencidasUI !== 1 ? 's' : ''}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-slate-50 p-3 rounded-xl min-w-0">
                        <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Deuda Total</p>
                        <Cifra valor={Number(cuenta.montoTotalDeuda)} tamano="normal" className="font-black text-slate-900" />
                      </div>
                      <div className={cn('p-3 rounded-xl min-w-0', cuenta.montoMora > 0 ? 'bg-rose-50' : 'bg-slate-50')}>
                        <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Interes Mora</p>
                        {cuenta.montoMora > 0 ? (
                          <Cifra valor={Number(cuenta.montoMora)} tamano="normal" className="font-black text-rose-600" />
                        ) : (
                          <p className="font-black text-slate-400 text-xs">—</p>
                        )}
                      </div>
                    </div>

                    {/* Ruta y Cobrador ocultos para simplificar */}
                    <div className="hidden text-xs text-slate-500">
                      <span className="font-bold text-slate-700">{cuenta.ruta || 'Sin ruta'}</span>
                      {cuenta.cobrador && <span> · {cuenta.cobrador}</span>}
                    </div>

                    <GracePeriodBadge
                      fechaVencimiento={cuenta.fechaVencimiento}
                      montoMora={cuenta.montoMora}
                      fechaProrroga={cuenta.fechaProrroga}
                      diasProrroga={cuenta.diasProrroga}
                      tieneProrroga={cuenta.tieneProrroga}
                    />
                  </div>

                  {puedeVerPerfil && (
                    <div className="px-5 pb-4">
                      <button
                        onClick={() => handleVerCliente(cuenta.cliente.id || cuenta.clienteId)}
                        className="w-full py-2 text-xs font-bold text-slate-600 bg-slate-50 rounded-xl hover:bg-blue-50 hover:text-blue-600 transition-colors border border-slate-200 flex items-center justify-center gap-1.5"
                      >
                        <User className="h-3.5 w-3.5" /> Ver Perfil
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
            onCambiar={setPagina}
            resumen={
              hayTope
                ? `${recibidas} de ${totales?.totalRegistros} cuentas en mora · afine la búsqueda o el filtro de ruta para ver el resto`
                : `${recibidas} cuenta(s) en mora`
            }
          />
          </>
        )}
      </div>

      {isClientModalOpen && selectedClientId && (
        <ClientePortalModal
          clientId={selectedClientId}
          onClose={() => setIsClientModalOpen(false)}
          rolUsuario={rol === 'COORDINADOR' ? 'coordinador' : rol === 'CONTADOR' ? 'contador' : rol === 'SUPERVISOR' ? 'supervisor' : 'admin'}
        />
      )}
    </div>
  )
}
