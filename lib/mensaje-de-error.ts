/**
 * Los códigos de transporte que no son una respuesta del servidor: la
 * petición no llegó o la respuesta no volvió. Clasifican por `code`, que es
 * estructural; el texto del error solo respalda cuando no hay código.
 */
const CODIGOS_RED = new Set([
  'ERR_NETWORK',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ERR_INTERNET_DISCONNECTED',
  'ERR_CONNECTION_TIMED_OUT',
])
const CODIGOS_TIEMPO = new Set(['ECONNABORTED', 'ETIMEDOUT'])

/**
 * Textos que los clientes HTTP escriben en inglés cuando no hubo respuesta.
 * Solo se consultan cuando el error NO trae `response`: con respuesta, el
 * mensaje lo pone el backend (que ya lo sanea el filtro global) y el `code`
 * de axios es `ERR_BAD_RESPONSE`, no uno de transporte.
 */
const PATRONES_RED =
  /network ?error|failed to fetch|networkerror when attempting|load failed|fetch failed|err_internet_disconnected|econnrefused|econnreset|etimedout|enotfound|eai_again/i
const PATRONES_TIEMPO = /timeout of \d+\s*ms|the operation timed out|timed out/i

/**
 * Marcas de errores de runtime de JavaScript o de infraestructura que no
 * debe ver nadie: «Cannot read properties of undefined», trazas, cuerpos
 * técnicos. Es protección ADICIONAL: la clasificación principal es por
 * estructura (response, code, statusCode), no por idioma.
 */
const PATRONES_RUNTIME =
  /cannot read propert|is not a function|is not defined|unexpected token|is not iterable|null is not an object|undefined is not an object|request failed with status code|\[object object\]/i
const PATRONES_SERVIDOR =
  /econnrefused|econnreset|etimedout|enotfound|err_network|err_bad_response|err_canceled|internal server error|bad request|too many requests|prisma|postgres|sqlstate|stack trace/i

function esMensajeLegible(valor: unknown): valor is string {
  return typeof valor === 'string' && !!valor.trim() &&
    !PATRONES_RUNTIME.test(valor) && !PATRONES_SERVIDOR.test(valor)
}

function mensajeLegible(candidato: unknown): string {
  if (!Array.isArray(candidato)) return esMensajeLegible(candidato) ? candidato : ''
  // ValidationPipe puede devolver una lista de errores de varios campos.
  return candidato.filter(esMensajeLegible).map(m => m.trim()).join(' · ')
}

const esObjeto = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object'

const textoUtil = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : ''

/**
 * Clasifica un fallo de transporte: 'red' (no hubo conexión), 'tiempo'
 * (se agotó la espera) o null (no es de transporte). Solo aplica cuando el
 * error no trae respuesta HTTP: un error CON respuesta es del servidor.
 */
const clasificarTransporte = (error: unknown): 'red' | 'tiempo' | null => {
  if (!esObjeto(error)) return null
  if (esObjeto(error.response)) return null

  const codigo = textoUtil(error.code)
  if (codigo) {
    if (CODIGOS_TIEMPO.has(codigo)) return 'tiempo'
    if (CODIGOS_RED.has(codigo)) return 'red'
  }

  const mensaje = textoUtil(error.message)
  if (mensaje && PATRONES_TIEMPO.test(mensaje)) return 'tiempo'
  if (mensaje && PATRONES_RED.test(mensaje)) return 'red'
  return null
}

/**
 * El motivo real de un fallo, para enseñárselo a quien lo provocó.
 *
 * El backend se toma el trabajo de explicar por qué no pudo hacer algo —«El
 * artículo CEL-A15 tiene 4 plazos y la plantilla admite 3», «El dump no está
 * disponible: el servidor necesita pg_dump»— y `exportService` se toma el de
 * sacar ese texto de la respuesta.
 *
 * La clasificación es por estructura, no por idioma: un error con
 * `response` habla el backend (su `message` ya pasó por el filtro global),
 * un `ApiError` propio ya trae el mensaje normalizado, y un fallo de
 * transporte (axios/fetch sin respuesta) nunca enseña su `message` en
 * inglés. Solo los errores de dominio explícitos —los `Error`/`string` que
 * lanza nuestro código— conservan su texto; los que parecen runtime de
 * JavaScript («Cannot read properties of…») caen al respaldo.
 *
 * `opciones.operacionFinanciera`: para pagos, ventas y movimientos donde un
 * timeout no confirma si la operación se registró, el mensaje no invita a
 * reintentar a ciegas — primero hay que verificar el estado.
 */
export function mensajeDeError(
  error: unknown,
  respaldo: string,
  opciones?: { operacionFinanciera?: boolean },
): string {
  // ── Fallo de transporte: la petición no obtuvo respuesta ────────────────
  const transporte = clasificarTransporte(error)
  if (transporte) {
    if (opciones?.operacionFinanciera) {
      return 'No pudimos confirmar si la operación se registró. Verifica su estado antes de intentarlo nuevamente.'
    }
    return transporte === 'tiempo'
      ? 'La operación está tardando más de lo esperado. Inténtalo nuevamente.'
      : 'No pudimos conectarnos al servidor. Verifica tu conexión a Internet e inténtalo nuevamente.'
  }

  if (!error || typeof error !== 'object') {
    return esMensajeLegible(error) ? error : respaldo
  }

  const posible = error as {
    response?: { data?: { message?: unknown }; message?: unknown }
    data?: { message?: unknown }
    message?: unknown
    error?: { message?: unknown }
  }

  // Los candidatos, en el orden en que los leian las cadenas escritas a mano:
  // primero el cuerpo de la respuesta, luego el desenvuelto, luego el mensaje
  // de arriba y por ultimo el que viene un nivel mas adentro. El mensaje de
  // axios («Request failed with status code 500») se descarta como texto técnico.
  const candidatos: unknown[] = [
    posible.response?.data?.message,
    posible.response?.message,
    posible.data?.message,
    posible.message,
    posible.error?.message,
  ]

  for (const candidato of candidatos) {
    const texto = mensajeLegible(candidato)
    if (texto) return texto
  }

  // Sin mensaje legible pero con estado HTTP, el status explica bastante.
  const estado = estadoDeError(error)
  if (estado !== undefined && estado !== 0) {
    return mensajePorStatus(estado)
  }

  return respaldo
}

/**
 * Texto claro por estado HTTP, para cuando el error no trajo mensaje.
 * Los textos de 403/429 son los que ya usaba `formatErrorForComponent`.
 */
export const mensajePorStatus = (status: number): string => {
  switch (status) {
    case 400:
      return 'Los datos enviados no son válidos. Revise el formulario y vuelva a intentarlo.'
    case 401:
      return 'Su sesión no es válida o expiró. Vuelva a iniciar sesión.'
    case 403:
      return 'No tienes permisos para realizar esta acción.'
    case 404:
      return 'No se encontró el registro solicitado.'
    case 408:
      return 'La solicitud está tardando demasiado. Por favor, verifique su conexión.'
    case 409:
      return 'Este registro fue actualizado por otra persona. Recarga la información antes de guardar.'
    case 429:
      return 'Demasiadas solicitudes. Espera un momento e intenta de nuevo.'
    default:
      return status >= 500
        ? 'Ocurrió un error en el servidor y la operación no se realizó. Inténtelo nuevamente.'
        : 'No se pudo completar la operación.'
  }
}

/**
 * El estado HTTP de un fallo, sea de donde venga.
 *
 * Se leia a mano en 53 sitios y con tres cadenas distintas segun el fichero:
 * `err?.statusCode` (37 veces), `err?.response?.status` (13) y `err?.status` (3).
 * Depende de como se lanzo el fallo: nuestro `apiRequest` pone `statusCode`, axios
 * lo deja en `response.status`, y un `Response` de fetch en `status`. Ninguna de
 * las tres cadenas sola cubre los tres casos, asi que la misma comprobacion —«un
 * 401 no se reintenta»— se comportaba distinto segun donde estuviera escrita.
 *
 * El orden es el de esas cadenas, de la mas usada a la menos, para no cambiar lo
 * que ya decidian los sitios que las tenian.
 *
 * Devuelve `undefined` cuando no hay estado, que es lo que hacian los `?.`: asi
 * una comparacion como `estadoDeError(e) === 401` da falso en vez de reventar.
 */
export function estadoDeError(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined

  const posible = error as {
    statusCode?: unknown
    status?: unknown
    response?: { status?: unknown; data?: { statusCode?: unknown } }
    error?: { statusCode?: unknown }
  }

  const numero = (valor: unknown): number | undefined => {
    if (typeof valor === 'number' && Number.isFinite(valor)) return valor
    if (typeof valor === 'string' && valor.trim() && !Number.isNaN(Number(valor))) {
      return Number(valor)
    }
    return undefined
  }

  // El ultimo es el estado un nivel mas adentro, que 5 sitios leian como
  // `err?.error?.statusCode`: pasa cuando un ApiError envuelve a otro.
  return (
    numero(posible.statusCode) ??
    numero(posible.response?.status) ??
    numero(posible.status) ??
    numero(posible.error?.statusCode) ??
    numero(posible.response?.data?.statusCode)
  )
}

/**
 * El cuerpo crudo de un fallo, para dejarlo en el registro.
 *
 * Cuatro pantallas escribian el mismo par a mano dentro de su `console.error`:
 * `response: err?.response` y `data: err?.response?.data || err?.data`. Es para
 * mirar, no para decidir: quien tenga que decidir algo usa `estadoDeError` o
 * `mensajeDeError`.
 */
export function datosParaRegistro(error: unknown): {
  response?: unknown
  data?: unknown
} {
  if (!error || typeof error !== 'object') return {}
  const f = error as { response?: { data?: unknown }; data?: unknown }
  return { response: f.response, data: f.response?.data ?? f.data }
}

/**
 * El codigo del fallo: `ECONNABORTED` de axios cuando se agota el tiempo,
 * `ERR_NETWORK` cuando no hay red. De estos cuelgan decisiones, no textos.
 */
export function codigoDeError(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const codigo = (error as { code?: unknown }).code
  return typeof codigo === 'string' && codigo ? codigo : undefined
}
