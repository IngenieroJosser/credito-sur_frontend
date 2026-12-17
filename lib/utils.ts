import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import { baseApi } from '@/lib/api/baseUrl'
import { formatFechaBogota } from '@/lib/format-date'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Lee un numero a partir de un texto de dinero, sin saber de antemano si viene
 * en formato colombiano o ingles.
 *
 * El problema: en Colombia el punto separa miles y la coma decimales
 * (`1.234,56`), pero al sistema llegan cifras de las dos formas —del backend en
 * JSON, de inputs escritos a mano, de celdas de Excel importadas—. `"1.234"`
 * puede querer decir mil doscientos treinta y cuatro o uno con 234.
 *
 * Las reglas, en orden:
 *  1. Si hay COMA, es formato colombiano: los puntos son miles y la coma es el
 *     decimal.
 *  2. Si hay MAS DE UN punto, tienen que ser separadores de miles (`1.234.567`),
 *     porque un numero no lleva dos decimales.
 *  3. Un solo punto con una o dos cifras detras (`1234.56`) es decimal ingles.
 *  4. Cualquier otro caso con un solo punto se trata como separador de miles:
 *     `1.234` son mil doscientos treinta y cuatro, que es lo que significa en
 *     el 99% de las cifras de esta aplicacion.
 *
 * Interpretar mal esto no falla: muestra un credito de 1.200.000 como 1,2.
 */
const parseCurrencyLikeValue = (amount: number | string | null | undefined) => {
  if (typeof amount !== 'string') return Number(amount)
  const cleaned = amount.trim().replace(/[^\d.,-]/g, '')
  if (!cleaned) return 0

  const dotCount = (cleaned.match(/\./g) || []).length
  const commaCount = (cleaned.match(/,/g) || []).length

  if (commaCount > 0) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'))
  }

  if (dotCount > 1) {
    const parts = cleaned.split('.')
    const last = parts[parts.length - 1] || ''
    const normalizedLast = last.length > 3 ? last.slice(0, 3) : last
    return Number([...parts.slice(0, -1), normalizedLast].join(''))
  }

  if (/^-?\d+\.\d{1,2}$/.test(cleaned)) {
    return Number(cleaned)
  }

  return Number(cleaned.replace(/\./g, ''))
}

// Math.trunc(-0.4) devuelve -0, y Intl pinta el cero negativo como "-$ 0": salia
// un signo menos sobre un valor que en realidad es cero (un residuo de centavos).
// Sumar 0 lo normaliza a 0 sin tocar ningun otro valor.
const sinCeroNegativo = (n: number) => (n === 0 ? 0 : n)

export const formatCurrency = (amount: number | string | null | undefined) => {
  const numeric = parseCurrencyLikeValue(amount)
  const safe = sinCeroNegativo(Number.isFinite(numeric) ? Math.trunc(numeric) : 0)
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(safe)
}

export const formatMilesCOP = (amount: number) => {
  const safe = sinCeroNegativo(Number.isFinite(amount) ? Math.trunc(amount) : 0)
  return new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(safe)
}

export const formatCOPInputValue = (raw: string) => {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  return formatMilesCOP(Number(digits))
}

/**
 * Un importe YA numerico, para rellenar un campo de dinero.
 *
 * No es lo mismo que `formatCOPInputValue`, que recibe lo que la persona va
 * teclando —una cadena con lo que sea dentro— y lo limpia. Esta recibe un
 * numero que ya esta en el sistema y lo deja listo para el campo.
 *
 * El cero sale como campo VACIO, no como «0»: un campo que dice 0 se lee como
 * un importe de cero pesos, y aqui lo que pasa es que no hay importe. Es la
 * misma regla que `Cifra` con los huecos.
 *
 * Estaba escrita tres veces, identica, en `admin/notificaciones`, en
 * `NotificacionDetalleModal` y en `EditarPrestamoModal`.
 */
export const formatCOPDesdeNumero = (valor: number | undefined | null) => {
  if (valor === undefined || valor === null || valor === 0) return ''
  return formatMilesCOP(valor)
}

export const parseCOPInputToNumber = (raw: string) => {
  const digits = raw.replace(/\D/g, '')
  return Number(digits || '0')
}

export const getDisplayedCOPInteger = (amount: number) => {
  return parseCOPInputToNumber(formatMilesCOP(amount))
}

export const isSameDisplayedCOPAmount = (received: number, expected: number) => {
  return Number(received || 0) === getDisplayedCOPInteger(expected)
}

type LoanTermFormatInput = {
  plazoMeses?: number | string | null
  cantidadCuotas?: number | string | null
  frecuenciaPago?: string | null
}

const pluralizeEs = (value: number, singular: string, plural: string) => {
  return `${value} ${value === 1 ? singular : plural}`
}

export const formatLoanTerm = ({
  plazoMeses,
  cantidadCuotas,
  frecuenciaPago,
}: LoanTermFormatInput) => {
  const frecuencia = String(frecuenciaPago || '').toUpperCase()
  const cuotas = Number(cantidadCuotas || 0)
  const meses = Number(plazoMeses || 0)

  if (Number.isFinite(cuotas) && cuotas > 0) {
    const value = Math.round(cuotas)
    if (frecuencia === 'DIARIO') return pluralizeEs(value, 'día', 'días')
    if (frecuencia === 'SEMANAL') return pluralizeEs(value, 'semana', 'semanas')
    if (frecuencia === 'QUINCENAL') return pluralizeEs(value, 'quincena', 'quincenas')
    if (frecuencia === 'MENSUAL') return pluralizeEs(value, 'mes', 'meses')
  }

  if (!Number.isFinite(meses) || meses <= 0) return 'Sin plazo'
  if (frecuencia === 'DIARIO') return pluralizeEs(Math.max(1, Math.round(meses * 30)), 'día', 'días')
  if (frecuencia === 'SEMANAL') return pluralizeEs(Math.max(1, Math.round(meses * 4)), 'semana', 'semanas')
  if (frecuencia === 'QUINCENAL') return pluralizeEs(Math.max(1, Math.round(meses * 2)), 'quincena', 'quincenas')

  const mesesMostrados = Number.isInteger(meses) ? meses : Math.round(meses * 10) / 10
  return pluralizeEs(mesesMostrados, 'mes', 'meses')
}

export const formatMilesCOPDecimal = (amount: number) => {
  const safe = sinCeroNegativo(Number.isFinite(amount) ? Math.trunc(amount * 100) / 100 : 0)
  return new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe)
}

const splitCopDecimalParts = (raw: string) => {
  const s = String(raw ?? '')
  const cleaned = s.replace(/\./g, '') // quitar separadores de miles
  const parts = cleaned.split(',')
  const intPart = (parts[0] || '').replace(/\D/g, '')
  const decRaw = (parts[1] || '').replace(/\D/g, '').slice(0, 2)
  return { intPart, decRaw, hasComma: cleaned.includes(',') }
}

export const formatCOPDecimalTypingInputValue = (raw: string) => {
  const s = String(raw ?? '')
  if (!s.trim()) return ''

  const { intPart, decRaw, hasComma } = splitCopDecimalParts(s)
  if (!intPart) return ''

  const intNum = Number(intPart || '0')
  const intFmt = new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(intNum)

  if (!hasComma) return intFmt
  return `${intFmt},${decRaw}`
}

export const formatCOPDecimalBlurInputValue = (raw: string) => {
  const s = String(raw ?? '')
  if (!s.trim()) return ''

  const { intPart, decRaw } = splitCopDecimalParts(s)
  if (!intPart) return ''

  const intNum = Number(intPart || '0')
  const intFmt = new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(intNum)

  return `${intFmt},${decRaw.padEnd(2, '0')}`
}

export const parseCOPDecimalInputToNumber = (raw: string) => {
  const s = String(raw ?? '').trim()
  if (!s) return 0
  const normalized = s.replace(/\./g, '').replace(',', '.')
  const n = Number(normalized)
  return isNaN(n) ? 0 : n
}

export const resolveMediaUrl = (rawUrl: unknown) => {
  if (!rawUrl) return ''
  let url = String(rawUrl).trim()
  if (!url) return ''

  // 1. Si ya es una URL absoluta, la devolvemos tal cual
  if (url.startsWith('http://') || url.startsWith('https://')) return url

  // 2. DEUDA TÉCNICA: Limpiar prefijos accidentales (/uploads/) si el contenido es de Cloudinary
  // Esto corrige registros antiguos que se guardaron mal en la DB
  if (url.startsWith('/uploads/') || url.startsWith('uploads/')) {
    const potentialId = url.replace(/^\/?uploads\//, '')
    // Si el resto de la cadena parece un ID de Cloudinary (ej: contiene el nombre del proyecto o es un hash largo)
    if (
      potentialId.includes('creditos-del-sur') || 
      potentialId.includes('clientes/') ||
      (potentialId.length > 15 && !potentialId.includes('.'))
    ) {
      url = potentialId
    }
  }

  // 3. Detectar si es un Public ID de Cloudinary
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.replace(/\s/g, '') || 'ds8zlwm97';
  const looksLikeCloudinary = 
    url.length > 10 && 
    !url.includes('.') && 
    !url.startsWith('/') && 
    !url.startsWith('http');

  if (cloudName && looksLikeCloudinary) {
    const isVideo = /\.(mp4|webm|ogg|mov)$/i.test(url) || url.includes('/videos/')
    return `https://res.cloudinary.com/${cloudName}/${isVideo ? 'video' : 'image'}/upload/${url}`
  }

  // 4. Fallback a servidor local (API base)
  const cleanUrl = url.startsWith('/') ? url : `/${url}`
  return `${baseApi()}${cleanUrl}`
}

/**
 * Si el texto es un UUID (version 1 a 5).
 *
 * Estaba copiado BYTE A BYTE en cuatro sitios: el detalle de ruta de admin y de
 * coordinador, SupervisorCobroView y `useCrearCreditoOperativo`. Se usa para distinguir un
 * id real de un id temporal offline (`temp-...`), asi que conviene que la regla sea una.
 */
export const isUuid = (value?: string | null) => {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || '').trim(),
  )
}

/**
 * «hace 5 min», «hace 3 h», «hace 2 días» — para que una alerta se lea como
 * viva. Devuelve '' si la fecha no se entiende.
 */
export const tiempoTranscurrido = (value?: string | Date | null) => {
  if (!value) return ''
  const fecha = value instanceof Date ? value : new Date(value)
  const ms = fecha.getTime()
  if (Number.isNaN(ms)) return ''
  const dif = Date.now() - ms
  if (dif < 0) return 'recién'
  const min = Math.floor(dif / 60000)
  if (min < 1) return 'hace un momento'
  if (min < 60) return `hace ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.floor(h / 24)
  if (d < 30) return `hace ${d} ${d === 1 ? 'día' : 'días'}`
  return formatFechaBogota(fecha, { day: '2-digit', month: 'short' })
}
