import type { DailyVisitsResponse } from '@/services/rutas-service'
import type { ObligacionDeJornada } from '@/types/obligacion-jornada'
import { mapFrecuenciaToPeriodo, type PeriodoRuta } from '@/lib/types/cobranza'
import type { ClienteCierrePendiente } from '@/types/rutas/cierre-pendiente'
import type { CuotaOperativa, EstadoVisita, VisitaParcial } from '@/lib/types/cobranza'
import { eficienciaDeLaJornada } from '@/lib/eficiencia-de-recaudo'
import type { PrestamoParcial, RutaDeLista } from '@/types/domain'
import type { ContextoRegularizacion } from '@/types/rutas/cierre-pendiente'
import {
  ALCANCE_POR_DEFECTO,
  type AlcanceDeVisita,
} from '@/lib/filtros/alcance-de-visita'

/**
 * Saca el id de la cuota objetivo de un objeto de visita.
 *
 * La cascada es larga porque el mismo dato llega con nombre distinto segun de
 * donde venga la pantalla (lista de ruta, detalle, cierre pendiente, respuesta
 * de pago). El orden va de lo mas especifico a lo mas generico: primero lo que
 * la visita trae resuelto, despues lo que cuelga del prestamo.
 *
 * Devuelve cadena vacia si no encuentra ninguno, nunca `undefined`, para que
 * quien llama pueda comparar sin normalizar antes.
 */
/**
 * Lo UNICO que esta funcion lee de sus dos primeros argumentos.
 *
 * Estaban declarados `VisitaParcial` y `PrestamoParcial`, que son la forma
 * completa de una visita y de un prestamo, para leer cinco ids. Eso rechazaba una
 * `ObligacionDeJornada` —cuyo `cliente` puede ser objeto o `null`, no solo texto—
 * aunque ninguno de esos campos se toque aqui. Declarar lo que se lee y nada mas
 * deja pasar a cualquiera que traiga los ids, que es el contrato de verdad.
 */
type FuenteDeCuotaId = {
  cuotaId?: string | null
  cuotaObjetivoId?: string | null
  cuotaObjetivoPrestamoId?: string | null
  cuotaObjetivo?: { id?: string | null } | null
  proximaCuota?: { id?: string | null } | null
}

export const resolveCuotaIdFromVisitaLike = (
  source: FuenteDeCuotaId | null | undefined,
  prestamo?: FuenteDeCuotaId | null,
  cuota?: { id?: string | null } | null,
) => {
  return String(
    source?.cuotaId ??
      source?.cuotaObjetivoId ??
      source?.cuotaObjetivoPrestamoId ??
      source?.cuotaObjetivo?.id ??
      source?.proximaCuota?.id ??
      cuota?.id ??
      prestamo?.cuotaId ??
      prestamo?.cuotaObjetivoId ??
      prestamo?.cuotaObjetivo?.id ??
      prestamo?.proximaCuota?.id ??
      '',
  ).trim()
}

// -----------------------------------------------------------------------------
// Núcleo compartido de lógica para Rutas (Cobrador / Supervisor / Admin)
// -----------------------------------------------------------------------------
// Este archivo centraliza utilidades puras (sin efectos secundarios) que se
// reutilizan en distintas vistas para evitar duplicación y divergencias.
//
// Principios importantes:
// - Todas las comparaciones de fechas "por día" deben hacerse con una llave
//   YYYY-MM-DD en zona horaria de Bogotá.
// - La ruta cobra y muestra una cuota normal del período. La cartera acumulada
//   vencida se conserva como dato financiero separado, no como cuota principal.
// - La lógica de "aparece hoy" y "pagado" se comparten para no romper reglas
//   de negocio entre roles.

const BOGOTA_TZ = 'America/Bogota'

/**
 * Cuota NORMAL del periodo: lo que toca pagar hoy si el cliente esta al dia.
 *
 * Va en pareja con `resolveCuotaAcumuladaOperativa`, y la distincion es una
 * regla del negocio, no un detalle de pantalla: la ruta cobra y muestra la cuota
 * del periodo, mientras que lo vencido de antes se lleva aparte como cartera
 * acumulada. Sumarlas en la cuota principal haria que un cliente con tres meses
 * de atraso apareciera con una cuota enorme que nadie va a pagar de un golpe, y
 * descuadraria la meta del cobrador.
 */
export const resolveCuotaNormalOperativa = (visita: VisitaParcial | null | undefined): number => {
  return Number(
    visita?.montoCuotaNormal ??
      visita?.cuotaObjetivo?.montoCuota ??
      visita?.cuotaObjetivo?.montoNominal ??
      visita?.cuotaObjetivo?.monto ??
      visita?.montoCuota ??
      0,
  )
}

/**
 * Cartera vencida acumulada: lo que el cliente arrastra de periodos anteriores.
 *
 * Es dato financiero, no la cuota que la ruta sale a cobrar
 * (ver `resolveCuotaNormalOperativa`).
 */
export const resolveCuotaAcumuladaOperativa = (
  visita: VisitaParcial | null | undefined,
): number => {
  return Number(
    visita?.montoMoraAcumulada ??
      visita?.saldoVencidoAcumulado ??
      visita?.cuotaObjetivo?.montoMoraAcumulada ??
      visita?.cuotaObjetivo?.saldoVencidoAcumulado ??
      visita?.montoCuotaPendiente ??
      visita?.montoMetaOperativaPendiente ??
      visita?.cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
      0,
  )
}

const normalizeUpper = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toUpperCase()

// Lo que este lector necesita de un prestamo o de una obligacion para decidir su estado
// de revision. Los cinco campos los nombro el compilador al quitar el `any`.
export const getEstadoRevisionOperacion = (
  source:
    | {
        estado?: string | null
        estadoAprobacion?: string | null
        estadoEfectoProvisional?: string | null
        esProvisional?: boolean | null
        esRevertido?: boolean | null
        efectoProvisional?: { estado?: string | null } | null
        efectosProvisionales?: Array<{ estado?: string | null }> | null
      }
    | null
    | undefined,
) => {
  const estadoAprobacion = normalizeUpper(source?.estadoAprobacion)
  const estadoEfectoProvisional = normalizeUpper(
    source?.estadoEfectoProvisional ??
      source?.efectoProvisional?.estado ??
      source?.efectosProvisionales?.[0]?.estado,
  )
  const esRevertido =
    estadoEfectoProvisional === 'REVERTIDO' ||
    estadoEfectoProvisional === 'REVERSA_FALLIDA' ||
    Boolean(source?.esRevertido)
  const esProvisional =
    !esRevertido &&
    (estadoAprobacion === 'PENDIENTE' ||
      normalizeUpper(source?.estado) === 'PENDIENTE_APROBACION' ||
      estadoEfectoProvisional === 'PENDIENTE_REVISION' ||
      Boolean(source?.esProvisional))

  return {
    estadoAprobacion: estadoAprobacion || undefined,
    estadoEfectoProvisional: estadoEfectoProvisional || undefined,
    esProvisional,
    esRevertido,
    etiquetaRevision: esRevertido
      ? 'Revertido'
      : esProvisional
        ? 'Pendiente de revisión'
        : undefined,
  }
}

export const isPrestamoRevertido = (prestamo: PrestamoParcial): boolean => {
  return getEstadoRevisionOperacion(prestamo).esRevertido
}

const nonOperativePrestamoStates = new Set([
  'PERDIDA',
  'BORRADOR',
  'ANULADO',
  'ANULADA',
  'CANCELADO',
  'CANCELADA',
  'REVERSADO',
  'REVERTIDO',
])

/**
 * ESPEJO de `isPrestamoOperativoRuta` del backend
 * (`src/routes/ruta-operational-rules.ts`).
 *
 * Existe duplicado a proposito: la app funciona offline y tiene que poder
 * decidir que sale en la ruta sin preguntarle al servidor. El precio es que las
 * dos copias pueden divergir, y cuando divergen el sintoma es feo y dificil de
 * rastrear —un credito que aparece en el celular del cobrador y no en el panel
 * del admin, o al reves—.
 *
 * Cualquier cambio en las reglas de aqui hay que aplicarlo tambien alla.
 */
export const isPrestamoOperativo = (prestamo: PrestamoParcial): boolean => {
  if (!prestamo) return false
  if (prestamo?.eliminadoEn) return false

  const estado = normalizeUpper(prestamo?.estado)
  const estadoAprobacion = normalizeUpper(prestamo?.estadoAprobacion)
  const tipoPrestamo = normalizeUpper(prestamo?.tipoPrestamo ?? prestamo?.tipo)

  if (estadoAprobacion === 'RECHAZADO') return false
  if (nonOperativePrestamoStates.has(estado)) return false
  if (isPrestamoRevertido(prestamo)) return false
  if (prestamo?.esContado || tipoPrestamo === 'VENTA_CONTADO') return false

  return true
}

/**
 * ESPEJO de `isCuotaOperativaParaFechaRuta` del backend. Ver la nota de
 * duplicacion en `isPrestamoOperativo`.
 *
 * La comparacion es `<=` y no `===`: la ruta de hoy arrastra lo que vencio antes
 * y sigue impago.
 */
export const isCuotaOperativaParaFecha = (
  cuota: CuotaOperativa | null | undefined,
  fechaOperativaKey: string,
): boolean => {
  if (!cuota || !fechaOperativaKey) return false

  const estado = normalizeUpper(cuota?.estado ?? cuota?.estadoActual)
  if (!['PENDIENTE', 'PARCIAL', 'VENCIDA', 'PRORROGADA'].includes(estado)) return false

  const fechaKey = normalizeDateKey(
    String(
      cuota?.fechaEfectiva || cuota?.fechaVencimientoProrroga || cuota?.fechaVencimiento || '',
    ),
  )

  return Boolean(fechaKey && fechaKey <= fechaOperativaKey)
}

export const isObligacionOperativaRuta = (
  obligacion: PrestamoParcial & {
    prestamo?: PrestamoParcial | null
    cuota?: CuotaOperativa | null
    cuotaObjetivo?: CuotaOperativa | null
  },
  fechaOperativaKey: string,
): boolean => {
  const prestamo = obligacion?.prestamo ?? obligacion
  const cuota =
    obligacion?.cuota ??
    obligacion?.cuotaObjetivo ??
    prestamo?.cuotaObjetivo ??
    prestamo?.proximaCuota

  return isPrestamoOperativo(prestamo) && isCuotaOperativaParaFecha(cuota, fechaOperativaKey)
}

export const esDomingoBogota = (date: Date = new Date()): boolean => {
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone: BOGOTA_TZ,
    weekday: 'short',
  }).format(date)

  return day === 'Sun'
}

type RegularizedPaymentTargetInput<V extends VisitaParcial> = {
  rutaId?: string
  cliente: ClienteCierrePendiente
  visitaBase: V
  contextoRegularizacion?: ContextoRegularizacion | null
  intent?: 'pago' | 'reprogramacion'
}

/**
 * Los campos que la regularizacion pisa sobre la visita base. Estan escritos aparte
 * para que el tipo del resultado diga exactamente eso: la visita del llamador, con
 * estos seis campos recalculados.
 */
type CamposRegularizados = {
  prestamoId: string
  /**
   * El numero de cuota, que puede faltar: sale de `cuota.numeroCuota` y la cuota
   * operativa lo declara opcional porque no todos los endpoints la enriquecen igual.
   * `VisitaRuta.cuotaActual` tambien es opcional, asi que aqui se dice lo mismo en vez
   * de prometer un numero que a veces no llega.
   */
  cuotaActual: number | undefined
  montoCuota: number
  montoCuotaPendiente: number
  saldoTotal: number
  proximaVisita: string | undefined
}

/**
 * `visitaRegularizada` conserva el tipo de la visita que entro.
 *
 * Antes era `Record<string, any>`, y eso obligaba a castear en los NUEVE sitios que
 * la usan (VistaCobrador, SupervisorCobroView y el detalle de ruta, tres cada uno):
 * ninguno podia pasarsela a su `setState` sin un `as any`. Al devolver
 * `V & CamposRegularizados` el resultado ya encaja donde va, sin que los llamadores
 * cambien nada.
 */
type RegularizedPaymentTarget<V> =
  | {
      error: string
      contextoPagoRegularizado?: never
      visitaRegularizada?: never
    }
  | {
      error?: undefined
      contextoPagoRegularizado: ContextoRegularizacion
      visitaRegularizada: V & CamposRegularizados
    }

export const buildRegularizedPaymentTarget = <V extends VisitaParcial>({
  rutaId,
  cliente,
  visitaBase,
  contextoRegularizacion,
  intent = 'pago',
}: RegularizedPaymentTargetInput<V>): RegularizedPaymentTarget<V> => {
  const cuota = cliente.cuotaObjetivo
  const prestamoId = cliente.prestamoObjetivoId || visitaBase?.prestamoId
  const cuotaId = cliente.cuotaObjetivoId || cuota?.id || cliente.cuotaObjetivoPrestamoId

  if (!cuota || !prestamoId || !cuotaId) {
    return { error: 'No se encontró la cuota objetivo para este pago regularizado.' }
  }

  if (intent === 'reprogramacion' && !cuota.puedeReprogramar) {
    return {
      error:
        cuota.motivoBloqueoReprogramacion ||
        'La cuota objetivo no está disponible para reprogramación.',
    }
  }

  if (intent === 'pago' && !cuota.puedePagar) {
    return {
      error: cuota.motivoBloqueoPago || 'La cuota objetivo no está disponible para pago.',
    }
  }

  const saldoOperativoBackend = Number(cliente.saldoOperativoJornada ?? NaN)
  const saldoOperativoPrestamos = Array.isArray(cliente.prestamos)
    ? cliente.prestamos.reduce(
        (sum, prestamo) => sum + Number(prestamo?.montoMetaOperativaPendiente || 0),
        0,
      )
    : 0
  const montoEsperado = Number(
    Number.isFinite(saldoOperativoBackend)
      ? saldoOperativoBackend
      : saldoOperativoPrestamos > 0
        ? saldoOperativoPrestamos
        : cuota.saldoExigibleEnFechaOperativa || 0,
  )
  const fechaOperativaRuta =
    contextoRegularizacion?.fechaOperativaRuta || contextoRegularizacion?.fechaOperativa

  return {
    contextoPagoRegularizado: {
      ...(contextoRegularizacion || {}),
      rutaId,
      clienteId: cliente.clienteId,
      prestamoId,
      cuotaId,
      cuotaObjetivoId: cuotaId,
      cuotaObjetivoPrestamoId: cuotaId,
      cuotaNumeroEsperada: cuota.numeroCuota,
      montoCuotaEsperado: montoEsperado,
      fechaOperativaRuta,
      origenGestion: 'CIERRE_PENDIENTE',
    },
    visitaRegularizada: {
      ...visitaBase,
      prestamoId,
      cuotaActual: cuota.numeroCuota,
      montoCuota: montoEsperado,
      montoCuotaPendiente: montoEsperado,
      saldoTotal: montoEsperado,
      proximaVisita: cuota.fechaEfectiva || cuota.fechaVencimiento,
    },
  }
}

type BogotaParts = {
  year: string
  month: string
  day: string
  hour: string
  minute: string
  second: string
}

// Obtiene (en formato de partes) la fecha/hora en zona horaria Bogotá.
// Se usa para construir strings ISO con offset -05:00 de forma determinista.
const getBogotaParts = (date: Date | string | number): BogotaParts | null => {
  try {
    const d = date instanceof Date ? date : new Date(date)
    if (isNaN(d.getTime())) return null
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: BOGOTA_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
    const parts = fmt.formatToParts(d)
    const map: Record<string, string> = {}
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value
    }
    if (!map.year || !map.month || !map.day || !map.hour || !map.minute || !map.second) return null
    return {
      year: map.year,
      month: map.month,
      day: map.day,
      hour: map.hour,
      minute: map.minute,
      second: map.second,
    }
  } catch {
    return null
  }
}

export const toBogotaDateTimeOffsetIso = (date: Date | string | number): string => {
  // Convierte cualquier fecha a un ISO string con offset Bogotá (-05:00)
  // manteniendo los componentes (Y-M-D H:M:S) correspondientes a Bogotá.
  const p = getBogotaParts(date)
  if (!p) return ''
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.000-05:00`
}

export const toBogotaDateTimeLocalInputValue = (date: Date | string | number): string => {
  // Formato compatible con <input type="datetime-local">.
  // Importante: es un string local, no incluye offset.
  const p = getBogotaParts(date)
  if (!p) return ''
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

export const getBogotaNowKey = (): string => getBogotaDateKey(new Date())

export const getBogotaRangeByPeriod = (
  period: 'HOY' | 'SEM' | 'MES' | 'AÑO',
): { inicio: string; fin: string } => {
  // Rango (inicio/fin) en ISO con offset Bogotá para filtros rápidos:
  // HOY, SEMANA (lunes-domingo), MES (del 1 al día actual), AÑO (del 1/1 al día actual).
  const todayKey = getBogotaDateKey(new Date())
  if (!todayKey) return { inicio: '', fin: '' }
  const [yStr, mStr, dStr] = todayKey.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  const d = Number(dStr)
  if (!y || !m || !d) return { inicio: '', fin: '' }

  const pad2 = (n: number) => String(n).padStart(2, '0')
  const asIso = (
    yy: number,
    mm: number,
    dd: number,
    hh: number,
    mi: number,
    ss: number,
    ms: number,
  ) => {
    const mms = String(ms).padStart(3, '0')
    return `${yy}-${pad2(mm)}-${pad2(dd)}T${pad2(hh)}:${pad2(mi)}:${pad2(ss)}.${mms}-05:00`
  }

  if (period === 'HOY') {
    return {
      inicio: asIso(y, m, d, 0, 0, 0, 0),
      fin: asIso(y, m, d, 23, 59, 59, 999),
    }
  }

  const bogotaNoon = new Date(`${todayKey}T12:00:00-05:00`)
  const jsDow = bogotaNoon.getDay()
  const diffToMonday = jsDow === 0 ? -6 : 1 - jsDow
  const monday = new Date(bogotaNoon)
  monday.setDate(bogotaNoon.getDate() + diffToMonday)
  const mondayKey = getBogotaDateKey(monday)
  if (!mondayKey) return { inicio: '', fin: '' }
  const [myStr, mmStr, mdStr] = mondayKey.split('-')
  const my = Number(myStr)
  const mm = Number(mmStr)
  const md = Number(mdStr)

  if (period === 'SEM') {
    const sunday = new Date(`${mondayKey}T12:00:00-05:00`)
    sunday.setDate(sunday.getDate() + 6)
    const sundayKey = getBogotaDateKey(sunday)
    if (!sundayKey) return { inicio: '', fin: '' }
    const [syStr, smStr, sdStr] = sundayKey.split('-')
    return {
      inicio: asIso(my, mm, md, 0, 0, 0, 0),
      fin: asIso(Number(syStr), Number(smStr), Number(sdStr), 23, 59, 59, 999),
    }
  }

  if (period === 'MES') {
    return {
      inicio: asIso(y, m, 1, 0, 0, 0, 0),
      fin: asIso(y, m, d, 23, 59, 59, 999),
    }
  }

  return {
    inicio: asIso(y, 1, 1, 0, 0, 0, 0),
    fin: asIso(y, m, d, 23, 59, 59, 999),
  }
}

export const buildBogotaOffsetIsoFromKey = (
  key: string,
  time: { hh: number; mm: number; ss?: number; ms?: number },
): string => {
  // Construye un ISO con offset Bogotá (-05:00) a partir de una llave YYYY-MM-DD.
  // Útil para armar rangos a medianoche sin depender de Date() local.
  if (!key) return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return ''
  const [yStr, mStr, dStr] = key.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  const d = Number(dStr)
  if (!y || !m || !d) return ''
  const pad2 = (n: number) => String(n).padStart(2, '0')
  const ss = time.ss ?? 0
  const ms = time.ms ?? 0
  const mms = String(ms).padStart(3, '0')
  return `${y}-${pad2(m)}-${pad2(d)}T${pad2(time.hh)}:${pad2(time.mm)}:${pad2(ss)}.${mms}-05:00`
}

export const getBogotaRangeForFinancialPeriod = (
  period: 'DIARIO' | 'SEMANAL' | 'MENSUAL' | 'TRIMESTRAL' | 'ANUAL',
  now: Date = new Date(),
): { inicio: string; fin: string } => {
  // Rango de fechas para reportes/contabilidad.
  // - DIARIO: desde 00:00 Bogotá hasta "now".
  // - SEMANAL: últimos 7 días incluyendo hoy hasta "now".
  // - MENSUAL: desde el día 1 del mes hasta "now".
  // - TRIMESTRAL: desde 3 meses atrás (día 1) hasta "now".
  // - ANUAL: desde 01-01 hasta "now".
  const nowKey = getBogotaDateKey(now)
  if (!nowKey) return { inicio: '', fin: '' }

  const [y, mes, d] = nowKey.split('-').map(Number)
  let startKey = nowKey
  if (period === 'SEMANAL') startKey = getBogotaDateKey(new Date(Date.UTC(y, mes - 1, d - 6, 17)))
  if (period === 'MENSUAL') startKey = nowKey.slice(0, 7) + '-01'
  if (period === 'TRIMESTRAL') startKey = getBogotaDateKey(new Date(Date.UTC(y, mes - 4, 1, 17)))

  if (period === 'ANUAL') startKey = `${y}-01-01`
  return {
    inicio: buildBogotaOffsetIsoFromKey(startKey, { hh: 0, mm: 0, ss: 0, ms: 0 }),
    fin: toBogotaDateTimeOffsetIso(now),
  }
}

export const getLocalDateKey = (d: Date): string => {
  // Llave YYYY-MM-DD pero en zona horaria local del dispositivo.
  // Evitar usarla en comparaciones de negocio si se requiere semántica Bogotá.
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export const getBogotaDateKey = (date: Date | string | number): string => {
  // Llave YYYY-MM-DD interpretada en zona horaria Bogotá.
  // Esta es la representación canónica para comparaciones por día.
  try {
    if (typeof date === 'string') {
      const raw = date.trim()
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return raw
      }
    }
    const d = date instanceof Date ? date : new Date(date)
    if (isNaN(d.getTime())) return ''
    const parts = d.toLocaleDateString('en-CA', { timeZone: BOGOTA_TZ }).split('-')
    if (parts.length !== 3) return ''
    const [yyyy, mm, dd] = parts
    if (!yyyy || !mm || !dd) return ''
    return `${yyyy}-${mm}-${dd}`
  } catch {
    return ''
  }
}

/**
 * Hoy en Bogota, como `Date`, para hacer cuentas de dias.
 *
 * `getBogotaNowKey()` ya daba la llave `YYYY-MM-DD`, pero para sumar o restar
 * dias hace falta un `Date`, y ahi es donde cinco sitios del sistema hacian
 * esto:
 *
 *     const hoy = new Date()
 *     hoy.setHours(0, 0, 0, 0)
 *
 * Eso es hoy segun el reloj del DISPOSITIVO. Con el huso mal puesto —un
 * Android recien formateado, el de alguien que viajo— o en el cambio de dia,
 * el «hoy» sale corrido, y en este sistema de ahi salen los dias vencidos de
 * una cuenta, el limite para reprogramar un cobro y los dias que le quedan a
 * una prorroga.
 *
 * La fecha se arma AL MEDIODIA a proposito: `new Date('2026-11-13')` se
 * interpreta como medianoche UTC, que en Bogota es el dia anterior a las
 * 19:00. Trabajar a mediodia deja cinco horas de margen por cada lado y el dia
 * no se corre nunca. Es el mismo cuidado que tiene `CampoFecha`.
 */
export const hoyEnBogota = (): Date => {
  const llave = getBogotaNowKey()
  if (!llave) {
    // Sin zona resoluble, el reloj local es peor pero mejor que nada.
    const d = new Date()
    d.setHours(12, 0, 0, 0)
    return d
  }
  const [yyyy, mm, dd] = llave.split('-').map(Number)
  return new Date(yyyy, mm - 1, dd, 12, 0, 0, 0)
}

/**
 * Cuantos dias de calendario hay de `desde` a `hasta`, en Bogota.
 *
 * Positivo si `hasta` es posterior. Devuelve `null` si alguna de las dos no se
 * puede resolver: aqui un cero significaria «el mismo dia», y eso no es lo
 * mismo que «no se sabe» —es la regla de que un cero en una cifra no es un
 * hueco, aplicada a los dias—.
 *
 * Las dos fechas se llevan a su llave de Bogota y se arman al mediodia, asi
 * que el resultado es una diferencia de DIAS DEL CALENDARIO y no de horas: de
 * las 23:00 del lunes a la 01:00 del martes es 1, no 0.
 */
export const diasEntreEnBogota = (
  desde: string | Date | null | undefined,
  hasta: string | Date | null | undefined,
): number | null => {
  const llaveDesde = desde instanceof Date ? getBogotaDateKey(desde) : normalizeDateKey(desde)
  const llaveHasta = hasta instanceof Date ? getBogotaDateKey(hasta) : normalizeDateKey(hasta)
  if (!llaveDesde || !llaveHasta) return null

  const aMediodia = (llave: string) => {
    const [y, m, d] = llave.split('-').map(Number)
    return new Date(y, m - 1, d, 12, 0, 0, 0).getTime()
  }

  const ms = aMediodia(llaveHasta) - aMediodia(llaveDesde)
  return Math.round(ms / 86_400_000)
}
export const normalizeDateKey = (raw: string | null | undefined): string => {
  // Normaliza un valor (YYYY-MM-DD, ISO string o Date-like) a llave Bogotá YYYY-MM-DD.
  // Si es ISO, toma el componente de fecha; si no, intenta parsear a Date.
  if (!raw) return ''
  const s = String(raw).trim()
  if (!s) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const fromIso = s.includes('T') ? s.split('T')[0] : ''
  if (fromIso && /^\d{4}-\d{2}-\d{2}$/.test(fromIso)) return fromIso
  return getBogotaDateKey(s)
}

export const isDateKeyOnOrBefore = (aKey: string, bKey: string): boolean => {
  // Comparación inclusiva entre llaves YYYY-MM-DD.
  // Nota: hace parsing a Date() sin TZ explícita; por eso se asume que las llaves ya
  // fueron normalizadas (Bogotá) y solo se compara el orden del calendario.
  if (!aKey || !bKey) return false
  const [ay, am, ad] = aKey.split('-').map(Number)
  const [by, bm, bd] = bKey.split('-').map(Number)
  if (!ay || !am || !ad || !by || !bm || !bd) return false
  const a = new Date(ay, am - 1, ad, 0, 0, 0, 0).getTime()
  const b = new Date(by, bm - 1, bd, 0, 0, 0, 0).getTime()
  return a <= b
}

export const isTodayOrPastBogota = (raw: string | Date | null | undefined): boolean => {
  // Devuelve true si la fecha (interpretada en Bogotá) es HOY o anterior.
  // Si no se puede resolver, se comporta de forma permisiva (true) para no bloquear flujos.
  const key =
    typeof raw === 'string'
      ? normalizeDateKey(raw)
      : raw instanceof Date
        ? getBogotaDateKey(raw)
        : ''
  if (!key) return true
  const today = getBogotaDateKey(new Date())
  if (!today) return true
  return isDateKeyOnOrBefore(key, today)
}

export const frecuenciaToPeriodoRuta = (frecuencia: string | null | undefined): PeriodoRuta => {
  // Mapea frecuencia de pago (DIARIO/SEMANAL/QUINCENAL/MENSUAL) a PeriodoRuta.
  return mapFrecuenciaToPeriodo(String(frecuencia || '').toUpperCase())
}

export const resolveFechaEfectivaCuota = (cuota: CuotaOperativa | null | undefined): string => {
  // Determina la "fecha efectiva" de una cuota.
  // Si la cuota está PRORROGADA y trae fechaVencimientoProrroga, esa fecha manda.
  // En caso contrario usa fechaVencimiento.
  if (!cuota) return ''

  const estado = String(cuota?.estadoActual ?? cuota?.estado ?? '').toUpperCase()

  const raw =
    estado === 'PRORROGADA' && cuota?.fechaVencimientoProrroga
      ? cuota.fechaVencimientoProrroga
      : cuota?.fechaEfectiva || cuota?.fechaVencimientoProrroga || cuota?.fechaVencimiento

  return raw ? String(raw) : ''
}

export const resolveProximaCuotaFromPrestamo = (
  prestamo: PrestamoParcial,
): { cuota: CuotaOperativa | null; fechaEfectiva: string } => {
  // Resuelve la próxima cuota exigible de un préstamo.
  // Preferencia:
  // 1) prestamo.proximaCuota (si el backend la entrega)
  // 2) primera cuota no pagada del array prestamo.cuotas (ordenadas por fecha efectiva)
  if (!prestamo) return { cuota: null, fechaEfectiva: '' }

  const noPagada = (c: CuotaOperativa) => {
    const s = String(c?.estado || '').toUpperCase()
    return s !== 'PAGADA' && s !== 'PAGADO' && s !== 'ANULADA' && s !== 'ANULADO'
  }

  const backendProx = prestamo?.proximaCuota ?? null
  // Solo confiar en proximaCuota si realmente es exigible (no pagada/anulada).
  // En algunos registros el backend puede entregar una proximaCuota desactualizada.
  if (backendProx && noPagada(backendProx)) {
    const fechaEfectiva =
      resolveFechaEfectivaCuota(backendProx) || String(backendProx?.fechaVencimiento || '')
    return { cuota: backendProx, fechaEfectiva }
  }

  const cuotas = Array.isArray(prestamo?.cuotas) ? prestamo.cuotas : []
  if (cuotas.length === 0) return { cuota: null, fechaEfectiva: '' }

  const cuotasSorted = [...cuotas].sort((a, b) => {
    const aKey = normalizeDateKey(resolveFechaEfectivaCuota(a))
    const bKey = normalizeDateKey(resolveFechaEfectivaCuota(b))
    if (aKey && bKey) return aKey.localeCompare(bKey)
    if (aKey) return -1
    if (bKey) return 1
    return 0
  })

  const cuota = cuotasSorted.find(noPagada) || cuotasSorted[0] || null
  const fechaEfectiva = cuota
    ? resolveFechaEfectivaCuota(cuota) || String(cuota?.fechaVencimiento || '')
    : ''
  return { cuota, fechaEfectiva }
}

export const resolveNextPagoFromPrestamo = (
  prestamo: PrestamoParcial,
): {
  monto: number | null
  fecha: string | null
  cuota: CuotaOperativa | null
  fechaEfectiva: string
} => {
  // Wrapper que devuelve (monto, fecha) de la cuota próxima, más la cuota y su fecha efectiva.
  // Se usa para mostrar "próximo pago" en UI.
  const { cuota, fechaEfectiva } = resolveProximaCuotaFromPrestamo(prestamo)
  if (!cuota) return { monto: null, fecha: null, cuota: null, fechaEfectiva: '' }
  const monto = Number(cuota?.montoNominal ?? cuota?.monto ?? 0)
  const fecha = String(fechaEfectiva || cuota?.fechaVencimiento || '') || null
  return { monto, fecha, cuota, fechaEfectiva: String(fechaEfectiva || '') }
}

export const resolveCuotaProgressFromPrestamo = (
  prestamo: PrestamoParcial,
): { cuotaActual: number | null; cuotasTotales: number | null } => {
  // Devuelve el progreso del plan de pagos:
  // - cuotaActual: número de la primera cuota no pagada (o la primera cuota si no hay estado)
  // - cuotasTotales: cantidad total de cuotas (preferencia: prestamo.cantidadCuotas)
  if (!prestamo) return { cuotaActual: null, cuotasTotales: null }

  const cuotas = Array.isArray(prestamo?.cuotas) ? prestamo.cuotas : []
  const cuotasTotales = Number(prestamo?.cantidadCuotas ?? cuotas.length ?? 0) || null

  const noPagada = (c: CuotaOperativa) => {
    const s = String(c?.estado || '').toUpperCase()
    return s !== 'PAGADA' && s !== 'PAGADO' && s !== 'ANULADA' && s !== 'ANULADO'
  }

  if (cuotas.length > 0) {
    const cuotasSorted = [...cuotas].sort((a, b) => {
      const aKey = normalizeDateKey(resolveFechaEfectivaCuota(a))
      const bKey = normalizeDateKey(resolveFechaEfectivaCuota(b))
      if (aKey && bKey) return aKey.localeCompare(bKey)
      if (aKey) return -1
      if (bKey) return 1
      return 0
    })
    const cuota = cuotasSorted.find(noPagada) || cuotasSorted[0] || null
    const cuotaActual = cuota?.numeroCuota != null ? Number(cuota.numeroCuota) : null
    return { cuotaActual, cuotasTotales }
  }

  const backendProx = prestamo?.proximaCuota ?? null
  const cuotaActual = backendProx?.numeroCuota != null ? Number(backendProx.numeroCuota) : null
  return { cuotaActual, cuotasTotales }
}

export const getPagoBogotaDateKey = (raw: unknown): string => {
  // Normaliza fecha de pago (fechaPago/creadoEn, etc.) a llave Bogotá YYYY-MM-DD.
  // Acepta string YYYY-MM-DD directo o cualquier valor parseable por Date.
  if (!raw) return ''
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  // `new Date()` solo acepta texto, numero o Date. Con cualquier otra cosa daba
  // "Invalid Date" y se acababa en el `catch`, asi que descartarla aqui da lo mismo y
  // no hace falta castear el `unknown`.
  if (typeof raw !== 'string' && typeof raw !== 'number' && !(raw instanceof Date)) {
    return ''
  }
  try {
    return getBogotaDateKey(new Date(raw))
  } catch {
    return ''
  }
}

export const isVisitaExigibleHoy = (
  visita: VisitaParcial | null | undefined,
  hoyBogotaKey: string,
): boolean => {
  // Regla compartida: determina si una "visita" debe aparecer hoy.
  // - Si la fecha efectiva de la próxima cuota está en el futuro, no aparece hoy
  //   aunque el préstamo conserve temporalmente estado de mora.
  // - Si está en mora, aparece siempre.
  // - Si es ruta DIARIA, aparece siempre.
  // - Si no, solo aparece cuando proximaVisita == HOY (llave Bogotá).
  if (!visita) return false
  const estadoRaw = String(visita?.estado || '').toLowerCase()
  const estado = estadoRaw.replace(/\s+/g, '_')

  // Verificar estado de gestión (estadoGestion, estadoVisita, etc.)
  const estadoGestionRaw = String(visita?.estadoGestion || visita?.estadoVisita || '').toUpperCase()

  // Verificar si ya fue gestionado/pagado/reprogramado/ausente hoy
  const yaGestionado =
    estadoGestionRaw.includes('PAGAD') ||
    estadoGestionRaw.includes('GESTION') ||
    estadoGestionRaw.includes('REPROGRAM') ||
    estadoGestionRaw.includes('AUSENTE') ||
    estado === 'pagado' ||
    estado === 'reprogramado'

  // Verificar si está revertido/rechazado
  const noOperativo =
    visita?.esRevertido ||
    estadoGestionRaw.includes('REVERT') ||
    estadoGestionRaw.includes('RECHAZ') ||
    estado.includes('revert') ||
    estado.includes('rechaz')

  if (yaGestionado || noOperativo) return false

  // Verificar si tiene saldo pendiente o monto operativo pendiente
  const saldoPendiente = Number(
    visita?.saldoPendiente ?? visita?.prestamo?.saldoPendiente ?? visita?.saldoTotal ?? 0,
  )

  const montoPendiente = Number(
    visita?.montoCuotaPendiente ??
      visita?.montoMetaOperativaPendiente ??
      visita?.cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
      visita?.cuotaObjetivo?.montoCuota ??
      visita?.cuotaObjetivo?.monto ??
      visita?.montoCuota ??
      0,
  )

  if (saldoPendiente <= 0 && montoPendiente <= 0) return false

  // Lo que ya se cobró hoy sale de la ruta, aunque quede un resto.
  //
  // Si el cobrador ya pasó y recibió algo, volver a mostrarle al cliente lo
  // manda a cobrarle dos veces el mismo día. El resto pendiente se cobra
  // mañana, no en la misma pasada. `shouldIncludeVisitaInRutaHoyKpis` vuelve a
  // sumar estas visitas para los indicadores, que es donde sí cuentan.
  if (Number(visita?.recaudadoDelDia || 0) > 0) return false

  // La fecha efectiva se mira ANTES que la mora y que la ruta diaria.
  //
  // Estas tres comprobaciones estaban debajo de los dos atajos de abajo, así
  // que no se ejecutaban nunca para un crédito en mora ni para una ruta
  // diaria: la línea de la prórroga era código muerto, porque una prórroga
  // solo existe sobre un crédito que ya venía vencido. El resultado era que el
  // cobrador veía en su ruta de hoy clientes con fecha futura y clientes a
  // los que se les había concedido un plazo.
  //
  // Con prórroga manda `fechaProrroga`: `proximaVisita` conserva la fecha
  // original vencida, así que mirarla a ella dejaba la prórroga sin efecto.
  const proximaKey = visita?.proximaVisita ? normalizeDateKey(String(visita.proximaVisita)) : ''
  const prorrogaKey = visita?.fechaProrroga ? normalizeDateKey(String(visita.fechaProrroga)) : ''
  const fechaEfectivaKey = visita?.enProrroga ? prorrogaKey || proximaKey : proximaKey

  if (fechaEfectivaKey && fechaEfectivaKey > hoyBogotaKey) return false

  // Si está en mora, aparece siempre (mientras su fecha no sea futura)
  if (estado === 'en_mora' || estado.includes('mora')) return true

  // Si es ruta DIARIA, aparece siempre (mientras su fecha no sea futura)
  if (String(visita?.periodoRuta || '').toUpperCase() === 'DIA') return true

  if (!proximaKey) return true
  return proximaKey <= hoyBogotaKey
}

/**
 * Una visita que YA se atendió hoy.
 *
 * Es el otro lado de `isVisitaExigibleHoy`, y está escrita en positivo a
 * propósito: la negación de la regla exigible mete también lo que no tiene
 * nada que ver con el día de hoy —un crédito sin saldo, una fecha futura— y
 * eso no es «atendido», es «no toca».
 *
 * Atendido significa que alguien pasó por ahí hoy: se recaudó algo, o quedó un
 * estado de gestión escrito (pagado, gestionado, reprogramado, ausente), o se
 * revirtió o rechazó un pago. Lo revertido entra a propósito: es justo lo que
 * quien supervisa tiene que ver.
 *
 * La fecha efectiva tiene que ser de hoy o anterior. Sin esa guarda, una
 * visita con fecha de la semana que viene y un estado viejo de gestión se
 * colaría en la jornada de hoy.
 */
export const visitaAtendidaHoy = (
  visita: VisitaParcial | null | undefined,
  hoyBogotaKey: string,
): boolean => {
  if (!visita) return false

  const proximaKey = visita?.proximaVisita ? normalizeDateKey(String(visita.proximaVisita)) : ''
  const prorrogaKey = visita?.fechaProrroga ? normalizeDateKey(String(visita.fechaProrroga)) : ''
  const fechaEfectivaKey = visita?.enProrroga ? prorrogaKey || proximaKey : proximaKey
  if (fechaEfectivaKey && hoyBogotaKey && fechaEfectivaKey > hoyBogotaKey) return false

  if (Number(visita?.recaudadoDelDia || 0) > 0) return true

  const estadoGestionRaw = String(visita?.estadoGestion || visita?.estadoVisita || '').toUpperCase()
  const estado = String(visita?.estado || '')
    .toLowerCase()
    .replace(/\s+/g, '_')

  return (
    estadoGestionRaw.includes('PAGAD') ||
    estadoGestionRaw.includes('GESTION') ||
    estadoGestionRaw.includes('REPROGRAM') ||
    estadoGestionRaw.includes('AUSENTE') ||
    estadoGestionRaw.includes('REVERT') ||
    estadoGestionRaw.includes('RECHAZ') ||
    Boolean(visita?.esRevertido) ||
    estado === 'pagado' ||
    estado === 'reprogramado' ||
    estado.includes('revert') ||
    estado.includes('rechaz')
  )
}

/**
 * La única regla que decide qué visitas se enseñan en una lista de ruta.
 *
 * Antes había tres, una por pantalla, y ninguna lo decía: el porqué y la
 * medición están en `lib/filtros/alcance-de-visita.ts`. Aquí solo vive la
 * decisión, para que las tres pantallas la compartan.
 *
 * `PENDIENTES` es la lista del cobrador, y es el valor por defecto en todas.
 */
export const debeMostrarseEnListaDeRuta = (
  visita: VisitaParcial | null | undefined,
  hoyBogotaKey: string,
  alcance: AlcanceDeVisita = ALCANCE_POR_DEFECTO,
): boolean => {
  if (!visita) return false
  if (alcance === 'TODAS') return true
  if (alcance === 'ATENDIDAS') return visitaAtendidaHoy(visita, hoyBogotaKey)
  return isVisitaExigibleHoy(visita, hoyBogotaKey)
}

/**
 * Una prórroga activa bloquea la reprogramación: ya se le movió la fecha a esa
 * cuota y aún no ha vencido el plazo nuevo.
 *
 * Estaba escrita a mano tres veces dentro de la pantalla de ruta del admin —la
 * condición completa, repetida en el `onClick`, en el `disabled` y en el
 * `className`—, y la pantalla del coordinador la necesita igual. Vive aquí
 * para que las dos digan lo mismo.
 *
 * Sin `fechaProrroga` la prórroga cuenta como activa: no hay fecha que
 * comparar, así que no se puede afirmar que venció.
 */
export const prorrogaActivaEnVisita = (
  visita: VisitaParcial | null | undefined,
  ahoraMs: number = Date.now(),
): boolean => {
  if (!visita?.enProrroga) return false
  const fecha = visita.fechaProrroga
  if (!fecha) return true
  const vence = new Date(fecha).getTime()
  if (Number.isNaN(vence)) return true
  return vence >= ahoraMs
}

export const shouldMarkVisitaAsPagado = (params: {
  saldoTotal?: unknown
  recaudadoHoy?: unknown
  montoCuotaExigible?: unknown
  estadoActual?: unknown
}): boolean => {
  // Regla compartida: una visita se marca como pagada si:
  // - el saldoTotal ya es 0 (o menor), o
  // - recaudadoHoy cubre el monto exigible COMPLETO.
  //
  // Sin tolerancia, y a proposito: el commit 1208fe63 («mostrar cuota restante
  // con pagos parciales», 18 de abril de 2026) cambio `>= cuota - 1` por
  // `>= cuota` justo para que un abono de un peso de menos dejara de salir
  // pagado. El comentario seguia anunciando la tolerancia vieja, que es peor
  // que no tener comentario: quien lo leyera creeria que 49.999 de 50.000
  // cuenta como pagado.
  //
  // El `estadoActual` que recibe no se usa en el calculo: entra en el parametro
  // porque los diez sitios que llaman lo pasan, y quitarlo los tocaria todos.
  const saldoTotal = Number(params?.saldoTotal || 0)
  if (saldoTotal <= 0) return true

  const recaudadoHoy = Number(params?.recaudadoHoy || 0)
  const cuota = Number(params?.montoCuotaExigible || 0)
  if (!(cuota > 0)) return false

  return recaudadoHoy > 0 && recaudadoHoy >= cuota
}

export const shouldIncludeVisitaInRutaHoyKpis = (
  visita: VisitaParcial | null | undefined,
  hoyBogotaKey: string,
): boolean => {
  if (!visita) return false
  if (isVisitaExigibleHoy(visita, hoyBogotaKey)) return true
  return Number(visita?.recaudadoDelDia ?? visita?.recaudadoPeriodo ?? 0) > 0
}
/**
 * Las tres cosas distintas que se confundían en una sola palabra.
 *
 * Un abono parcial es una GESTIÓN CON RECAUDO realizada y NO es el
 * cumplimiento de la cuota. Con una cuota exigible de $36.000 y un abono de
 * $5.000 quedan $31.000: gestión realizada, cumplimiento parcial. Antes, el
 * mapeador de `daily-visits` —el que alimenta las tablas de administrador,
 * coordinador y supervisor— ponía `'pagado'` con CUALQUIER recaudo
 * (`recaudadoDelDia > 0`), y además dejaba el saldo de ese crédito en 0 en la
 * pantalla. El mismo cliente salía «pagado» para la oficina y «pendiente» para
 * el cobrador, sobre la misma visita y el mismo día.
 *
 * La decisión del peso NO cambia: cumplir es cubrir la cuota completa, sin
 * tolerancia (commit 1208fe63, 18-04-2026). Lo que cambia es que «no cumplida»
 * ya no significa «sin gestión»: `'parcial'` existe y se pinta como
 * `'gestionado'`, que es un estado que ya existía.
 *
 * Las políticas de mora y riesgo no se tocan: esta función no las mira.
 */
export type CumplimientoDeLaObligacion = 'sin_recaudo' | 'parcial' | 'completo'

export const clasificarCumplimientoDeLaObligacion = (params: {
  saldoTotal?: unknown
  recaudadoHoy?: unknown
  /** Lo exigible de la cuota, contra lo que se compara el recaudo del día. */
  montoCuotaExigible?: unknown
  /**
   * Lo que QUEDA de la cuota según el servidor, ya neto de pagos
   * (`montoMetaOperativaPendiente` / `saldoExigibleEnFechaOperativa`). Cuando
   * llega, manda: es la cifra con la que el backend decide.
   */
  saldoPendienteDeLaCuota?: unknown
  /** La marca el backend cuando el pago de la jornada ya cubrió la cuota. */
  cubiertaPorPagoJornada?: unknown
  /** Estado de la cuota: `PAGADA` cierra la obligación evaluada. */
  estadoCuota?: unknown
}): CumplimientoDeLaObligacion => {
  const recaudadoHoy = Number(params?.recaudadoHoy || 0)
  const estadoCuotaCrudo = params?.estadoCuota
  const estadoCuota = (typeof estadoCuotaCrudo === 'string' ? estadoCuotaCrudo : '').toUpperCase()

  const dado = (valor: unknown): boolean =>
    valor !== undefined && valor !== null && valor !== '' && Number.isFinite(Number(valor))

  if (estadoCuota === 'PAGADA' || Boolean(params?.cubiertaPorPagoJornada)) return 'completo'

  // El crédito liquidado cierra la obligación. Se exige que el saldo VENGA:
  // un campo ausente vale 0 al convertirlo, y leer ese 0 como «no debe nada»
  // es el error que ya costó un incidente (`__tests__/cero-no-miente.test.ts`).
  if (dado(params?.saldoTotal) && Number(params?.saldoTotal) <= 0) return 'completo'

  /*
   * Si el servidor dice cuánto QUEDA de la cuota, manda eso y no la
   * comparación de importes.
   *
   * Y hace falta decirlo así: `montoMetaOperativaPendiente` llega ya neto de
   * los pagos del día, así que comparar «lo recaudado hoy» contra «lo que
   * queda» da cumplida cualquier cuota con un abono —medido el 09-12-2026 en
   * las 17 obligaciones con recaudo de la jornada: cuota $36.000, abonado
   * $30.000, pendiente $6.000; comparar 30.000 >= 6.000 las daba por pagadas—.
   */
  if (dado(params?.saldoPendienteDeLaCuota)) {
    if (Number(params?.saldoPendienteDeLaCuota) <= 0) {
      return recaudadoHoy > 0 ? 'completo' : 'sin_recaudo'
    }
    return recaudadoHoy > 0 ? 'parcial' : 'sin_recaudo'
  }

  const completo = shouldMarkVisitaAsPagado({
    saldoTotal: params?.saldoTotal,
    recaudadoHoy: params?.recaudadoHoy,
    montoCuotaExigible: params?.montoCuotaExigible,
  })

  if (completo) return 'completo'
  return recaudadoHoy > 0 ? 'parcial' : 'sin_recaudo'
}

/**
 * El estado visual que le corresponde a ese cumplimiento.
 *
 * `'gestionado'` para el abono parcial, y es a propósito un estado que ya
 * existía: se comprobaron sus consumidores antes de usarlo
 * (`shouldExcludeVisitaFromOperationalMeta` no excluye una visita con recaudo,
 * `computeMetaHoyFromVisitas` y `computeRutaHoyUiStatsFromVisitas` ya saltan
 * cualquier visita con recaudo, `ordenar-visitas-ruta` lo ordena igual que
 * `'pagado'`), así que no mueve ninguna meta ni ninguna cifra de recaudo.
 */
export const estadoDeVisitaSegunCumplimiento = (params: {
  cumplimiento: CumplimientoDeLaObligacion
  hayMora?: boolean
  /*
   * El tipo de vuelta es el subconjunto que esta función produce de verdad, no
   * `EstadoVisita` entero: así encaja en las uniones más estrechas que usan
   * los mapeadores (`ruta-visitas-mapper` no produce `'ausente'`) sin un cast.
   */
}): Extract<EstadoVisita, 'pagado' | 'gestionado' | 'en_mora' | 'pendiente'> => {
  if (params.cumplimiento === 'completo') return 'pagado'
  if (params.cumplimiento === 'parcial') return 'gestionado'
  return params.hayMora ? 'en_mora' : 'pendiente'
}

export const shouldExcludeVisitaFromOperationalMeta = (
  visita: VisitaParcial,
  recaudadoHoyOverride?: unknown,
): boolean => {
  const estadoVisita = String(visita?.estadoVisita || '')
    .toLowerCase()
    .replace(/\s+/g, '_')
  const estado = String(visita?.estado || '')
    .toLowerCase()
    .replace(/\s+/g, '_')
  const esAusente = estadoVisita === 'ausente' || estado === 'ausente'
  const esGestionado = estadoVisita === 'gestionado' || estado === 'gestionado'
  const esReprogramado =
    estadoVisita === 'reprogramado' ||
    estadoVisita === 'reprogramada' ||
    estadoVisita === 'reprogramacion' ||
    estadoVisita === 'reprogramación' ||
    estado === 'reprogramado' ||
    estado === 'reprogramada' ||
    estado === 'reprogramacion' ||
    estado === 'reprogramación'
  const fechaProrrogaKey = normalizeDateKey(
    String(
      visita?.fechaProrroga ||
        visita?.fechaVencimientoProrroga ||
        visita?.cuotaObjetivo?.fechaVencimientoProrroga ||
        '',
    ),
  )
  const hoyBogotaKey = getBogotaNowKey()
  const tieneProrrogaFutura =
    Boolean(visita?.enProrroga || fechaProrrogaKey) &&
    Boolean(fechaProrrogaKey && hoyBogotaKey && fechaProrrogaKey > hoyBogotaKey)
  if (!esAusente && !esGestionado && !esReprogramado && !tieneProrrogaFutura) return false

  const recaudadoHoy =
    recaudadoHoyOverride !== undefined
      ? Number(recaudadoHoyOverride || 0)
      : Number(visita?.recaudadoDelDia ?? visita?.recaudadoPeriodo ?? 0)

  return !(Number.isFinite(recaudadoHoy) && recaudadoHoy > 0)
}

export const shouldShowVisitaEnRutaHoy = (
  visita: VisitaParcial | null | undefined,
  hoyBogotaKey: string,
): boolean => {
  // Regla unificada para las vistas de ruta: usar isVisitaExigibleHoy
  // que ya maneja todos los casos: mora, fecha vencida, gestionado, etc.
  return isVisitaExigibleHoy(visita, hoyBogotaKey)
}

export const computeMetaHoyFromVisitas = (
  visitas: VisitaParcial[],
  hoyBogotaKey: string,
): number => {
  // Calcula la meta visual del día como suma de una cuota normal por obligación.
  // La mora/acumulado vencido vive aparte y no debe inflar la cuota principal.
  if (!Array.isArray(visitas) || visitas.length === 0) return 0
  return visitas.reduce((sum: number, v) => {
    if (!isVisitaExigibleHoy(v, hoyBogotaKey)) return sum
    if (String(v?.estado || '').toLowerCase() === 'pagado') return sum
    if (Number(v?.recaudadoDelDia || 0) > 0) return sum
    const saldo = Number(v?.saldoTotal ?? 0)
    if (saldo <= 0) return sum

    const cuotaBase = resolveCuotaNormalOperativa(v)
    const recHoy = Number(v?.recaudadoDelDia || 0)
    const cuotaPendiente = Math.max(0, cuotaBase - recHoy)
    const cuotaUI = Math.min(cuotaPendiente, saldo > 0 ? saldo : cuotaPendiente)
    return sum + Number(cuotaUI || 0)
  }, 0)
}

export const computeRutaHoyUiStatsFromVisitas = (
  visitas: VisitaParcial[],
  recaudoFallback = 0,
): { meta: number; pendiente: number; recaudo: number } => {
  const visitasSeguras = Array.isArray(visitas) ? visitas : []
  const pendiente = visitasSeguras.reduce((sum: number, v) => {
    if (!v) return sum
    const estadoLower = String(v?.estado || '')
      .toLowerCase()
      .replace(/\s+/g, '_')
    if (estadoLower === 'pagado') return sum
    if (Number(v?.recaudadoDelDia || 0) > 0) return sum

    const cuotaBase = resolveCuotaNormalOperativa(v)
    const recHoy = Number(v?.recaudadoDelDia || 0)
    const saldo = Number(v?.saldoTotal || 0)

    const cuotaPendiente = Math.max(0, cuotaBase - recHoy)
    const cuotaUI = Math.min(cuotaPendiente, saldo > 0 ? saldo : cuotaPendiente)
    return sum + Number(cuotaUI || 0)
  }, 0)

  const recaudoDeVisitas = visitasSeguras.reduce(
    (sum: number, v) => sum + Number(v?.recaudadoDelDia || 0),
    0,
  )
  const recaudo = Math.max(Number(recaudoFallback || 0), recaudoDeVisitas)
  const meta = pendiente > 0 || recaudo > 0 ? pendiente + recaudo : 0

  return { meta, pendiente, recaudo }
}

export const resolveRutaHoyKpiStats = (
  statsHoy: { meta?: unknown; pendiente?: unknown; recaudo?: unknown },
  backend: { meta?: unknown; recaudo?: unknown; eficiencia?: unknown } = {},
  options: { preferUi?: boolean } = {},
): { meta: number; pendiente: number; recaudo: number; eficiencia: number } => {
  const pendienteUi = Math.max(0, Number(statsHoy?.pendiente || 0))
  const recaudoUi = Math.max(0, Number(statsHoy?.recaudo || 0))
  const metaUi = Math.max(0, Number(statsHoy?.meta || 0))
  const recaudoBackend = Math.max(0, Number(backend?.recaudo || 0))
  const metaBackend = Math.max(0, Number(backend?.meta || 0))

  const usarUi = Boolean(options.preferUi) || pendienteUi > 0 || recaudoUi > 0 || metaUi > 0
  const recaudo = usarUi ? recaudoUi : Math.max(recaudoUi, recaudoBackend)
  const meta = usarUi ? pendienteUi + recaudo : Math.max(metaBackend, recaudo)
  const pendiente = usarUi ? pendienteUi : Math.max(0, meta - recaudo)
  /*
   * Sin techo. Aqui habia `Math.min(100, ...)`, y este resolvedor alimenta el
   * KPI de la jornada de varias pantallas: una ruta que recaudaba por encima
   * de su meta se veia igual que una que la cumplia justa. El techo es de la
   * BARRA (`anchoDeBarraDeEficiencia`), no del numero.
   */
  const eficienciaSinRecortar = eficienciaDeLaJornada({ recaudo, meta })
  /*
   * Se quita el TECHO, no el redondeo. El redondeo a un decimal es contrato de
   * esta funcion: varias pantallas imprimen este campo tal cual, y sin el
   * salian quince decimales (`36.508050936575316`). Lo vigilan dos pruebas de
   * `__tests__/lib/rutas-core.test.ts`, que es como se vio.
   */
  const eficiencia =
    eficienciaSinRecortar === null
      ? Math.max(0, Number(backend?.eficiencia || 0))
      : Number(eficienciaSinRecortar.toFixed(1))

  return { meta, pendiente, recaudo, eficiencia }
}

export const isCuotaNoPagada = (cuota: CuotaOperativa | null | undefined): boolean => {
  // Predicado normalizado de "cuota no pagada" (incluye pendientes, vencidas, prorrogadas, etc.).
  const st = String(cuota?.estado || '').toUpperCase()
  return st !== 'PAGADA' && st !== 'PAGADO' && st !== 'ANULADA' && st !== 'ANULADO'
}

export const computeDiasMoraFromCuotas = (
  cuotas: CuotaOperativa[],
  hoyBogotaKey: string,
  frecuenciaPagoRaw?: string | null,
): number => {
  if (!Array.isArray(cuotas) || cuotas.length === 0) return 0
  if (!hoyBogotaKey) return 0

  const frecuencia = String(frecuenciaPagoRaw || '').toUpperCase()
  const vencidasKeys = (cuotas || [])
    .filter((c: CuotaOperativa) => c && isCuotaNoPagada(c))
    .map((c: CuotaOperativa) =>
      normalizeDateKey(resolveFechaEfectivaCuota(c) || String(c?.fechaVencimiento || '')),
    )
    .filter((k) => !!k && k < hoyBogotaKey) as string[]

  if (vencidasKeys.length === 0) return 0
  const oldestKey = vencidasKeys.reduce((min, k) => (k < min ? k : min), vencidasKeys[0])
  if (!oldestKey) return 0

  const parseKeyToBogotaMidday = (key: string) => new Date(`${key}T12:00:00-05:00`)
  const start = parseKeyToBogotaMidday(oldestKey)
  const end = parseKeyToBogotaMidday(hoyBogotaKey)
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0

  if (frecuencia === 'DIARIO') {
    let count = 0
    const cur = new Date(start)
    cur.setDate(cur.getDate() + 1)
    while (cur.getTime() <= end.getTime()) {
      if (cur.getDay() !== 0) count++
      cur.setDate(cur.getDate() + 1)
    }
    return count
  }

  const diff = Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
  return diff > 0 ? diff : 0
}

export const computeDiasMoraFromCuotaObjetivo = (
  cuotaObjetivo: CuotaOperativa | null | undefined,
  hoyBogotaKey: string,
  frecuenciaPagoRaw?: string | null,
): number => {
  if (!cuotaObjetivo || !hoyBogotaKey) return 0

  const estado = String(cuotaObjetivo?.estadoActual ?? cuotaObjetivo?.estado ?? '').toUpperCase()

  if (['PAGADA', 'PAGADO', 'ANULADA', 'ANULADO'].includes(estado)) {
    return 0
  }

  const fecha =
    cuotaObjetivo?.fechaEfectiva ||
    cuotaObjetivo?.fechaVencimientoProrroga ||
    cuotaObjetivo?.fechaVencimiento ||
    ''

  const fechaKey = normalizeDateKey(String(fecha || ''))
  if (!fechaKey || fechaKey >= hoyBogotaKey) return 0

  return computeDiasMoraFromCuotas(
    [
      {
        // 'VENCIDA' fijo, no `estado || 'VENCIDA'`, y no cambia el resultado: el filtro
        // de arriba ya devolvio 0 para PAGADA/PAGADO/ANULADA/ANULADO, asi que aqui solo
        // pueden quedar estados NO pagados, y lo unico que `computeDiasMoraFromCuotas`
        // hace con este campo es pasarlo por `isCuotaNoPagada`, que devuelve true para
        // todos ellos (PENDIENTE, PARCIAL, VENCIDA, PRORROGADA). Antes entraba un
        // `string` suelto donde `CuotaOperativa.estado` ya declara el enum.
        estado: 'VENCIDA',
        fechaVencimiento: fechaKey,
      },
    ],
    hoyBogotaKey,
    frecuenciaPagoRaw,
  )
}

export const computeMontoExigibleHastaHoyFromCuotas = (
  cuotas: CuotaOperativa[],
  hoyBogotaKey: string,
): number => {
  // Regla de negocio clave (mora / abonos parciales):
  // Devuelve el total exigible acumulado hasta HOY (inclusive):
  // suma de todas las cuotas NO PAGADAS cuyo vencimiento efectivo <= hoyBogotaKey.
  //
  // Esto permite que, si el cliente está en mora o viene pagando incompleto,
  // el "montoCuota" mostrado sea la suma de lo pendiente hasta hoy.
  if (!Array.isArray(cuotas) || cuotas.length === 0) return 0
  if (!hoyBogotaKey) return 0

  return cuotas.reduce((sum: number, c) => {
    if (!c || !isCuotaNoPagada(c)) return sum
    const vtoRaw = resolveFechaEfectivaCuota(c) || String(c?.fechaVencimiento || '')
    const vtoKey = normalizeDateKey(vtoRaw)
    if (!vtoKey) return sum
    if (vtoKey > hoyBogotaKey) return sum

    const montoDirecto = c?.montoNominal ?? c?.monto
    const montoFallback = Number(c?.montoCapital || 0) + Number(c?.montoInteres || 0)
    const monto = Number(montoDirecto ?? montoFallback ?? 0)
    const pagado = Number(c?.montoPagado ?? 0)
    const pendiente = monto - pagado
    return sum + (pendiente > 0 ? pendiente : 0)
  }, 0)
}

export const computeMontoNominalHastaHoyFromCuotas = (
  cuotas: CuotaOperativa[],
  hoyBogotaKey: string,
): number => {
  if (!Array.isArray(cuotas) || cuotas.length === 0) return 0
  if (!hoyBogotaKey) return 0

  return cuotas.reduce((sum: number, c) => {
    if (!c || !isCuotaNoPagada(c)) return sum
    const vtoRaw = resolveFechaEfectivaCuota(c) || String(c?.fechaVencimiento || '')
    const vtoKey = normalizeDateKey(vtoRaw)
    if (!vtoKey) return sum
    if (vtoKey > hoyBogotaKey) return sum

    const montoDirecto = c?.montoNominal ?? c?.monto
    const montoFallback = Number(c?.montoCapital || 0) + Number(c?.montoInteres || 0)
    const monto = Number(montoDirecto ?? montoFallback ?? 0)
    return sum + (monto > 0 ? monto : 0)
  }, 0)
}

export const resolveCobradorIdForRouteAction = (
  rutaCobradorId?: string | null,
  sessionUserId?: string | null,
): string => {
  const fromRoute = String(rutaCobradorId || '').trim()
  if (fromRoute) return fromRoute
  return String(sessionUserId || '').trim()
}

/**
 * Lo que este resumen lee de la ruta: seis cifras, cinco de ellas anidadas.
 *
 * Los saco un `grep` de los accesos, no una suposicion. Importa que esten anidadas: ya
 * hubo cuatro pantallas que leyeron estas cifras de la RAIZ, donde el detalle no pone
 * nada, y el `|| 0` se comia el `undefined`. Con el tipo declarado eso ya no compila.
 */
type RutaConEstadisticas = Partial<RutaDeLista> & {
  // `estadisticas` anidado NO esta en `RutaDeLista`: es la forma del DETALLE
  // (`GET /routes/:id`), mientras el LISTADO pone las mismas cifras en la raiz. Las dos
  // conviven a proposito y esta funcion lee las dos, en ese orden.
  estadisticas?: {
    metaDelDia?: number | null
    cobranzaDelDia?: number | null
    recaudoHoy?: number | null
    totalVisitas?: number | null
    visitados?: number | null
  } | null
}

export function resolveRutaDailySummary(
  ruta: RutaConEstadisticas | null | undefined,
  dailyVisits: DailyVisitsResponse | null | undefined,
) {
  // `Partial` y no el tipo a secas: el `?? {}` de la derecha mete un objeto vacio, y
  // sin `Partial` el compilador ve una union con `{}` y deja de encontrar los campos.
  // Todas las lecturas de abajo ya traen su `??`, asi que opcional es lo correcto.
  const resumen: Partial<NonNullable<DailyVisitsResponse['resumen']>> = dailyVisits?.resumen ?? {}

  const obligaciones: ObligacionDeJornada[] = Array.isArray(dailyVisits?.obligaciones)
    ? dailyVisits.obligaciones
    : []

  const metaDesdeObligaciones = obligaciones.reduce((sum: number, o) => {
    const metaPendiente = Number(
      o?.montoMetaOperativaPendiente ??
        o?.prestamo?.montoMetaOperativaPendiente ??
        o?.cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
        o?.prestamo?.cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
        0,
    )
    const recaudado = Number(o?.recaudadoDelDia ?? o?.recaudado ?? 0)
    return sum + Math.max(0, metaPendiente) + Math.max(0, recaudado)
  }, 0)

  const metaResumen = Number(
    resumen.meta ?? ruta?.estadisticas?.metaDelDia ?? ruta?.metaDelDia ?? 0,
  )

  const recaudo = Number(
    resumen.recaudoOperativo ??
      resumen.recaudo ??
      ruta?.estadisticas?.cobranzaDelDia ??
      ruta?.estadisticas?.recaudoHoy ??
      0,
  )

  const meta = obligaciones.length > 0 ? metaDesdeObligaciones : metaResumen

  const pendiente = Math.max(meta - recaudo, 0)

  // Aqui habia una alternativa de mas en cada cadena: `resumen.obligacionesGestionadas`
  // y `resumen.totalObligaciones`. Al declarar el tipo del resumen el compilador dijo
  // que no existen, y es verdad: se rastreo el endpoint daily-visits y su `resumen`
  // manda `visitados` y `total`, no esos dos. Nunca entraban.
  const visitados = Number(resumen.visitados ?? ruta?.estadisticas?.visitados ?? 0)

  const total = Number(resumen.total ?? ruta?.estadisticas?.totalVisitas ?? 0)

  const visitas = Array.isArray(dailyVisits?.visitas) ? dailyVisits.visitas : []

  return {
    meta,
    recaudo,
    pendiente,
    efectividad: meta > 0 ? (recaudo / meta) * 100 : 0,
    visitados,
    total,
    obligaciones,
    visitas,
  }
}
