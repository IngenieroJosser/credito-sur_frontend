'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Banknote, CalendarDays, Calculator, ChevronRight, Loader2, Package, Save, SlidersHorizontal, UserRound } from 'lucide-react'
import { useNotification } from '@/components/providers/NotificationProvider'
import { useNotificaciones } from '@/components/providers/NotificacionesProvider'
import { CampoFecha } from '@/components/ui/CampoFecha'
import FieldLabel from '@/components/ui/FieldLabel'
import AyudaContextual from '@/components/ui/AyudaContextual'
import type { ClaveDeAyuda } from '@/lib/ayudas/textos-de-ayuda'
import TipoCreditoIndicador from '@/components/creditos/TipoCreditoIndicador'
import { Selector } from '@/components/ui/Selector'
import { SelectorConBusqueda } from '@/components/ui/SelectorConBusqueda'
import { Skeleton, SkeletonTexto } from '@/components/ui/Skeleton'
import CabeceraModal from '@/components/ui/CabeceraModal'
import Tooltip from '@/components/ui/Tooltip'
import { useAuth } from '@/hooks/useAuth'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { etiquetaTipoInteres, OPCIONES_TIPO_INTERES, tipoInteresRegistrado } from '@/lib/creditos/tipos-interes'
import { resolverTipoCreditoDeEntidad } from '@/lib/creditos/tipo-credito'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { normalizeDateKey } from '@/lib/rutas-core'
import { BARRA_DE_ARRASTRE, CUERPO_HOJA_MODAL, FONDO_HOJA_MODAL, PANEL_HOJA_MODAL, PIE_HOJA_MODAL } from '@/lib/ui/hoja-modal'
import { cn, formatCOPInputValue, formatCurrency, parseCOPInputToNumber } from '@/lib/utils'
import { articulosService, type Articulo, type OpcionCuotas } from '@/services/articulos-service'
import { prestamosService, type CambiosPlanAdministrativo, type CondicionesArticuloHistorico,
  type CorreccionCuotaObligacion, type SimulacionEdicionPrestamo, type TipoCambioPlan,
  type TratamientoExcedente } from '@/services/prestamos-service'
import type { Cuota, Prestamo } from '@/types/domain'
import { TipoAmortizacion } from '@/types/enums'

type Props = { id: string; onClose: () => void; onSuccess?: () => void }

const frecuencias = [
  { value: 'DIARIO', label: 'Diaria', porMes: 30 },
  { value: 'SEMANAL', label: 'Semanal', porMes: 4 },
  { value: 'QUINCENAL', label: 'Quincenal', porMes: 2 },
  { value: 'MENSUAL', label: 'Mensual', porMes: 1 },
]
const formatoPlazo = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2, useGrouping: false })
const estados = {
  ACTIVO: 'Activo',
  EN_MORA: 'En mora',
  PAGADO: 'Pagado',
  PENDIENTE_APROBACION: 'Pendiente de aprobación',
  BORRADOR: 'Borrador',
  INCUMPLIDO: 'Incumplido',
  PERDIDA: 'Pérdida',
}
const campo = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600'
const boton = 'min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50'
const campoCambiado = 'border-blue-400 bg-blue-50/60'
const pesosEditables = /^[\d.]*$/
const cuotasVacias: never[] = []

function importeEditado(valor: string) {
  return pesosEditables.test(valor) ? formatCOPInputValue(valor) : valor
}
const tonosEstado = {
  ACTIVO: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  EN_MORA: 'border-rose-200 bg-rose-50 text-rose-800',
  PAGADO: 'border-blue-200 bg-blue-50 text-blue-800',
  PENDIENTE_APROBACION: 'border-amber-200 bg-amber-50 text-amber-900',
  BORRADOR: 'border-slate-200 bg-slate-100 text-slate-700',
  INCUMPLIDO: 'border-rose-200 bg-rose-50 text-rose-800',
  PERDIDA: 'border-rose-200 bg-rose-50 text-rose-800',
}

function estiloCampo(cambio: boolean | undefined, invalido?: boolean) {
  return cn(campo, cambio && campoCambiado, invalido && 'border-rose-400 bg-rose-50')
}

type ImporteMostrable = number | string | null | undefined

function formatoNumero(valor: ImporteMostrable) {
  return valor == null || valor === '' || !Number.isFinite(Number(valor)) ? '—' : formatCurrency(valor)
}

function fechaCorta(valor?: string | null) {
  return normalizeDateKey(valor).split('-').reverse().join('/') || '—'
}

type Borrador = {
  capital: string
  inicial: string
  tasa: string
  cuotas: string
  plazo: string
  frecuencia: string
  tipo: TipoAmortizacion | ''
  notas: string
  precio: string
  articulo: string
  abonos: string
  inicio: string
  primerCobro: string
  primeraFutura: string
  /** Fecha registrada de la cuota móvil al abrir: la propuesta autollenada. */
  primeraFuturaBase: string
}

/** Componentes corregidos de una cuota, en texto editable (pesos). */
type CorreccionBorrador = { capital: string; interes: string; mora: string; pagado: string }
type CorreccionesBorrador = Record<string, CorreccionBorrador>

const tratamientosExcedente: { value: TratamientoExcedente; label: string; ayuda: string }[] = [
  { value: 'VENCIDAS', label: 'Cuotas vencidas', ayuda: 'Abona primero las obligaciones vencidas, de la más antigua a la más reciente.' },
  { value: 'CAPITAL', label: 'Capital', ayuda: 'Como un abono extraordinario: cubre lo exigible y luego prepaga capital desde la última cuota, condonando el interés no corrido.' },
  { value: 'SALDO_FAVOR', label: 'Saldo a favor', ayuda: 'Reconoce el dinero a favor del cliente sin aplicarlo a ninguna cuota.' },
  { value: 'DEVOLUCION', label: 'Devolución', ayuda: 'Registra la salida del dinero por caja cuando efectivamente se devuelve.' },
]

/** La cuota tiene historial que la hace "protegida": pagos, mora, prórroga o ya no está pendiente. */
function cuotaCorregible(cuota: Partial<Cuota>, hoy: string) {
  const efectiva = normalizeDateKey(cuota.fechaVencimientoProrroga ?? cuota.fechaVencimiento)
  return Boolean(cuota.id) && (Number(cuota.montoPagado ?? 0) > 0 ||
    (cuota.estado != null && cuota.estado !== 'PENDIENTE') ||
    Number(cuota.montoInteresMora ?? 0) > 0 || Boolean(cuota.fechaVencimientoProrroga) ||
    (efectiva !== '' && efectiva <= hoy))
}

function correccionesDeBorrador(
  cuotas: Partial<Cuota>[], borradorCorrecciones: CorreccionesBorrador,
): { lista: CorreccionCuotaObligacion[]; invalidas: boolean } {
  const porId = new Map(cuotas.flatMap((c) => (c.id ? [[c.id, c] as const] : [])))
  const lista: CorreccionCuotaObligacion[] = []
  let invalidas = false
  for (const [cuotaId, texto] of Object.entries(borradorCorrecciones)) {
    const cuota = porId.get(cuotaId)
    if (!cuota) continue
    const capital = parseCOPInputToNumber(texto.capital) ?? Number.NaN
    const interes = parseCOPInputToNumber(texto.interes) ?? Number.NaN
    const mora = parseCOPInputToNumber(texto.mora) ?? Number.NaN
    const registradoPagado = Number(cuota.montoPagado ?? 0)
    const pagado = texto.pagado === undefined ? registradoPagado : parseCOPInputToNumber(texto.pagado) ?? Number.NaN
    const cambio = capital !== Number(cuota.montoCapital ?? 0) || interes !== Number(cuota.montoInteres ?? 0) ||
      mora !== Number(cuota.montoInteresMora ?? 0) || pagado !== registradoPagado
    if (!cambio) continue
    const textos = [texto.capital, texto.interes, texto.mora,
      ...(texto.pagado === undefined ? [] : [texto.pagado])]
    const valida = textos.every((v) => pesosEditables.test(v)) &&
      [capital, interes, mora, pagado].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      capital + interes + mora > 0
    if (!valida) { invalidas = true; continue }
    lista.push({
      cuotaId, montoCapital: capital, montoInteres: interes, montoInteresMora: mora,
      // Solo viaja cuando difiere: enviarlo siempre haría que el backend lo
      // tratara como corrección de abonado y la rechazara en cuotas con pagos.
      ...(pagado !== registradoPagado ? { montoPagado: pagado } : {}),
    })
  }
  return { lista, invalidas }
}

function numeroDePlazo(texto?: string): number {
  return Number(texto?.replace(',', '.'))
}

/**
 * Lo abonado a las cuotas antes del sistema: el pool que la importación
 * distribuyó como supuesto histórico (en los artículos ya incluye el
 * efecto de la inicial). Es el MISMO valor que el backend espera en
 * `abonosPosterioresALaInicial` — la suma de `montoPagado` de las cuotas
 * menos lo que cubrieron los pagos reales (DetallePago). Sin este
 * pre-llenado el campo arrancaba vacío y había que adivinarlo: una cifra
 * distinta redistribuía el pool y dejaba cuotas pagadas sin abonado ni
 * fecha de pago.
 */
function abonadoHistoricoRegistrado(prestamo: Prestamo): number {
  const enCuotas = (prestamo.cuotas ?? []).reduce(
    (suma, cuota) => suma + Number(cuota.montoPagado ?? 0), 0)
  const pagadoReal = (prestamo.pagos ?? []).reduce(
    (suma, pago) => suma + (pago.detalles ?? []).reduce(
      (total, detalle) => total + Number(detalle.montoCapital ?? 0), 0), 0)
  return Math.max(0, Math.round(enCuotas - pagadoReal))
}

function datosIniciales(prestamo: Prestamo): Borrador {
  const tipo = tipoInteresRegistrado(prestamo.tipoAmortizacion)
  const plazo = resolverTipoCreditoDeEntidad(prestamo) === 'EFECTIVO' && tipo === TipoAmortizacion.INTERES_SIMPLE
    ? prestamo.plazoInteresMeses ?? prestamo.plazoMeses
    : prestamo.plazoMeses
  return {
    capital: prestamo.monto == null ? '' : formatCOPInputValue(String(Math.round(Number(prestamo.monto)))),
    inicial: prestamo.cuotaInicial == null ? '' : formatCOPInputValue(String(Math.round(Number(prestamo.cuotaInicial)))),
    tasa: prestamo.tasaInteres == null ? '' : String(prestamo.tasaInteres),
    cuotas: prestamo.cantidadCuotas == null ? '' : String(prestamo.cantidadCuotas),
    plazo: plazo == null ? '' : formatoPlazo.format(plazo),
    frecuencia: prestamo.frecuenciaPago || '',
    tipo,
    notas: prestamo.notas ?? '',
    precio: prestamo.precioVentaArticulo != null && Number.isSafeInteger(Number(prestamo.precioVentaArticulo))
      ? formatCOPInputValue(String(Number(prestamo.precioVentaArticulo))) : '',
    articulo: prestamo.producto?.id ?? '',
    abonos: formatCOPInputValue(String(abonadoHistoricoRegistrado(prestamo))),
    inicio: normalizeDateKey(prestamo.fechaInicio),
    primerCobro: normalizeDateKey(prestamo.fechaPrimerCobro ?? prestamo.cuotas?.[0]?.fechaVencimiento),
    primeraFutura: '',
    primeraFuturaBase: '',
  }
}

type Carga = { credito: Prestamo; opciones: OpcionCuotas[] }
type Resultado = { clave: string; plan: SimulacionEdicionPrestamo } | { clave: string; error: string }
type Peticion = { modo: 'articulo'; datos: CondicionesArticuloHistorico }
  | { modo: 'administrativo' | 'ordinario'; datos: CambiosPlanAdministrativo }

function simularSolicitud(id: string, entrada: Peticion) {
  if (entrada.modo === 'articulo') {
    return prestamosService.simularCorreccionArticuloHistorico(id, entrada.datos).then(({ huella, plan, propuestaCalendario, estadoNuevo }) => ({
      huella, totalFinal: plan.despues.monto, interesTotal: 0, saldoPendiente: plan.despues.saldo,
      pagado: plan.despues.pagado, plazoInteresMeses: null,
      abonosHistoricos: plan.abonadoHistoricoDespues,
      pagosPosteriores: plan.pagosPosterioresConservados,
      estadoPropuesto: estadoNuevo,
      cuotaProyectada: propuestaCalendario?.futuras[0]?.monto ?? plan.cambios[0]?.despues.monto ?? null,
      cuotasConservadas: propuestaCalendario?.conservadas,
      cuotas: [...plan.cambios.slice(0, propuestaCalendario?.conservadas ?? plan.cambios.length).map(({ despues: c }) => ({
        numeroCuota: c.numero, fechaVencimiento: c.vence, monto: c.monto, montoCapital: c.monto, montoInteres: 0, montoPagado: c.pagado,
      })), ...(propuestaCalendario?.futuras ?? [])],
    }))
  }
  if (entrada.modo === 'administrativo') return prestamosService.simularPlanAdministrativo(id, entrada.datos)
  return prestamosService.simularEdicion(id, entrada.datos)
}

function cambiosAdministrativos(actual: Borrador, original: Borrador, esArticulo: boolean, cambios: CambiosPlanAdministrativo) {
  if (esArticulo && actual.precio !== original.precio) cambios.precioPactado = String(parseCOPInputToNumber(actual.precio))
  if (esArticulo && actual.articulo !== original.articulo) cambios.productoId = actual.articulo
  if (actual.inicio !== original.inicio) cambios.fechaInicio = actual.inicio
  if (actual.primerCobro !== original.primerCobro) cambios.fechaPrimerCobro = actual.primerCobro
  if (actual.primeraFutura && actual.primeraFutura !== actual.primeraFuturaBase) {
    cambios.fechaSiguienteCuota = actual.primeraFutura
  }
}

function condicionesEditadas(actual: Borrador, original: Borrador, esArticulo: boolean, admin: boolean): CambiosPlanAdministrativo {
  const cambios: CambiosPlanAdministrativo = {}
  if ((!esArticulo || !admin) && actual.capital !== original.capital) cambios.monto = parseCOPInputToNumber(actual.capital)
  if (actual.cuotas !== original.cuotas) cambios.cantidadCuotas = Number(actual.cuotas)
  if (numeroDePlazo(actual.plazo) !== numeroDePlazo(original.plazo)) cambios.plazoMeses = numeroDePlazo(actual.plazo)
  if (actual.frecuencia !== original.frecuencia) cambios.frecuenciaPago = actual.frecuencia
  if (esArticulo && actual.inicial !== original.inicial) cambios.cuotaInicial = parseCOPInputToNumber(actual.inicial)
  if (!esArticulo && Number(actual.tasa) !== Number(original.tasa)) cambios.tasaInteres = Number(actual.tasa)
  if (!esArticulo && actual.tipo !== original.tipo && actual.tipo) cambios.tipoAmortizacion = actual.tipo
  if (admin) cambiosAdministrativos(actual, original, esArticulo, cambios)
  return cambios
}

function valorAnterior(actual: number | null | undefined, registrado: number | string | null | undefined) {
  if (registrado == null || !Number.isFinite(Number(registrado))) return undefined
  return actual == null || Number(actual) !== Number(registrado) ? formatoNumero(registrado) : undefined
}

function ResumenImporte({ etiqueta, valor, anterior, nota, ayuda, proyectado }: {
  etiqueta: string; valor: string; anterior?: string; nota?: string
  ayuda?: ClaveDeAyuda; proyectado?: boolean
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-slate-600">
        {etiqueta}
        {ayuda && <AyudaContextual ayuda={ayuda} de={etiqueta.toLowerCase()} tamano="pequeno" />}
      </dt>
      <dd className={cn('mt-1 break-words text-lg font-bold tabular-nums', proyectado ? 'text-emerald-800' : 'text-slate-900')}>{valor}</dd>
      {anterior && <dd className="mt-0.5 break-words text-xs text-slate-600">Registrado: {anterior}</dd>}
      {nota && <dd className="mt-0.5 break-words text-xs text-slate-600">{nota}</dd>}
    </div>
  )
}

function etiquetaPlazoEnMeses(plazo?: string | null): string {
  if (!plazo) return '—'
  return `${plazo} ${numeroDePlazo(plazo) === 1 ? 'mes' : 'meses'}`
}

function placeholderPlazoMeses(plazo?: string | null): string {
  return plazo ? `${plazo} meses` : 'Seleccionar plazo'
}

function capitalParaResumen(
  esArticulo: boolean,
  admin: boolean,
  editaPrecio: boolean,
  capitalValido: boolean,
  capital: number,
  montoCambio: number | string | null | undefined,
  montoCredito: number | string | null | undefined,
): number | string | null | undefined {
  if (!capitalValido) return null
  if (esArticulo && admin && editaPrecio) return capital
  return montoCambio ?? montoCredito
}

function estadoProyeccionTexto(opciones: {
  errorParametros: boolean
  calculando: boolean
  conCalendario: boolean
  hayPlan: boolean
  nuevaInicial: unknown
}): string {
  if (opciones.errorParametros) return 'Datos por corregir'
  if (opciones.calculando) return 'Calculando proyección…'
  if (opciones.conCalendario) return opciones.hayPlan ? 'Proyección sin guardar' : 'Proyección no disponible'
  if (opciones.nuevaInicial !== undefined) return 'Cuota inicial sin guardar'
  return 'Plan registrado'
}

function textoEstadoAprobacion(estado?: string | null): string | null {
  if (estado === 'APROBADO') return 'Aprobado'
  if (estado === 'PENDIENTE') return 'Pendiente de aprobación'
  if (estado === 'RECHAZADO') return 'Rechazado'
  return null
}

function anteriorCuotaInicial(
  esArticulo: boolean,
  nuevaInicial: number | null | undefined,
  cuotaInicialRegistrada: number | string | null | undefined,
  cambiaCalendario: boolean,
  interes: number | null | undefined,
  interesRegistrado: number | string | null | undefined,
): string | undefined {
  if (esArticulo) {
    return nuevaInicial !== undefined ? valorAnterior(nuevaInicial, cuotaInicialRegistrada) : undefined
  }
  return cambiaCalendario ? valorAnterior(interes, interesRegistrado) : undefined
}

function etiquetaPrimeraCuota(cuotasConservadas: number | boolean | null | undefined, cambiaCalendario: boolean): string {
  if (cuotasConservadas) return 'Próxima cuota ajustada'
  return cambiaCalendario ? 'Primera cuota proyectada' : 'Primera cuota registrada'
}

function textoAvisoEstadoCredito(
  corrigeLiquidado: boolean,
  bloqueado: boolean,
  bloqueo: string | null | undefined,
  puedeReabrirCerrado: boolean,
): string {
  if (corrigeLiquidado) return 'Crédito liquidado. Corrija la cuota y revise la simulación. Solo se reabrirá al guardar si queda saldo pendiente.'
  if (!bloqueado) return 'El ajuste del plan conserva las cuotas con historial y recalcula las futuras.'
  if (bloqueo) return bloqueo
  return puedeReabrirCerrado
    ? 'El crédito está cerrado. Puede corregir las observaciones o reabrirlo con un motivo para ajustar importes y condiciones; los pagos y asientos se conservan.'
    : 'El crédito está cerrado. Solo se pueden editar las observaciones.'
}

export default function EditarPrestamoModal({ id, onClose, onSuccess }: Props) {
  const titulo = useId()
  const { user } = useAuth()
  const { showNotification } = useNotification()
  const { refreshNotificaciones } = useNotificaciones()
  const [carga, setCarga] = useState<Carga | null>(null)
  const [articulos, setArticulos] = useState<Articulo[]>([])
  const [borrador, setBorrador] = useState<Borrador | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [intentoCarga, setIntentoCarga] = useState(0)
  const [guardando, setGuardando] = useState(false)
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null)
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [intentoSimular, setIntentoSimular] = useState(0)
  const [verPlanCompleto, setVerPlanCompleto] = useState(false)
  const [verRegistrado, setVerRegistrado] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [tipoCambio, setTipoCambio] = useState<TipoCambioPlan>('CORRECCION')
  const [huellaAutorizada, setHuellaAutorizada] = useState<string | null>(null)
  const [reabriendo, setReabriendo] = useState(false)
  const [motivoReapertura, setMotivoReapertura] = useState('')
  const [errorReapertura, setErrorReapertura] = useState<string | null>(null)
  const [correcciones, setCorrecciones] = useState<CorreccionesBorrador>({})
  const [tratamientoExcedente, setTratamientoExcedente] = useState<TratamientoExcedente>('VENCIDAS')
  const [regenerarCalendario, setRegenerarCalendario] = useState(false)
  const [reconstruirPlan, setReconstruirPlan] = useState(false)
  const motivoRef = useRef<HTMLTextAreaElement>(null)
  const confirmacionRef = useRef<HTMLFieldSetElement>(null)
  const guardandoRef = useRef(false)
  const cerrar = () => { if (!guardandoRef.current) onClose() }
  const { contenedorRef, propsDialogo, capa } = useModalDialog({ onClose: cerrar })

  useEffect(() => {
    const anterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = anterior }
  }, [])

  useEffect(() => {
    let vigente = true
    async function cargar() {
      try {
        const credito = await prestamosService.obtenerPrestamoPorId(id)
        if (!vigente) return
        setCarga({ credito, opciones: [] })
        setBorrador(datosIniciales(credito))
        if (resolverTipoCreditoDeEntidad(credito) !== 'ARTICULO' || !credito.producto?.id || credito.motivoBloqueoPlan) return
        try {
          const articulo = await articulosService.obtenerArticuloPorId(credito.producto.id)
          if (vigente) setCarga({ credito, opciones: articulo?.opcionesCuotas ?? [] })
        } catch {
          // El plazo numérico se puede editar sin depender del catálogo.
        }
      } catch (error) {
        if (vigente) setErrorCarga(mensajeDeError(error, 'No se pudo cargar el crédito.'))
      }
    }
    void cargar()
    return () => { vigente = false }
  }, [id, intentoCarga])

  const credito = carga?.credito.id === id ? carga.credito : null
  const original = useMemo(() => credito ? datosIniciales(credito) : null, [credito])
  const tipoCredito = resolverTipoCreditoDeEntidad(credito)
  const esArticulo = tipoCredito === 'ARTICULO'
  const bloqueo = credito?.motivoBloqueoPlan
  const admin = user?.rol === 'ADMIN' || user?.rol === 'SUPER_ADMINISTRADOR'
  const estadoCerrado = credito?.estado === 'PAGADO' || credito?.estado === 'PERDIDA' || credito?.estado === 'INCUMPLIDO'
  const puedeReabrirCerrado = admin && credito?.estado === 'INCUMPLIDO'
  const corrigeLiquidado = admin && credito?.estado === 'PAGADO'
  const permiteCorregirCuotas = admin && (!estadoCerrado || corrigeLiquidado)
  const bloqueado = estadoCerrado || Boolean(bloqueo && !admin)
  const articuloHistorico = admin && esArticulo && Boolean(credito?.cargaHistoricaEn)
  const cambios = useMemo(() => borrador && original && !bloqueado
    ? condicionesEditadas(borrador, original, esArticulo, admin) : {}, [borrador, original, bloqueado, esArticulo, admin])
  const cuotasRegistradas = credito?.cuotas ?? cuotasVacias
  const hoyKey = normalizeDateKey(new Date().toISOString())
  const esCargaHistorica = Boolean(credito?.cargaHistoricaEn)
  const cuotasCorregibles = permiteCorregirCuotas
    ? cuotasRegistradas.filter((c) => esCargaHistorica || cuotaCorregible(c, hoyKey)) : []
  const correccionParsed = useMemo(
    () => credito ? correccionesDeBorrador(cuotasRegistradas, correcciones) : { lista: [], invalidas: false },
    [credito, cuotasRegistradas, correcciones],
  )
  const hayCorrecciones = correccionParsed.lista.length > 0
  const correccionesInvalidas = correccionParsed.invalidas ||
    Object.values(correcciones).some((c) => !pesosEditables.test(c.capital) || !pesosEditables.test(c.interes) ||
      !pesosEditables.test(c.mora) || (c.pagado !== undefined && !pesosEditables.test(c.pagado)))
  const cambiosConCorrecciones = useMemo<CambiosPlanAdministrativo>(() => ({
    ...cambios,
    ...(hayCorrecciones ? {
      correccionesCuotas: correccionParsed.lista,
      tratamientoExcedente,
    } : {}),
  }), [cambios, hayCorrecciones, correccionParsed.lista, tratamientoExcedente])
  const { cuotaInicial: nuevaInicial, ...cambiosCalendario } = cambios
  // `abonos` viene pre-llenado con el pool registrado: solo cuenta como
  // cambio cuando el usuario lo movió, no por estar escrito.
  const abonosCambiados = Boolean(borrador && original && borrador.abonos !== original.abonos)
  const corrigeImportes = articuloHistorico && !bloqueado &&
    Boolean(cambios.precioPactado !== undefined || nuevaInicial !== undefined || abonosCambiados)
  // La corrección de cuotas no se combina con la corrección de importes del
  // artículo histórico (precio/inicial/abonos): son dos endpoints distintos.
  const correccionesCompatibles = !corrigeImportes || (!hayCorrecciones && cambios.productoId === undefined)
  // Reconstrucción del plan histórico: reemplazo total de las cuotas por el
  // plan recién calculado. Solo admite número de cuotas, frecuencia y
  // primer vencimiento — el dinero del crédito no se toca.
  const CLAVES_RECONSTRUCCION = new Set(['cantidadCuotas', 'frecuenciaPago', 'fechaPrimerCobro'])
  const cambiosReconstruibles = admin && !bloqueado && Boolean(credito?.cargaHistoricaEn) &&
    !corrigeImportes && !hayCorrecciones &&
    Object.keys(cambios).every((k) => CLAVES_RECONSTRUCCION.has(k))
  const reconstruirForzado = cambiosReconstruibles && reconstruirPlan
  const cambiaCalendario = Object.keys(cambiosCalendario).length > 0 || corrigeImportes || hayCorrecciones ||
    (admin && nuevaInicial !== undefined) || reconstruirForzado
  const puedeEditarNotas = admin || !bloqueo
  const cambiaNotas = Boolean(puedeEditarNotas && borrador && original && borrador.notas !== original.notas)
  // Corrección exclusivamente de calendario: solo aplica a créditos de
  // carga histórica cuando el único cambio es de fechas/frecuencia. El
  // backend la ejecuta por un camino propio que conserva todas las cuotas
  // protegidas (abonos históricos, pagos reales, prórrogas).
  const CLAVES_SOLO_CALENDARIO = new Set(['fechaInicio', 'fechaPrimerCobro', 'frecuenciaPago'])
  const cambiosNoCalendario = Object.keys(cambios).some((k) => !CLAVES_SOLO_CALENDARIO.has(k)) ||
    corrigeImportes || hayCorrecciones
  const regenerarForzado = admin && Boolean(credito?.cargaHistoricaEn) && regenerarCalendario &&
    !cambiosNoCalendario && !reconstruirForzado
  const hayCambios = cambiaCalendario || regenerarForzado || nuevaInicial !== undefined || cambiaNotas
  const validarCondiciones = Boolean(borrador && cambiaCalendario)
  const precioPactado = parseCOPInputToNumber(borrador?.precio ?? '')
  const inicialCapturada = parseCOPInputToNumber(borrador?.inicial ?? '')
  const editaPrecio = cambios.precioPactado !== undefined || nuevaInicial !== undefined && admin
  const capital = editaPrecio && esArticulo ? precioPactado - inicialCapturada : parseCOPInputToNumber(borrador?.capital ?? '')
  const capitalValido = !validarCondiciones || (Number.isSafeInteger(capital) && capital > 0)
  const cantidadCuotas = Number(borrador?.cuotas)
  const cuotasValidas = !validarCondiciones || (Number.isInteger(cantidadCuotas) && cantidadCuotas >= 1 && cantidadCuotas <= 1000)
  const plazo = numeroDePlazo(borrador?.plazo)
  const plazoValido = !validarCondiciones || (Number.isFinite(plazo) && plazo >= 1 &&
    (esArticulo ? Number.isSafeInteger(plazo) : /^\d+([,.]\d{1,2})?$/.test(borrador?.plazo ?? '')))
  const tasaValida = !validarCondiciones || esArticulo || (Boolean(borrador?.tasa) && Number.isFinite(Number(borrador?.tasa)))
  const { precioPactado: _precioCambio, productoId: _articuloCambio, ...calendarioArticulo } = cambiosCalendario
  const faltaImporte = (corrigeImportes && (!borrador?.abonos || !borrador.inicial || !borrador.precio)) ||
    (editaPrecio && admin && (!borrador?.precio || !borrador.inicial))
  const fechaVacia = Object.entries(cambiosCalendario).some(([k, valor]) => k.startsWith('fecha') && !valor)
  const importeInvalido = Boolean(borrador && cambiaCalendario && [
    esArticulo && admin ? borrador.precio : borrador.capital, ...(esArticulo ? [borrador.inicial, borrador.abonos] : []),
  ].some(i => !pesosEditables.test(i)))
  const errorParametros = !capitalValido || !cuotasValidas || !plazoValido || !tasaValida || faltaImporte || fechaVacia || importeInvalido
  const notasEditadas = cambiaNotas && borrador ? { notas: borrador.notas } : {}
  const soloCalendario = admin && Boolean(credito?.cargaHistoricaEn) && cambiaCalendario && !reconstruirForzado &&
    !corrigeImportes && !hayCorrecciones &&
    Object.keys(cambios).length > 0 && Object.keys(cambios).every((k) => CLAVES_SOLO_CALENDARIO.has(k))
  let peticion: Peticion | null = null
  const peticionInvalida = (!cambiaCalendario && !regenerarForzado) || errorParametros || !correccionesCompatibles || correccionesInvalidas
  if (!peticionInvalida) {
    if (corrigeImportes) {
      peticion = { modo: 'articulo', datos: { precio: precioPactado, inicial: inicialCapturada,
        abonosPosterioresALaInicial: parseCOPInputToNumber(borrador!.abonos), version: credito?.version, ...notasEditadas,
        ...(Object.keys(calendarioArticulo).length > 0 ? { calendario: calendarioArticulo } : {}),
      } }
    } else if (reconstruirForzado) {
      peticion = { modo: 'administrativo', datos: {
        version: credito?.version,
        cantidadCuotas: Number(borrador!.cuotas),
        ...(cambios.frecuenciaPago !== undefined ? { frecuenciaPago: cambios.frecuenciaPago } : {}),
        ...(cambios.fechaPrimerCobro !== undefined ? { fechaPrimerCobro: cambios.fechaPrimerCobro } : {}),
        ...notasEditadas,
        reconstruirPlan: true,
      } }
    } else {
      peticion = { modo: admin ? 'administrativo' : 'ordinario', datos: {
        ...(admin ? { ...cambiosConCorrecciones, ...notasEditadas } : cambiosCalendario), version: credito?.version,
        ...((regenerarForzado || soloCalendario) && cambios.fechaPrimerCobro === undefined ? { fechaPrimerCobro: borrador!.primerCobro } : {}),
        ...(regenerarForzado && cambios.frecuenciaPago === undefined ? { frecuenciaPago: borrador!.frecuencia } : {}),
        ...(soloCalendario || regenerarForzado ? { soloCalendario: true } : {}),
      } }
    }
  }
  const solicitud = peticion ? JSON.stringify(peticion) : ''
  const clave = solicitud && `${id}:${intentoSimular}:${solicitud}`

  useEffect(() => {
    if (!esArticulo || !admin || estadoCerrado) return
    let vigente = true
    articulosService.obtenerArticulos()
      .then((lista) => { if (vigente) setArticulos(lista) })
      .catch(() => { /* El selector queda deshabilitado si el catálogo no carga. */ })
    return () => { vigente = false }
  }, [esArticulo, admin, estadoCerrado])

  useEffect(() => {
    if (!solicitud) return
    let vigente = true
    const timeout = setTimeout(() => {
      const entrada = JSON.parse(solicitud) as Peticion
      const simulacion = simularSolicitud(id, entrada)
      void simulacion
        .then((plan) => { if (vigente) setResultado({ clave, plan }) })
        .catch((error) => {
          if (vigente) setResultado({ clave, error: mensajeDeError(error, 'No se pudo calcular el nuevo plan.') })
        })
    }, 350)
    return () => { vigente = false; clearTimeout(timeout) }
  }, [id, clave, solicitud])

  const respuesta = clave && resultado?.clave === clave ? resultado : null
  const plan = respuesta && 'plan' in respuesta ? respuesta.plan : null
  const errorPlan = respuesta && 'error' in respuesta ? respuesta.error : null
  const calculando = Boolean(clave && !respuesta)
  const conCalendario = cambiaCalendario || regenerarForzado
  const mostrarProyectado = conCalendario && !verRegistrado
  const filas: Array<Partial<Cuota>> = mostrarProyectado ? (plan?.cuotas ?? []) : cuotasRegistradas
  const filasVisibles = verPlanCompleto ? filas : filas.slice(0, 5)
  const interesRegistrado = credito?.interesTotal
  const totalRegistrado = credito?.montoTotal ??
    (credito?.monto != null && interesRegistrado != null ? Number(credito.monto) + Number(interesRegistrado) : null)
  const primeraCuotaRegistrada = cuotasRegistradas[0]?.monto
  const siguienteRegistrada = cuotasRegistradas[plan?.cuotasConservadas ?? 0]?.monto
  const interes = conCalendario ? plan?.interesTotal : interesRegistrado
  const total = conCalendario ? plan?.totalFinal : totalRegistrado
  const primeraCuota = conCalendario ? plan?.cuotaProyectada : primeraCuotaRegistrada
  const plazoDeCalculo = conCalendario ? plan?.plazoInteresMeses : credito?.plazoInteresMeses
  const estadoProyeccion = estadoProyeccionTexto({
    errorParametros, calculando, conCalendario, hayPlan: Boolean(plan), nuevaInicial,
  })
  const cantidadCambios = Object.keys(cambios).length + Number(cambiaNotas) + Number(hayCorrecciones) +
    Number(regenerarForzado) + Number(reconstruirForzado)
  const estado = credito?.estadoEfectivo ?? credito?.estado
  const estadoAprobacion = textoEstadoAprobacion(credito?.estadoAprobacion)
  const ajusteCartera = plan?.ajusteCartera
  const ajusteVenta = plan?.ajusteVenta
  const cambioArticulo = plan?.cambioArticulo
  const requiereAutorizacion = Boolean(ajusteCartera || ajusteVenta || cambioArticulo || reconstruirForzado ||
    plan?.ajusteCorreccion || (plan?.correccionesCuotas?.length ?? 0) > 0 ||
    (plan?.excedente?.total ?? 0) > 0)
  const autorizaAjuste = Boolean(plan?.huella && huellaAutorizada === plan.huella && tipoCambio === 'CORRECCION')
  const puedeGuardar = Boolean(credito && hayCambios && !guardando && (!conCalendario || (plan && (!admin || plan.huella))) &&
    (!requiereAutorizacion || autorizaAjuste))
  // El botón deshabilitado debe decir por qué: en móvil el motivo suele estar
  // muy abajo en el scroll y sin esta pista parece un bloqueo sin explicación.
  const motivoBloqueo = !puedeGuardar && hayCambios && !guardando ? (
    errorPlan ? errorPlan
      : errorParametros ? 'Corrige los datos marcados para habilitar el guardado.'
        : calculando ? 'Calculando la proyección del plan…'
          : conCalendario && !plan ? 'Revisa los campos marcados: el plan aún no se puede proyectar.'
            : requiereAutorizacion && !autorizaAjuste
              ? 'Falta autorizar el ajuste y escribir el motivo en «Confirmar el cambio».'
              : null
  ) : null
  // Cuando la proyección pide autorización, el cuadro está muy abajo en el
  // scroll de la hoja: hay que llevarlo a la vista o el botón parece bloqueado
  // sin motivo. Se repite si cambia la huella (nueva simulación).
  const huellaVistaRef = useRef<string | null>(null)
  useEffect(() => {
    if (!requiereAutorizacion || !plan?.huella || huellaVistaRef.current === plan.huella) return
    huellaVistaRef.current = plan.huella
    const nodo = confirmacionRef.current
    if (nodo && typeof nodo.scrollIntoView === 'function') {
      nodo.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [requiereAutorizacion, plan?.huella])
  const pideMotivo = conCalendario && admin
  const totalPagado = corrigeImportes ? plan?.pagado : credito?.totalPagado
  const inicialPropuesta = esArticulo ? (nuevaInicial ?? credito?.cuotaInicial) : 0
  const totalRecibido = totalPagado != null && inicialPropuesta != null ? Number(totalPagado) + Number(inicialPropuesta) : null
  const tieneFechasProtegidas = Boolean(bloqueo || credito?.cuotasVencidas)
  // La primera cuota que el tramo futuro puede mover: la primera sin
  // protección —sin pagos, mora, prórroga ni vencida—, con la misma regla
  // que `cuotaCorregible` usa para reconocer la protección.
  const cuotaTramoFuturo = tieneFechasProtegidas
    ? cuotasRegistradas.find((c) => Boolean(c.id) && !cuotaCorregible(c, hoyKey))
    : undefined
  // Propuesta automática del vencimiento de la primera cuota móvil: la fecha
  // que ya tiene registrada. Se propone, no se impone — el campo queda
  // editable y solo viaja al backend si el usuario la cambia.
  const propuestaTramoFuturo = cuotaTramoFuturo
    ? normalizeDateKey(cuotaTramoFuturo.fechaVencimientoProrroga ?? cuotaTramoFuturo.fechaVencimiento)
    : ''
  useEffect(() => {
    if (!credito || !admin || !tieneFechasProtegidas || !cuotaTramoFuturo || !propuestaTramoFuturo) return
    setBorrador((prev) => prev?.primeraFutura === ''
      ? { ...prev, primeraFutura: propuestaTramoFuturo, primeraFuturaBase: propuestaTramoFuturo }
      : prev)
  }, [credito, admin, tieneFechasProtegidas, cuotaTramoFuturo?.id, propuestaTramoFuturo])
  const filaEstadoComparar = plan?.estadoPropuesto && estado && plan.estadoPropuesto !== estado
    ? [['Estado', estados[estado] ?? estado, estados[plan.estadoPropuesto]]]
    : []
  const filaArticuloComparar = plan?.cambioArticulo
    ? [['Artículo', plan.cambioArticulo.nombreAnterior ?? '—', `${plan.cambioArticulo.nombreNuevo} (${plan.cambioArticulo.unidades} und)`]]
    : []
  const comparar = plan && borrador && original ? [
    [plan.cuotasConservadas ? 'Siguiente cuota ajustada' : 'Valor de cuota', formatoNumero(siguienteRegistrada), formatoNumero(primeraCuota)],
    ['Cantidad de cuotas', original.cuotas || '—', String(plan.cuotas.length)],
    ['Frecuencia', ...[original.frecuencia, borrador.frecuencia].map(f => frecuencias.find(o => o.value === f)?.label ?? '—')],
    ['Plazo', ...[original.plazo, borrador.plazo].map(etiquetaPlazoEnMeses)],
    ['Primer vencimiento', fechaCorta(cuotasRegistradas[0]?.fechaVencimientoProrroga ?? cuotasRegistradas[0]?.fechaVencimiento),
      fechaCorta(plan.cuotas[0]?.fechaVencimientoProrroga ?? plan.cuotas[0]?.fechaVencimiento)],
    ...filaEstadoComparar,
    ...filaArticuloComparar,
    ['Último vencimiento', fechaCorta(cuotasRegistradas.at(-1)?.fechaVencimientoProrroga ?? cuotasRegistradas.at(-1)?.fechaVencimiento),
      fechaCorta(plan.cuotas.at(-1)?.fechaVencimientoProrroga ?? plan.cuotas.at(-1)?.fechaVencimiento)],
  ] : []
  const diferencias = plan ? (() => {
    const indexar = (cuotas: Partial<Cuota>[]) => new Map(cuotas.flatMap((c): Array<readonly [number, Partial<Cuota>]> => {
      if (c.numeroCuota === undefined) return []
      return [[c.numeroCuota, c]]
    }))
    const anteriores = indexar(cuotasRegistradas)
    const nuevas = indexar(plan.cuotas)
    return [...new Set([...anteriores.keys(), ...nuevas.keys()])].map(n => {
      const antes = anteriores.get(n)
      const nueva = nuevas.get(n)
      const vence = fechaCorta(antes?.fechaVencimientoProrroga ?? antes?.fechaVencimiento)
      const venceNuevo = fechaCorta(nueva?.fechaVencimientoProrroga ?? nueva?.fechaVencimiento)
      return { n, antes: formatoNumero(antes?.monto), despues: formatoNumero(nueva?.monto), vence, venceNuevo }
    }).filter(c => c.antes !== c.despues || c.vence !== c.venceNuevo)
  })() : []

  function cambiar<K extends keyof Borrador>(campo: K, valor: Borrador[K]) {
    setErrorGuardar(null)
    setBorrador((prev) => prev && { ...prev, [campo]: valor })
  }

  function cambiarPlanArticulo(meses: number, frecuencia: string, precio?: number) {
    setErrorGuardar(null)
    setBorrador((prev) => {
      if (!prev) return prev
      const factor = frecuencias.find((opcion) => opcion.value === frecuencia)?.porMes
      return {
        ...prev, plazo: String(meses), frecuencia,
        cuotas: factor ? String(meses * factor) : prev.cuotas,
        precio: admin && precio !== undefined ? formatCOPInputValue(String(Math.round(precio))) : prev.precio,
        capital: precio === undefined || admin ? prev.capital
          : formatCOPInputValue(String(Math.max(0, Math.round(precio - parseCOPInputToNumber(prev.inicial))))),
      }
    })
  }

  async function reabrirCredito() {
    if (!credito || reabriendo || motivoReapertura.trim().length < 10) return
    setReabriendo(true)
    setErrorReapertura(null)
    try {
      await prestamosService.reabrirCreditoCerrado(id, motivoReapertura.trim())
      showNotification('success', 'El crédito volvió a la operación. Ábralo de nuevo para corregirlo.', 'Crédito reabierto')
      void Promise.resolve().then(refreshNotificaciones).catch(() => {})
      onSuccess?.()
      onClose()
    } catch (error) {
      setErrorReapertura(mensajeDeError(error, 'No se pudo reabrir el crédito.', { operacionFinanciera: true }))
    } finally {
      setReabriendo(false)
    }
  }

  async function ejecutarGuardado() {
    const confirmacion = { motivo: motivo.trim(), tipoCambio, huella: plan?.huella ?? '' }
    if (peticion?.modo === 'articulo') {
      return prestamosService.confirmarCorreccionArticuloHistorico(id, { ...peticion.datos, ...confirmacion, tipoCambio: 'CORRECCION' })
    }
    if (peticion?.modo === 'administrativo') {
      return prestamosService.confirmarPlanAdministrativo(id, { ...peticion.datos, ...confirmacion,
          ...(requiereAutorizacion && { autorizaAjusteCartera: autorizaAjuste }) })
    }
    return prestamosService.actualizarPrestamo(id, {
      ...cambios,
      ...(cambiaNotas ? { notas: borrador!.notas } : {}),
      version: credito!.version,
    })
  }

  async function exportarContratoTrasEdicion() {
    if (admin || !esArticulo || (!cambiaCalendario && nuevaInicial === undefined)) return
    try {
      const { exportService } = await import('@/services/export-service')
      await exportService.exportContrato(id)
    } catch (error) {
      showNotification('warning', mensajeDeError(error, 'No se pudo descargar el contrato actualizado.'), 'Contrato')
    }
  }

  async function guardar(evento: React.FormEvent) {
    evento.preventDefault()
    if (!puedeGuardar || guardandoRef.current || !credito || !borrador) return
    if (pideMotivo && motivo.trim().length < 10) {
      setErrorGuardar('Ingrese un motivo de al menos 10 caracteres.')
      motivoRef.current?.focus()
      return
    }
    guardandoRef.current = true
    setGuardando(true)
    setErrorGuardar(null)
    try {
      const actualizado = await ejecutarGuardado()
      if (!actualizado) {
        showNotification('info', 'Los cambios quedaron pendientes de sincronización.', 'Sin conexión')
        onClose()
        return
      }
      showNotification('success', 'El crédito fue actualizado.', 'Cambios guardados')
      await exportarContratoTrasEdicion()
      void Promise.resolve().then(refreshNotificaciones).catch(() => {})
      onSuccess?.()
      onClose()
    } catch (error) {
      setErrorGuardar(mensajeDeError(error, 'No se pudieron guardar los cambios.', { operacionFinanciera: true }))
    } finally {
      guardandoRef.current = false
      setGuardando(false)
    }
  }

  // El modal se abre mediante una acción del usuario, pero puede pre-renderizarse.
  if (typeof document === 'undefined') return null

  return createPortal(
    <div className={FONDO_HOJA_MODAL} style={{ zIndex: capa }}>
      <div ref={contenedorRef} {...propsDialogo} aria-labelledby={titulo} className={`${PANEL_HOJA_MODAL} max-w-5xl`}>
        <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
        <CabeceraModal
          idTitulo={titulo}
          titulo={esArticulo ? 'Editar crédito de artículo' : 'Editar préstamo'}
          icono={esArticulo ? Package : Banknote}
          tono={esArticulo ? 'ambar' : 'cielo'}
          onClose={cerrar}
          cerrarDeshabilitado={guardando}
          subtitulo={credito && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p>{credito.numeroPrestamo}</p>
              <TipoCreditoIndicador tipo={tipoCredito} className="rounded-md bg-white px-2 py-0.5" />
            </div>
          )}
        />
        <form onSubmit={guardar} className="flex min-h-0 flex-1 flex-col">
          <div className={`${CUERPO_HOJA_MODAL} space-y-5 overscroll-contain bg-slate-50/70 px-4 py-5 sm:px-6`}>
            {errorCarga ? (
              <div className="space-y-3">
                <p role="alert" className="text-sm text-rose-700">{errorCarga}</p>
                <button type="button" className={boton} onClick={() => {
                  setErrorCarga(null)
                  setIntentoCarga((actual) => actual + 1)
                }}>Reintentar</button>
              </div>
            ) : !credito || !borrador ? (
              <div aria-busy="true" className="space-y-4">
                <span className="sr-only">Cargando el crédito…</span>
                <Skeleton className="h-6 w-48" />
                <SkeletonTexto lineas={5} />
              </div>
            ) : (
              <>
                <section aria-label="Titular y estado del crédito" className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-100 text-blue-800">
                      <UserRound size={17} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="break-words text-base font-bold text-slate-900">
                        {[credito.cliente?.nombres, credito.cliente?.apellidos].filter(Boolean).join(' ') || 'Titular no informado'}
                      </p>
                      <p className="mt-0.5 break-words text-sm text-slate-600">
                        {[credito.cliente?.dni ? `CC ${credito.cliente.dni}` : '', credito.cliente?.telefono, esArticulo && credito.producto?.nombre].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                  {estado && (
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className={cn('rounded-md border px-2 py-1 font-semibold', tonosEstado[estado])}>
                        {estados[estado] ?? estado}
                      </span>
                      {estado === 'EN_MORA' && credito.cuotasVencidas != null && credito.cuotasVencidas > 0 &&
                        <span className="font-semibold text-rose-700">{credito.cuotasVencidas} {credito.cuotasVencidas === 1 ? 'cuota vencida' : 'cuotas vencidas'}</span>}
                      {estadoAprobacion && estado !== 'PENDIENTE_APROBACION' &&
                        <span className="text-slate-600">Revisión: {estadoAprobacion}</span>}
                    </div>
                  )}
                </section>

                <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                  <section aria-label="Resumen financiero" className={cn('min-w-0 overflow-hidden rounded-lg border lg:order-2',
                    hayCambios ? 'border-emerald-200 bg-emerald-50/70' : 'border-blue-200 bg-blue-50/70')}>
                    <div className={cn('flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3',
                      hayCambios ? 'border-emerald-200 bg-emerald-100/85 text-emerald-950' : 'border-blue-200 bg-blue-100 text-blue-950')}>
                      <h3 className="inline-flex items-center gap-2 text-sm font-bold">
                        <Calculator size={17} aria-hidden="true" /> {cambiaCalendario || nuevaInicial !== undefined ? 'Vista previa' : 'Resumen financiero'}
                      </h3>
                      <span role="status" className={cn('inline-flex min-h-6 items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold',
                        errorPlan || errorParametros ? 'bg-rose-100 text-rose-800' : 'bg-white/90 text-slate-800')}>
                        {calculando && <Loader2 size={13} className="motion-safe:animate-spin" aria-hidden="true" />}
                        {estadoProyeccion}
                      </span>
                    </div>
                    <div className="space-y-4 p-4">
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4 lg:grid-cols-2">
                        {esArticulo && <ResumenImporte etiqueta="Precio de venta pactado"
                          ayuda="precioDeVentaPactado"
                          valor={formatoNumero(cambios.precioPactado !== undefined ? cambios.precioPactado : credito.precioVentaArticulo)}
                          anterior={cambios.precioPactado !== undefined ? valorAnterior(precioPactado, credito.precioVentaArticulo) : undefined}
                          proyectado={cambios.precioPactado !== undefined} />}
                        {esArticulo
                          ? <ResumenImporte etiqueta="Capital financiado" ayuda="capitalFinanciado"
                              valor={formatoNumero(capitalParaResumen(true, admin, editaPrecio, capitalValido, capital, cambios.monto, credito.monto))}
                              anterior={cambios.monto !== undefined || editaPrecio ? valorAnterior(capital, credito.monto) : undefined}
                              proyectado={capitalValido && (cambios.monto !== undefined || editaPrecio)} />
                          : <ResumenImporte etiqueta="Capital prestado" ayuda="montoPrestado"
                              valor={formatoNumero(capitalParaResumen(false, admin, editaPrecio, capitalValido, capital, cambios.monto, credito.monto))}
                              anterior={cambios.monto !== undefined || editaPrecio ? valorAnterior(capital, credito.monto) : undefined}
                              proyectado={capitalValido && (cambios.monto !== undefined || editaPrecio)} />}
                        <ResumenImporte etiqueta={esArticulo ? 'Cuota inicial' : 'Interés total'}
                          ayuda={esArticulo ? 'cuotaInicialDeArticulo' : 'interesTotal'}
                          valor={formatoNumero(esArticulo ? nuevaInicial ?? credito.cuotaInicial : interes)}
                          anterior={anteriorCuotaInicial(esArticulo, nuevaInicial, credito.cuotaInicial, cambiaCalendario, interes, interesRegistrado)}
                          proyectado={esArticulo ? nuevaInicial !== undefined : Boolean(plan)} />
                        <ResumenImporte etiqueta={esArticulo ? 'Total en cuotas' : 'Total del plan'}
                          ayuda="totalEnCuotas" valor={formatoNumero(total)}
                          anterior={cambiaCalendario ? valorAnterior(total, totalRegistrado) : undefined} proyectado={Boolean(plan)} />
                        <ResumenImporte etiqueta={etiquetaPrimeraCuota(plan?.cuotasConservadas, cambiaCalendario)}
                          ayuda="primeraCuotaDelPlan"
                          valor={formatoNumero(primeraCuota)}
                          anterior={cambiaCalendario ? valorAnterior(primeraCuota, siguienteRegistrada) : undefined}
                          nota={frecuencias.find((opcion) => opcion.value === borrador.frecuencia)?.label} proyectado={Boolean(plan)} />
                      </dl>
                      <dl className={cn('grid grid-cols-2 gap-3 border-t pt-3 sm:grid-cols-4 lg:grid-cols-2',
                        hayCambios ? 'border-emerald-200' : 'border-blue-200')}>
                        <ResumenImporte etiqueta={esArticulo ? 'Total recibido (incluida la inicial)' : 'Total recibido'}
                          ayuda="totalRecibido"
                          valor={formatoNumero(totalRecibido)} proyectado={corrigeImportes && Boolean(plan)} />
                        <ResumenImporte etiqueta="Saldo pendiente" ayuda="saldoPendiente"
                          anterior={plan?.saldoPendiente !== undefined ? valorAnterior(plan.saldoPendiente, credito.saldoPendiente) : undefined}
                          valor={formatoNumero(cambiaCalendario && admin ? plan?.saldoPendiente : credito.saldoPendiente ?? credito.montoPendiente)}
                          proyectado={plan?.saldoPendiente !== undefined} />
                        {credito.saldoVencido != null && <ResumenImporte etiqueta="Saldo vencido registrado"
                          ayuda="saldoVencido" valor={formatoNumero(credito.saldoVencido)} />}
                        {plan?.abonosHistoricos != null && <ResumenImporte etiqueta="Abonos previos al sistema"
                          ayuda="abonosAnterioresAlSistema"
                          valor={formatoNumero(plan.abonosHistoricos)} proyectado />}
                        {plan?.pagosPosteriores != null && <ResumenImporte etiqueta="Pagos reales conservados"
                          ayuda="pagosRealesConservados"
                          valor={formatoNumero(plan.pagosPosteriores)} />}
                        <div><dt className="text-xs text-slate-600">Fecha de inicio<AyudaContextual ayuda="fechaInicio" de="la fecha de inicio" tamano="pequeno" /></dt><dd className="mt-1 text-sm font-semibold text-slate-900">{fechaCorta(credito.fechaInicio)}</dd></div>
                        <div><dt className="text-xs text-slate-600">Primer cobro<AyudaContextual ayuda="primerCobro" de="el primer cobro" tamano="pequeno" /></dt><dd className="mt-1 text-sm font-semibold text-slate-900">{fechaCorta(credito.fechaPrimerCobro ?? credito.cuotas?.[0]?.fechaVencimiento)}</dd></div>
                      </dl>
                    </div>
                  </section>

                  <section aria-label="Condiciones del crédito" className="min-w-0 overflow-hidden rounded-lg border border-blue-200 bg-white lg:order-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 bg-blue-50 px-4 py-3">
                      <h3 className="inline-flex items-center gap-2 text-sm font-bold text-blue-950">
                        <SlidersHorizontal size={17} aria-hidden="true" /> Condiciones del crédito
                      </h3>
                      {cantidadCambios > 0 && <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                        {cantidadCambios} {cantidadCambios === 1 ? 'cambio sin guardar' : 'cambios sin guardar'}
                      </span>}
                    </div>
                    <div className="space-y-4 p-4">
                      {(bloqueado || bloqueo && admin) && <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                        <AlertCircle size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
                        {textoAvisoEstadoCredito(corrigeLiquidado, bloqueado, bloqueo, puedeReabrirCerrado)}
                      </p>}
                      {puedeReabrirCerrado && <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                        <label htmlFor={`${titulo}-motivo-reapertura`} className="block text-xs font-semibold text-amber-950">
                          Motivo de la reapertura (obligatorio, mínimo 10 caracteres)
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input id={`${titulo}-motivo-reapertura`} className={campo} value={motivoReapertura}
                            onChange={(evento) => setMotivoReapertura(evento.target.value)}
                            placeholder="Ej.: corregir capital mal registrado" disabled={reabriendo || guardando} />
                          <button type="button" onClick={() => void reabrirCredito()}
                            disabled={reabriendo || guardando || motivoReapertura.trim().length < 10}
                            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-precaucion px-4 text-sm font-semibold text-white hover:bg-precaucion-fuerte disabled:cursor-not-allowed disabled:opacity-45">
                            {reabriendo ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                            Reabrir crédito
                          </button>
                        </div>
                        {errorReapertura && <p className="text-xs font-medium text-red-700">{errorReapertura}</p>}
                      </div>}
                      <fieldset disabled={bloqueado || guardando} className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-4">
                        <legend className="sr-only">Condiciones editables</legend>
                        <div className="min-w-0">
                          <FieldLabel htmlFor={`${titulo}-capital`}>{esArticulo && admin ? 'Precio pactado (COP)' : 'Capital (COP)'}</FieldLabel>
                          <input id={`${titulo}-capital`} className={estiloCampo(cambios.monto !== undefined || cambios.precioPactado !== undefined, !capitalValido)} inputMode="numeric"
                            value={esArticulo && admin ? borrador.precio : borrador.capital}
                            aria-invalid={!capitalValido || undefined} aria-describedby={!capitalValido ? `${titulo}-validacion` : undefined}
                            onChange={(evento) => cambiar(esArticulo && admin ? 'precio' : 'capital', importeEditado(evento.target.value))} />
                        </div>
                        {esArticulo ? (
                          <div className="min-w-0">
                            <FieldLabel htmlFor={`${titulo}-inicial`} ayuda="cuotaInicialDeArticulo">Cuota inicial (COP)</FieldLabel>
                            <Tooltip texto={!admin ? 'Solo Admin y Super Administrador pueden corregir la cuota inicial.' : null}>
                              <input id={`${titulo}-inicial`} className={estiloCampo(nuevaInicial !== undefined)} inputMode="numeric" value={borrador.inicial}
                                disabled={!admin}
                                onChange={(evento) => cambiar('inicial', importeEditado(evento.target.value))} />
                            </Tooltip>
                          </div>
                        ) : (
                          <div className="min-w-0">
                            <FieldLabel htmlFor={`${titulo}-tasa`}>
                              {borrador.tipo === TipoAmortizacion.INTERES_SIMPLE ? 'Tasa mensual (%)' : 'Tasa del plan (%)'}
                            </FieldLabel>
                            <input id={`${titulo}-tasa`} className={estiloCampo(cambios.tasaInteres !== undefined, !tasaValida)} inputMode="decimal" value={borrador.tasa}
                              aria-invalid={!tasaValida || undefined} aria-describedby={!tasaValida ? `${titulo}-validacion` : undefined}
                              onChange={(evento) => cambiar('tasa', evento.target.value.replace(',', '.').replace(/[^0-9.]/g, ''))} />
                          </div>
                        )}
                        {esArticulo && admin && !estadoCerrado && <div className="col-span-2 min-w-0">
                          <FieldLabel htmlFor={`${titulo}-articulo`}>Artículo entregado</FieldLabel>
                          <SelectorConBusqueda id={`${titulo}-articulo`} etiqueta="Artículo entregado"
                            opciones={articulos.map((articulo) => ({
                              value: articulo.id,
                              label: articulo.nombre,
                              detalle: `stock ${articulo.stock} · ${articulo.categoria}`,
                            }))}
                            value={borrador.articulo}
                            disabled={articulos.length === 0 || guardando}
                            placeholder={articulos.length === 0 ? 'Cargando artículos…' : 'Escribe para buscar el artículo'}
                            className={estiloCampo(cambios.productoId !== undefined)}
                            onChange={(valor) => cambiar('articulo', valor)} />
                        </div>}
                        {articuloHistorico && <div className="col-span-2 min-w-0">
                          <FieldLabel htmlFor={`${titulo}-abonos`} ayuda="abonosAnterioresAlSistema">Abonos previos al sistema</FieldLabel>
                          <input id={`${titulo}-abonos`} className={estiloCampo(Boolean(original && borrador.abonos !== original.abonos))}
                            inputMode="numeric" value={borrador.abonos} onChange={e => cambiar('abonos', importeEditado(e.target.value))} />
                        </div>}
                        <div className="min-w-0">
                          <FieldLabel htmlFor={`${titulo}-cuotas`}>Número de cuotas</FieldLabel>
                          <input id={`${titulo}-cuotas`} className={estiloCampo(cambios.cantidadCuotas !== undefined, !cuotasValidas)} inputMode="numeric" value={borrador.cuotas}
                            aria-invalid={!cuotasValidas || undefined} aria-describedby={!cuotasValidas ? `${titulo}-validacion` : undefined}
                            onChange={(evento) => cambiar('cuotas', evento.target.value.replace(/\D/g, ''))} />
                        </div>
                        <div className="min-w-0">
                          <FieldLabel htmlFor={`${titulo}-plazo`}>Plazo (meses)</FieldLabel>
                          {esArticulo && !admin && carga && carga.opciones.length > 0 && !bloqueo ? (
                            <Selector id={`${titulo}-plazo`} etiqueta="Plazo (meses)" value={borrador.plazo}
                              className={estiloCampo(cambios.plazoMeses !== undefined, !plazoValido)}
                              placeholder={placeholderPlazoMeses(borrador.plazo)}
                              opciones={carga.opciones.map((opcion) => ({ value: String(opcion.numeroCuotas),
                                label: `${opcion.numeroCuotas} · ${formatoNumero(opcion.precioTotal)}` }))}
                              onChange={(valor) => {
                                const opcion = carga.opciones.find((actual) => String(actual.numeroCuotas) === valor)
                                if (opcion) cambiarPlanArticulo(Number(valor), borrador.frecuencia, Number(opcion.precioTotal))
                              }} />
                          ) : (
                            <input id={`${titulo}-plazo`} className={estiloCampo(cambios.plazoMeses !== undefined, !plazoValido)} inputMode={esArticulo ? 'numeric' : 'decimal'} value={borrador.plazo}
                              aria-invalid={!plazoValido || undefined} aria-describedby={!plazoValido ? `${titulo}-validacion` : undefined}
                              onChange={(evento) => cambiar('plazo', evento.target.value.replace(esArticulo ? /\D/g : /[^0-9.,]/g, ''))} />
                          )}
                          {!esArticulo && plazoDeCalculo != null && formatoPlazo.format(plazoDeCalculo) !== formatoPlazo.format(plazo) &&
                            <p className="mt-1 text-xs text-slate-600">Plazo de cálculo: {formatoPlazo.format(plazoDeCalculo)} meses</p>}
                          {!esArticulo && original?.plazo && credito.plazoMeses != null &&
                            numeroDePlazo(original.plazo) !== Number(credito.plazoMeses) &&
                            <p className="mt-1 text-xs text-slate-600">Guardado redondeado: {formatoPlazo.format(credito.plazoMeses)} meses</p>}
                        </div>
                        <div className="col-span-2 min-w-0 sm:col-span-1">
                          <FieldLabel htmlFor={`${titulo}-frecuencia`} ayuda="frecuenciaDePago">Frecuencia de pago</FieldLabel>
                          <Selector id={`${titulo}-frecuencia`} etiqueta="Frecuencia de pago" opciones={frecuencias}
                            disabled={bloqueado || guardando} value={borrador.frecuencia}
                            className={estiloCampo(cambios.frecuenciaPago !== undefined)}
                            onChange={(valor) => {
                              if (esArticulo && !admin && Number(borrador.plazo) > 0) cambiarPlanArticulo(Number(borrador.plazo), valor)
                              else cambiar('frecuencia', valor)
                            }} />
                        </div>
                        {!esArticulo && <div className="col-span-2 min-w-0 sm:col-span-1">
                          <FieldLabel htmlFor={`${titulo}-tipo`} ayuda="tipoDeInteres">Tipo de interés</FieldLabel>
                          <Selector id={`${titulo}-tipo`} etiqueta="Tipo de interés" opciones={OPCIONES_TIPO_INTERES}
                            disabled={bloqueado || guardando} value={borrador.tipo}
                            className={estiloCampo(cambios.tipoAmortizacion !== undefined)}
                            placeholder={etiquetaTipoInteres(borrador.tipo)}
                            onChange={(valor) => cambiar('tipo', valor)} />
                        </div>}
                        {admin && !tieneFechasProtegidas && <>
                          <div className="col-span-2 min-w-0 sm:col-span-1">
                            <FieldLabel htmlFor={`${titulo}-inicio`}>Fecha de inicio</FieldLabel>
                            <CampoFecha id={`${titulo}-inicio`} etiqueta="Fecha de inicio"
                              className={cn(Boolean(cambios.fechaInicio) && campoCambiado)}
                              value={borrador.inicio} onChange={(valor) => cambiar('inicio', valor)} />
                          </div>
                          <div className="col-span-2 min-w-0 sm:col-span-1">
                            <FieldLabel htmlFor={`${titulo}-primer-cobro`}>Fecha del primer cobro</FieldLabel>
                            <CampoFecha id={`${titulo}-primer-cobro`} etiqueta="Fecha del primer cobro"
                              className={cn(Boolean(cambios.fechaPrimerCobro) && campoCambiado)}
                              value={borrador.primerCobro} onChange={(valor) => cambiar('primerCobro', valor)} />
                          </div>
                        </>}
                        {admin && tieneFechasProtegidas && <div className="col-span-2 min-w-0">
                          <FieldLabel htmlFor={`${titulo}-primera-futura`} ayuda="vencimientoDelTramoFuturo">Vencimiento de la primera cuota sin protección</FieldLabel>
                          {cuotaTramoFuturo ? (
                            <p className="mb-1 text-xs font-semibold text-slate-600">
                              Será la cuota {cuotaTramoFuturo.numeroCuota}
                              {cuotaTramoFuturo.fechaVencimiento
                                ? ` · vence el ${fechaCorta(cuotaTramoFuturo.fechaVencimientoProrroga ?? cuotaTramoFuturo.fechaVencimiento)}`
                                : ''}
                            </p>
                          ) : (
                            <p className="mb-1 text-xs font-semibold text-amber-700">
                              No hay cuota sin protección: todas tienen pagos, mora, prórroga o ya vencieron, así que el tramo futuro no tiene qué mover.
                            </p>
                          )}
                          <CampoFecha id={`${titulo}-primera-futura`} etiqueta="Vencimiento de la primera cuota sin protección"
                            disabled={!cuotaTramoFuturo}
                            className={cn(Boolean(cambios.fechaSiguienteCuota) && campoCambiado)}
                            value={borrador.primeraFutura} onChange={(valor) => cambiar('primeraFutura', valor)} />
                          <p className="mt-1 text-xs text-slate-600">
                            Viene propuesta con la fecha registrada de esa cuota; ajústela si el intervalo
                            está mal y las siguientes se recorren solas según la frecuencia (si es semanal
                            y la mueves del 3 al 10 de mayo, la siguiente queda el 17). Es la primera cuota
                            que todavía se puede mover: la que no tiene pagos, mora ni prórroga. Las cuotas ya
                            protegidas —pagadas, vencidas o con prórroga— conservan su fecha, y aquí solo
                            cambian fechas, no valores.
                          </p>
                        </div>}
                      </fieldset>
                      {errorParametros && <p id={`${titulo}-validacion`} role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                        {[
                          !capitalValido && 'El capital debe ser mayor a cero.',
                          !tasaValida && 'Ingresa una tasa válida.',
                          !cuotasValidas && 'Ingresa entre 1 y 1.000 cuotas.',
                          !plazoValido && 'Ingresa un plazo de al menos un mes, con hasta dos decimales.',
                          fechaVacia && 'Indique una fecha válida.',
                          faltaImporte && 'Confirme los importes. Ingrese 0 si no hubo inicial o abonos.',
                          importeInvalido && 'Los importes se ingresan en pesos enteros no negativos.',
                        ].filter(Boolean).join(' ')}
                      </p>}
                      {admin && !bloqueado && Boolean(credito?.cargaHistoricaEn) && (
                        <label htmlFor={`${titulo}-regenerar`} className={cn('flex items-start gap-2 rounded-lg border p-3 text-sm',
                          regenerarForzado ? 'border-sky-300 bg-sky-50 text-sky-950' : 'border-slate-200 bg-white text-slate-700',
                          cambiosNoCalendario && 'opacity-60')}>
                          <input id={`${titulo}-regenerar`} type="checkbox" className="mt-0.5" checked={regenerarCalendario}
                            aria-describedby={`${titulo}-regenerar-ayuda`}
                            disabled={guardando || cambiosNoCalendario}
                            onChange={(evento) => setRegenerarCalendario(evento.target.checked)} />
                          <span className="font-semibold">Regenerar solo el calendario
                            <span id={`${titulo}-regenerar-ayuda`} className="mt-0.5 block text-xs font-normal text-slate-600">
                              Recalcula los vencimientos de todas las cuotas con la frecuencia y el primer cobro
                              actuales —por ejemplo, para corregir intervalos mal importados—. Conserva capital,
                              intereses, abonos históricos, pagos reales, prórrogas y saldos. No se puede combinar
                              con cambios de capital, precio, inicial, tasa, método ni plazo.
                            </span>
                          </span>
                        </label>
                      )}
                      {admin && !bloqueado && Boolean(credito?.cargaHistoricaEn) && (
                        <label htmlFor={`${titulo}-reconstruir`} className={cn('flex items-start gap-2 rounded-lg border p-3 text-sm',
                          reconstruirForzado ? 'border-violet-300 bg-violet-50 text-violet-950' : 'border-slate-200 bg-white text-slate-700',
                          !cambiosReconstruibles && 'opacity-60')}>
                          <input id={`${titulo}-reconstruir`} type="checkbox" className="mt-0.5" checked={reconstruirPlan}
                            aria-describedby={`${titulo}-reconstruir-ayuda`}
                            disabled={guardando || !cambiosReconstruibles}
                            onChange={(evento) => {
                              setReconstruirPlan(evento.target.checked)
                              if (evento.target.checked) setRegenerarCalendario(false)
                            }} />
                          <span className="font-semibold">Reconstruir el plan completo
                            <span id={`${titulo}-reconstruir-ayuda`} className="mt-0.5 block text-xs font-normal text-slate-600">
                              Reemplaza todas las cuotas por el plan del número indicado y reparte el dinero
                              abonado en cascada, igual que en la importación. Úselo cuando el plan importado
                              tiene cuotas ficticias. Conserva capital, interés, precio, inicial, abonado y
                              saldo; se pierden las fechas y valores cuota a cuota (quedan en auditoría).
                              Solo aplica si ninguna cuota tiene pagos reales, prórrogas, mora ni ajustes.
                              No se combina con cambios de capital, precio, inicial, tasa, método, plazo
                              ni corrección de cuotas.
                            </span>
                          </span>
                        </label>
                      )}
                      {reconstruirForzado && tieneFechasProtegidas && (
                        <div className="col-span-2 min-w-0">
                          <FieldLabel htmlFor={`${titulo}-primer-cobro-recon`}>Vencimiento de la primera cuota del plan nuevo</FieldLabel>
                          <CampoFecha id={`${titulo}-primer-cobro-recon`} etiqueta="Vencimiento de la primera cuota del plan nuevo"
                            className={cn(Boolean(cambios.fechaPrimerCobro) && campoCambiado)}
                            value={borrador.primerCobro} onChange={(valor) => cambiar('primerCobro', valor)} />
                          <p className="mt-1 text-xs text-slate-600">
                            Las cuotas nuevas se numeran desde esta fecha según la frecuencia elegida.
                          </p>
                        </div>
                      )}
                      <div>
                        <FieldLabel htmlFor={`${titulo}-notas`}>Notas / observaciones</FieldLabel>
                        <textarea id={`${titulo}-notas`} className={estiloCampo(cambiaNotas)} rows={2} disabled={guardando || !puedeEditarNotas} value={borrador.notas}
                          onChange={(evento) => cambiar('notas', evento.target.value)} />
                        <p className="mt-1 text-xs text-slate-500">Queda guardada en el crédito y la ven todos en el expediente. No es el motivo de esta corrección.</p>
                      </div>
                      {permiteCorregirCuotas && cuotasCorregibles.length > 0 && (
                        <details open={hayCorrecciones || undefined}
                          className="group rounded-lg border border-blue-200 bg-blue-50/60">
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3 [&::-webkit-details-marker]:hidden">
                            <span>
                              <span className="block text-sm font-bold text-blue-950">Corregir la obligación de una cuota</span>
                              <span className="mt-0.5 block text-xs text-blue-900">
                                {cuotasCorregibles.length === 1 ? '1 cuota corregible' : `${cuotasCorregibles.length} cuotas corregibles`}
                                {hayCorrecciones && ' · hay correcciones sin guardar'}
                              </span>
                            </span>
                            <ChevronRight size={16} aria-hidden="true"
                              className="shrink-0 text-blue-700 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                          </summary>
                          <div className="space-y-3 border-t border-blue-200/70 p-3">
                          <p className="text-xs text-blue-900">
                            Use esto cuando el valor pactado de la cuota estaba mal registrado. Los pagos y abonos
                            recibidos se conservan; si el nuevo valor queda por debajo de lo abonado, la diferencia
                            se trata como excedente del cliente. No se puede combinar con cambios de capital, precio,
                            inicial, tasa, método ni plazo.
                            {esCargaHistorica && ' En cartera importada también puede corregir el abonado registrado de cada cuota: el sistema asumió que el cliente pagó la cuota completa y aquí se ajusta al abono real.'}
                          </p>
                          <div className="mt-3 space-y-2">
                            {cuotasCorregibles.map((cuota) => {
                              const cuotaId = cuota.id!
                              const registrado = {
                                capital: Number(cuota.montoCapital ?? 0),
                                interes: Number(cuota.montoInteres ?? 0),
                                mora: Number(cuota.montoInteresMora ?? 0),
                                pagado: Number(cuota.montoPagado ?? 0),
                              }
                              const correccion = correcciones[cuotaId]
                              const valor = (campo: keyof CorreccionBorrador) =>
                                correccion?.[campo] ?? formatCOPInputValue(String(Math.round(registrado[campo])))
                              const corregida = Boolean(correccion) &&
                                (parseCOPInputToNumber(correccion!.capital) !== registrado.capital ||
                                  parseCOPInputToNumber(correccion!.interes) !== registrado.interes ||
                                  parseCOPInputToNumber(correccion!.mora) !== registrado.mora ||
                                  (esCargaHistorica && parseCOPInputToNumber(correccion!.pagado ?? '') !== registrado.pagado))
                              return (
                                <div key={cuotaId}
                                  className={cn('rounded-lg border bg-white p-3', corregida ? 'border-blue-400' : 'border-slate-200')}>
                                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                                    <p className="text-sm font-semibold text-slate-900">
                                      Cuota {cuota.numeroCuota ?? '—'} · vence {fechaCorta(cuota.fechaVencimientoProrroga ?? cuota.fechaVencimiento)}
                                    </p>
                                    <p className="text-xs text-slate-600">
                                      Registrada {formatoNumero(cuota.monto)} · abonado {formatoNumero(cuota.montoPagado)}
                                      {cuota.estado != null && cuota.estado !== 'PENDIENTE' && ` · ${cuota.estado}`}
                                    </p>
                                  </div>
                                  <div className={cn('mt-2 grid gap-2', esCargaHistorica ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
                                    {([
                                      ['capital', 'Capital corregido'],
                                      ['interes', 'Interés corregido'],
                                      ['mora', 'Mora / prórroga corregida'],
                                      ...(esCargaHistorica ? [['pagado', 'Abonado corregido'] as const] : []),
                                    ] as const).map(([campoCorreccion, etiqueta]) => (
                                      <div key={campoCorreccion} className="min-w-0">
                                        <label htmlFor={`${titulo}-correccion-${cuotaId}-${campoCorreccion}`}
                                          className="block min-h-9 text-[11px] font-semibold leading-tight text-slate-600">{etiqueta}</label>
                                        <input id={`${titulo}-correccion-${cuotaId}-${campoCorreccion}`}
                                          className={cn('mt-0.5 min-h-10 w-full rounded-lg border px-2 py-1.5 text-sm tabular-nums',
                                            corregida ? 'border-blue-400 bg-blue-50' : 'border-slate-300 bg-white')}
                                          inputMode="numeric" disabled={guardando}
                                          value={valor(campoCorreccion)}
                                          onChange={(evento) => setCorrecciones((prev) => ({
                                            ...prev,
                                            [cuotaId]: {
                                              capital: valor('capital'),
                                              interes: valor('interes'),
                                              mora: valor('mora'),
                                              pagado: valor('pagado'),
                                              [campoCorreccion]: importeEditado(evento.target.value),
                                            },
                                          }))} />
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                          {hayCorrecciones && (
                            <div className="mt-3">
                              <FieldLabel htmlFor={`${titulo}-tratamiento-excedente`}>Tratamiento del excedente</FieldLabel>
                              <Selector id={`${titulo}-tratamiento-excedente`} etiqueta="Tratamiento del excedente"
                                opciones={tratamientosExcedente} value={tratamientoExcedente}
                                disabled={guardando} onChange={(valor) => setTratamientoExcedente(valor as TratamientoExcedente)} />
                              <p className="mt-1 text-xs text-blue-900">
                                {tratamientosExcedente.find((t) => t.value === tratamientoExcedente)?.ayuda}
                                {' '}Solo se aplica si la corrección deja dinero a favor del cliente.
                              </p>
                            </div>
                          )}
                          {correccionesInvalidas && (
                            <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
                              Los importes corregidos deben ser pesos enteros no negativos y la cuota debe conservar una obligación mayor que cero.
                            </p>
                          )}
                          {!correccionesCompatibles && (
                            <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
                              Guarde el cambio de artículo o de cuotas por separado del precio, la inicial y los abonos históricos.
                            </p>
                          )}
                          </div>
                        </details>
                      )}
                    </div>
                  </section>
                </div>

                {plan && (
                  <section aria-label="Comparación de cuotas" className="min-w-0 rounded-lg border border-slate-200 bg-white">
                    <h3 className="rounded-t-lg bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-950">
                      {plan.cuotas.length === 1 ? 'Comparar la cuota' : 'Comparar cuotas'}
                    </h3>
                    <table className="w-full text-sm tabular-nums">
                      <thead className="text-xs text-slate-600"><tr>
                        <th scope="col" className="px-3 py-2 text-left">Condición</th>
                        <th scope="col" className="px-2 py-2 text-right">Registrado</th>
                        <th scope="col" className="px-3 py-2 text-right">Propuesto</th>
                      </tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {comparar.map(([nombre, antes, despues]) => <tr key={nombre}>
                          <th scope="row" className="px-3 py-2 text-left font-medium">{nombre}</th>
                          <td className="px-2 py-2 text-right">{antes}</td>
                          <td className={cn('px-3 py-2 text-right',
                            antes !== despues ? 'bg-emerald-50/60 font-semibold text-emerald-950' : 'text-slate-600')}>
                            {antes !== despues && <span className="sr-only">Cambio: </span>}{despues}
                          </td>
                        </tr>)}
                      </tbody>
                    </table>
                    {Boolean(plan.cuotasConservadas) &&
                      <p className="px-4 py-2 text-sm text-slate-600">Cuotas conservadas sin cambios: {plan.cuotasConservadas}</p>}
                    {diferencias.length > 0 && (
                      <details className="group border-t border-slate-100 px-3 py-2">
                        <summary className="flex cursor-pointer items-center gap-1.5 py-2 text-sm font-semibold text-blue-800">
                          <ChevronRight size={16} className="shrink-0 text-blue-700 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
                          Cambios de importe y vencimiento por cuota ({diferencias.length})
                        </summary>
                        <table className="w-full text-left text-sm tabular-nums">
                          <thead className="text-xs text-slate-600"><tr>
                            <th scope="col" className="p-1">N.º</th>
                            <th scope="col" className="p-1">Registrada</th>
                            <th scope="col" className="p-1">Propuesta</th>
                          </tr></thead>
                          <tbody className="divide-y divide-slate-100">
                            {diferencias.map(c => <tr key={c.n}>
                              <th scope="row" className="p-1">{c.n}</th>
                              <td className="p-1">{c.antes}<span className="block text-xs text-slate-600">{c.vence}</span></td>
                              <td className="p-1 font-semibold text-emerald-950">{c.despues}<span className="block text-xs">{c.venceNuevo}</span></td>
                            </tr>)}
                          </tbody>
                        </table>
                      </details>
                    )}
                  </section>
                )}

                {(plan?.correccionesCuotas?.length ?? 0) > 0 && (
                  <section aria-label="Corrección de cuotas" className="min-w-0 overflow-hidden rounded-lg border border-blue-200 bg-white">
                    <h3 className="border-b border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-950">
                      Corrección de la obligación (pagos conservados)
                    </h3>
                    <div className="overflow-x-auto p-3">
                      <table className="w-full text-left text-sm tabular-nums">
                        <thead className="text-xs text-slate-600"><tr>
                          <th scope="col" className="p-1">N.º</th>
                          <th scope="col" className="p-1 text-right">Registrada</th>
                          <th scope="col" className="p-1 text-right">Corregida</th>
                          <th scope="col" className="p-1 text-right">Abonado</th>
                          <th scope="col" className="p-1 text-right">Pendiente</th>
                        </tr></thead>
                        <tbody className="divide-y divide-slate-100">
                          {plan!.correccionesCuotas!.map((c) => (
                            <tr key={c.cuotaId}>
                              <th scope="row" className="p-1 font-medium">{c.numeroCuota}</th>
                              <td className="p-1 text-right">{formatoNumero(c.antes.monto)}</td>
                              <td className="p-1 text-right font-semibold text-blue-900">{formatoNumero(c.despues.monto)}</td>
                              <td className="p-1 text-right">
                                {formatoNumero(c.despues.montoPagado)}
                                {c.antes.montoPagado !== c.despues.montoPagado &&
                                  <span className="block text-xs text-slate-500">antes {formatoNumero(c.antes.montoPagado)}</span>}
                              </td>
                              <td className="p-1 text-right">{formatoNumero(Math.max(0, c.despues.monto - c.despues.montoPagado))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
                {(plan?.excedente?.total ?? 0) > 0 && plan?.excedente && (
                  <section aria-label="Excedente a favor del cliente" className="min-w-0 overflow-hidden rounded-lg border border-amber-200 bg-white">
                    <h3 className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-950">
                      Excedente a favor del cliente: {formatoNumero(plan.excedente.total)}
                    </h3>
                    <div className="space-y-3 p-4 text-sm">
                      <p className="text-slate-700">
                        Tratamiento: <span className="font-semibold">
                          {tratamientosExcedente.find((t) => t.value === plan.excedente!.tratamiento)?.label ?? plan.excedente.tratamiento ?? '—'}
                        </span>
                        {plan.excedente.interesCondonadoAdicional > 0 &&
                          ` · Interés condonado por prepago: ${formatoNumero(plan.excedente.interesCondonadoAdicional)}`}
                      </p>
                      {plan.excedente.aplicaciones.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-slate-600">Se aplica a obligaciones del mismo crédito</p>
                          <ul className="mt-1 space-y-1">
                            {plan.excedente.aplicaciones.map((a) => (
                              <li key={`${a.numeroCuota}-${a.tratamiento}`} className="flex flex-wrap justify-between gap-x-3 text-slate-800">
                                <span>Cuota {a.numeroCuota} ({a.tratamiento === 'CAPITAL' ? 'capital' : 'vencidas'})</span>
                                <span className="font-semibold tabular-nums">{formatoNumero(a.monto)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {plan.excedente.remanentes.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-slate-600">
                            {plan.excedente.tratamiento === 'DEVOLUCION' ? 'Se devuelve por caja' : 'Queda como saldo a favor'}
                          </p>
                          <ul className="mt-1 space-y-1">
                            {plan.excedente.remanentes.map((r) => (
                              <li key={r.numeroCuota} className="flex flex-wrap justify-between gap-x-3 text-slate-800">
                                <span>De la cuota {r.numeroCuota}</span>
                                <span className="font-semibold tabular-nums">{formatoNumero(r.monto)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                <section aria-label="Plan de cuotas" className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-100 px-4 py-3">
                    <h3 className="inline-flex items-center gap-2 text-sm font-bold text-slate-900">
                      <CalendarDays size={17} className={mostrarProyectado ? 'text-emerald-700' : 'text-blue-700'} aria-hidden="true" />
                      {mostrarProyectado ? 'Plan de cuotas proyectado' : 'Plan de cuotas registrado'}
                    </h3>
                    {cambiaCalendario && <div role="group" aria-label="Comparar planes" className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-0.5">
                      <button type="button" aria-pressed={!verRegistrado} onClick={() => setVerRegistrado(false)}
                        className={cn('min-h-9 rounded-md px-2.5 text-xs font-semibold', !verRegistrado ? 'bg-emerald-100 text-emerald-900' : 'text-slate-600 hover:bg-slate-50')}>Proyectado</button>
                      <button type="button" aria-pressed={verRegistrado} onClick={() => setVerRegistrado(true)}
                        className={cn('min-h-9 rounded-md px-2.5 text-xs font-semibold', verRegistrado ? 'bg-blue-100 text-blue-900' : 'text-slate-600 hover:bg-slate-50')}>Registrado</button>
                    </div>}
                  </div>
                  <div className="p-4">
                    {mostrarProyectado && errorPlan ? (
                      <div className="space-y-2">
                        <p role="alert" className="text-sm text-rose-700">{errorPlan}</p>
                        <button type="button" className={boton} onClick={() => setIntentoSimular((actual) => actual + 1)}>Reintentar cálculo</button>
                      </div>
                    ) : mostrarProyectado && calculando ? (
                      <p className="flex items-center gap-2 py-3 text-sm font-medium text-emerald-800"><Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" /> Calculando cuotas…</p>
                    ) : filas.length > 0 ? (
                      <>
                        <div className="overflow-x-auto rounded-lg border border-slate-200">
                          <table className="w-full text-left text-sm tabular-nums">
                            <thead className={cn('text-xs', mostrarProyectado ? 'bg-emerald-50 text-emerald-900' : 'bg-blue-50 text-blue-950')}><tr>
                              <th scope="col" className="px-3 py-2">N°</th>
                              <th scope="col" className="px-3 py-2">Vencimiento</th>
                              <th scope="col" className="hidden px-3 py-2 text-right sm:table-cell">Capital</th>
                              {!esArticulo && <th scope="col" className="hidden px-3 py-2 text-right sm:table-cell">Interés</th>}
                              <th scope="col" className="px-3 py-2 text-right">Cuota</th>
                            </tr></thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700">
                              {filasVisibles.map((cuota) => (
                                <tr key={cuota.numeroCuota}>
                                  <td className="px-3 py-2">{cuota.numeroCuota}</td>
                                  <td className="px-3 py-2">{fechaCorta(cuota.fechaVencimientoProrroga ?? cuota.fechaVencimiento)}</td>
                                  <td className="hidden whitespace-nowrap px-3 py-2 text-right sm:table-cell">{formatoNumero(cuota.montoCapital)}</td>
                                  {!esArticulo && <td className="hidden whitespace-nowrap px-3 py-2 text-right sm:table-cell">{formatoNumero(cuota.montoInteres)}</td>}
                                  <td className={cn('whitespace-nowrap px-3 py-2 text-right font-semibold',
                                    mostrarProyectado ? 'bg-emerald-50/60 text-emerald-900' : 'text-slate-900')}>{formatoNumero(cuota.monto)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {filas.length > 5 && <button type="button" className="min-h-11 text-sm font-semibold text-blue-700 hover:underline"
                          aria-expanded={verPlanCompleto} onClick={() => setVerPlanCompleto((ver) => !ver)}>
                          {verPlanCompleto ? 'Mostrar solo 5 cuotas' : `Ver las ${filas.length} cuotas`}
                        </button>}
                      </>
                    ) : <p className="text-sm text-slate-600">
                      {mostrarProyectado ? 'Corrige las condiciones para calcular el plan.' : 'No hay cuotas registradas.'}
                    </p>}
                  </div>
                </section>
                {pideMotivo && plan && (
                  <fieldset ref={confirmacionRef} className="min-w-0 space-y-3 rounded-lg border border-slate-200 bg-white px-4 pb-4 pt-2" disabled={guardando}>
                    <legend className="px-1 text-sm font-bold text-slate-900">Confirmar el cambio</legend>
                    {!corrigeImportes && <fieldset aria-label="Tipo de cambio"
                      className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-sm">
                      <button type="button" aria-pressed={tipoCambio === 'CORRECCION'} aria-label="Corrección de datos"
                        onClick={() => setTipoCambio('CORRECCION')}
                        className={cn('min-h-11 rounded-md px-3 text-sm font-semibold',
                          tipoCambio === 'CORRECCION' ? 'bg-blue-100 text-blue-900' : 'text-slate-600 hover:bg-white')}>
                        Corrección de datos
                      </button>
                      <button type="button" aria-pressed={tipoCambio === 'ACUERDO'} aria-label="Nuevo acuerdo"
                        disabled={requiereAutorizacion}
                        onClick={() => setTipoCambio('ACUERDO')}
                        className={cn('min-h-11 rounded-md px-3 text-sm font-semibold',
                          tipoCambio === 'ACUERDO' ? 'bg-blue-100 text-blue-900' : 'text-slate-600 hover:bg-white')}>
                        Nuevo acuerdo
                      </button>
                    </fieldset>}
                    {requiereAutorizacion && <div className="space-y-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-950">
                      {ajusteCartera && <p className="font-semibold">Ajuste de cartera: {ajusteCartera.diferenciaCapital > 0 ? 'aumenta' : 'disminuye'} {formatoNumero(Math.abs(ajusteCartera.diferenciaCapital))}</p>}
                      {plan?.devolucion && <p className="font-semibold">Caja de devolución: {plan.devolucion.nombre}</p>}
                      {ajusteVenta && <p className="font-semibold">Ajuste de la venta: precio {formatoNumero(ajusteVenta.precioAnterior)} → {formatoNumero(ajusteVenta.precioNuevo)} · inicial {formatoNumero(ajusteVenta.inicialAnterior)} → {formatoNumero(ajusteVenta.inicialNueva)}</p>}
                      {cambioArticulo && <p className="font-semibold">Cambio de artículo: {cambioArticulo.nombreAnterior ?? '—'} → {cambioArticulo.nombreNuevo} ({cambioArticulo.unidades} und)</p>}
                      <p>El movimiento original se conserva y el ajuste queda auditado. No se entrega ni devuelve mercancía física.</p>
                      <label className="flex items-start gap-2 font-semibold">
                        <input type="checkbox" className="mt-0.5 size-4 accent-emerald-700" checked={autorizaAjuste}
                          onChange={e => {
                            if (e.target.checked) setTipoCambio('CORRECCION')
                            setHuellaAutorizada(e.target.checked ? plan.huella ?? null : null)
                          }} />{' '}
                        Confirmo que los soportes justifican corregir los datos registrados.
                      </label>
                    </div>}
                    <FieldLabel htmlFor={`${titulo}-motivo`}>Motivo del cambio</FieldLabel>
                    <textarea id={`${titulo}-motivo`} ref={motivoRef} className={campo} rows={2} maxLength={500}
                      value={motivo} onChange={e => { setMotivo(e.target.value); setErrorGuardar(null) }} />
                    <p className="mt-1 text-xs text-slate-500">Obligatorio para guardar: queda en la auditoría de esta corrección, no en las notas del crédito.</p>
                  </fieldset>
                )}
              </>
            )}
          </div>
          <footer className={`${PIE_HOJA_MODAL} !border-slate-200`}>
            {cambiaCalendario && (
              <div className={cn('mb-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs lg:hidden',
                errorParametros || errorPlan ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-950')}
                aria-label="Vista previa rápida">
                <span className="inline-flex items-center gap-1.5 font-bold"><Calculator size={14} aria-hidden="true" />
                  {plan ? 'Proyección' : estadoProyeccion}
                </span>
                {plan && <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 tabular-nums">
                  <span>Cuota: <strong>{formatoNumero(primeraCuota)}</strong></span>
                  {!esArticulo && <span>Interés: <strong>{formatoNumero(interes)}</strong></span>}
                </div>}
              </div>
            )}
            {errorGuardar && <p role="alert" className="mb-2 text-sm text-rose-700">{errorGuardar}</p>}
            {motivoBloqueo && <p className="mb-2 text-xs font-medium text-slate-600">{motivoBloqueo}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={cerrar} disabled={guardando} className={boton}>Cancelar</button>
              <button type="submit" disabled={!puedeGuardar} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accion px-4 text-sm font-semibold text-white hover:bg-accion-fuerte disabled:cursor-not-allowed disabled:opacity-45">
                {guardando ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                {guardando ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  )
}
