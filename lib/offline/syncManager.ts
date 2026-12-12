import { bajaLaCopiaPesadaSola, porqueDeLaPolitica } from './politica-de-sincronizacion'
import type { RespuestaIdsAutorizados } from './podar-no-autorizado'
import { estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import { logger } from '@/lib/logger'
import { apiClient } from '@/lib/api/apiClient'
import { apiRequest } from '@/lib/api/api'
import { getCachedSession, restoreOfflineSession } from '@/lib/auth/offlineAuth'
import { decidirSobreLaCopia, firmaDelAlcance } from './dueno-de-la-copia'
import { offlineQueue } from './offlineQueue'
import { offlineStore, OfflinePrestamo, OfflineCuota, OfflineRuta } from './offlineDb'
import type { IdentidadDescarga, PrestamoDeLaPagina, OfflineQueueItem } from './offlineDb'
import { descargarCuotasPendientes } from './cuotas-pendientes'
import { trackOfflineEvent } from './offlineAnalytics'
import { nombreDePersona } from '@/lib/nombre-de-persona'
import type { PrestamoDelListadoParcial } from '@/types/domain'
import type { PaginatedRoutes } from '@/services/routes-service'
import type { Producto } from '@/services/inventario-service'
import type { Caja } from '@/services/contabilidad-service'
import type { Usuario } from '@/services/usuarios-service'
import {
  remapearEndpoint,
  remapearProfundo,
  registrarMapeo,
  extraerIdReal,
  limpiarMapeos,
  contieneTempIdSinResolver,
} from './idRemap'
import { mapearClienteDescargado, type FilaDeClienteDescargado } from './mapear-cliente-descargado'
import { abrirVentana, avanzarVentana, idsReconciliables, type CursorCartera } from './cursor-cartera'

type ClienteDelta = FilaDeClienteDescargado & { actualizadoEn?: string; eliminadoEn?: string | null }
type ManifiestoCartera = RespuestaIdsAutorizados & { revisionesCuotas?: Record<string, unknown> }

function sesionVigente(identidad: IdentidadDescarga) {
  const sesion = getCachedSession()
  return sesion?.token === identidad.token && sesion.user.id === identidad.usuarioId &&
    firmaDelAlcance(sesion.user) === identidad.firma
}

function consultaDeVentana(cursor: CursorCartera): string {
  const parametros = new URLSearchParams({
    limit: String(TAMANO_PAGINA), desde: cursor.desde, cursorId: cursor.id,
  })
  if (cursor.hasta) parametros.set('hasta', cursor.hasta)
  return parametros.toString()
}

function clienteDeLaPagina(fila: ClienteDelta) {
  return { cliente: mapearClienteDescargado(fila), actualizadoEn: fila.actualizadoEn! }
}

function prestamoDeLaPagina(fila: PrestamoDelListadoParcial): PrestamoDeLaPagina | null {
  if (!fila.id || !fila.actualizadoEn || !Number.isFinite(Date.parse(fila.actualizadoEn)) || fila.eliminadoEn) return null
  const prestamo = mapearPrestamoDescargado(fila)
  return ['ACTIVO', 'EN_MORA'].includes(prestamo.estado) ? { prestamo, actualizadoEn: fila.actualizadoEn } : null
}

async function recuperarFaltantes(
  identidad: IdentidadDescarga,
  entidad: string,
  autorizados: Set<string> | null,
  locales: { id: string }[],
  recuperar: (ids: Set<string>, query: string) => Promise<boolean>,
): Promise<boolean | undefined> {
  if (!autorizados) return
  const conocidos = new Set(locales.map(({ id }) => id))
  const faltantes = [...autorizados].filter(id => !conocidos.has(id))
  try {
    for (let i = 0; i < faltantes.length; i += TAMANO_PAGINA) {
      if (!sesionVigente(identidad)) return
      const ids = faltantes.slice(i, i + TAMANO_PAGINA)
      const query = new URLSearchParams({ ids: ids.join(','), limit: String(ids.length) })
      if (!(await recuperar(new Set(ids), query.toString()))) return false
    }
    return true
  } catch (error) {
    logger.warn('[Offline Sync] Quedan IDs autorizados por recuperar:', entidad, mensajeDeError(error, 'Error desconocido'))
    return false
  }
}

/**
 * Lo que se puede sacar de un fallo de red para el registro de diagnostico.
 *
 * Estaba escrito cinco veces, identico, en las cinco descargas: url, metodo,
 * baseURL, cuerpo de la respuesta, codigo, claves crudas y pila. Y estaba escrito
 * sobre un `catch (err)`, asi que nadie comprobaba que esos campos
 * existieran: son de axios, y un fallo que no venga de axios no los trae.
 */
type FalloDeRed = {
  config?: { url?: unknown; method?: unknown; baseURL?: unknown }
  response?: { data?: unknown }
  error?: unknown
  code?: unknown
  stack?: unknown
}

/**
 * `code` y `message` tal cual vienen, sin la busqueda mas amplia de
 * `mensajeDeError`.
 *
 * Hace falta porque de estas dos lecturas cuelgan DECISIONES, no textos: si el
 * fallo es de red no se detienen las demas descargas, y si el mensaje habla de 403
 * la descarga se omite por permisos. `mensajeDeError` tambien mira el cuerpo de la
 * respuesta y un `error.message` anidado, asi que usarlo aqui ampliaria lo que
 * cuenta como un 403. Se deja igual que estaba.
 */
const crudoDeFallo = (fallo: unknown) => {
  const f = (fallo && typeof fallo === 'object' ? fallo : {}) as {
    code?: unknown
    message?: unknown
  }
  return {
    code: f.code,
    message: typeof f.message === 'string' ? f.message : '',
  }
}

const detallesDeFallo = (fallo: unknown) => {
  const f: FalloDeRed = fallo && typeof fallo === 'object' ? fallo : {}
  return {
    url: f.config?.url,
    method: f.config?.method,
    baseURL: f.config?.baseURL,
    responseData: f.response?.data || f.error,
    code: f.code,
    rawKeys: fallo && typeof fallo === 'object' ? Object.keys(fallo) : null,
    stack: f.stack,
  }
}

/**
 * Cuantas veces se reintenta una operacion fallida antes de dejarla como
 * conflicto para que alguien la revise a mano. No se reintenta indefinidamente:
 * una operacion que falla siempre (un 400 por datos invalidos) bloquearia la
 * cola detras de ella.
 */
const MAX_RETRIES = 3

/**
 * Id del usuario sacado del propio token, sin llamar al servidor.
 *
 * Hace falta leerlo asi porque esto corre justo cuando no hay red. Se usa para
 * filtrar la cola: en un celular compartido entre cobradores, cada uno sincroniza
 * solo lo suyo y nadie sube las operaciones que otro dejo pendientes.
 *
 * El `catch` vacio es intencional: si el token esta corrupto o vencido se
 * devuelve `null` y la sincronizacion simplemente no corre. No es un error que
 * haya que reportar.
 */
const getCurrentUserId = (): string | null => {
  if (typeof window === 'undefined') return null
  try {
    const token = localStorage.getItem('token')
    if (!token) return null
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)))
    return payload.sub || payload.id || null
  } catch {
    return null
  }
}

export interface SyncResult {
  processed: number
  succeeded: number
  failed: number
  errors: Array<{ id: string; description: string; error: string }>
}

/**
 * Una fila de `GET /loans` convertida en la copia local de un prestamo.
 *
 * Esta funcion existe aparte y exportada porque el mapeo que habia dentro de
 * `downloadPrestamos` leia claves que ese endpoint NO manda. Comprobado contra la
 * fila que arma `loans.service.ts:1960-1997`:
 *
 *   se leia          el endpoint manda      resultado que quedaba guardado
 *   ---------------  ---------------------  ------------------------------
 *   p.monto          montoPrestado          0 en todos los prestamos
 *   p.saldoPendiente montoPendiente         0 en todos los prestamos
 *   p.cantidadCuotas cuotasTotales          0 en todos los prestamos
 *   p.cliente.nombres cliente (TEXTO)       cadena vacia en todos
 *   p.plazoMeses     no lo manda            0 (sigue asi, ver abajo)
 *
 * Y descartaba una veintena de campos que si venian y que las pantallas offline
 * leen. El efecto se veia en tres sitios: cuentas vencidas mostraba todo el saldo
 * en $0, la ruta del cobrador mostraba cuota y saldo en $0, y el listado de
 * prestamos mostraba "undefined/undefined cuotas" y el pendiente en $0 en verde,
 * como si estuviera pagado.
 *
 * `plazoMeses` se queda en 0 a proposito: el listado no lo manda y no hay de donde
 * sacarlo sin otra peticion. Nadie lo lee de la copia local.
 */
/**
 * Cuantos creditos se piden por pagina.
 *
 * 100, no 200, y esto importaba mas de lo que parecia. El controlador recorta
 * el limite a 100 (`loans.controller.ts`: `Math.min(limit, 100)`), mientras el
 * servicio admite hasta 200 y aqui se pedian 200. El bucle cortaba cuando una
 * pagina traia MENOS de lo pedido, y como el servidor nunca devuelve mas de
 * 100, eso era SIEMPRE: se bajaba una sola pagina. Medido contra el backend
 * real con 8.000 creditos en la base, `limit=200` devuelve 100 filas, asi que
 * la copia local se quedaba en 100 creditos para todo el mundo, en silencio.
 *
 * El techo de 5.000 que habia aqui (`PRESTAMOS_MAXIMOS`) ya no hace falta: el
 * motor de lotes tiene su propia salvaguarda en lotes, no en registros, y lo
 * parcial queda marcado en la copia en vez de solo avisado por el log.
 */
const TAMANO_PAGINA = 100

/**
 * Una fila de `/loans/:id/cuotas` convertida en la copia local de una cuota.
 *
 * Ese endpoint devuelve las filas crudas de Prisma (`getLoanCuotas`, sin enriquecer),
 * asi que los nombres son los de `model Cuota`.
 */
export function mapearCuotaDescargada(
  c: Record<string, unknown>,
  prestamoId: string,
): OfflineCuota {
  const num = (valor: unknown): number => Number(valor) || 0
  const texto = (valor: unknown, siNoHay = ''): string =>
    typeof valor === 'string' && valor ? valor : siNoHay

  return {
    id: String(c.id ?? ''),
    prestamoId,
    numeroCuota: num(c.numeroCuota),
    fechaVencimiento: texto(c.fechaVencimiento),
    monto: num(c.monto),
    montoCapital: num(c.montoCapital),
    montoInteres: num(c.montoInteres),
    montoInteresMora: num(c.montoInteresMora),
    estado: texto(c.estado, 'PENDIENTE'),
    montoPagado: num(c.montoPagado),
    fechaPago: typeof c.fechaPago === 'string' ? c.fechaPago : null,
    /**
     * Se guarda aunque `OfflineCuota` no la exigia: de ella depende el distintivo de
     * prorroga que calcula `enrich-ruta-historial-riesgo` sobre las visitas.
     */
    fechaVencimientoProrroga:
      typeof c.fechaVencimientoProrroga === 'string' ? c.fechaVencimientoProrroga : null,
  }
}

/**
 * Separar lo que sigue vivo de lo que el servidor dio por borrado.
 *
 * Con la sincronizacion incremental la respuesta trae las dos cosas: lo que
 * cambio y lo que se borro -las filas con `eliminadoEn`-. Si no se separan,
 * un credito borrado en la oficina se guarda como uno mas y sigue saliendo en
 * la ruta del cobrador, que podria cobrarlo.
 *
 * Es una funcion aparte para poder probarla: dentro de `downloadAll` haria
 * falta una base de datos y la red para comprobar una decision de tres lineas.
 */

export function separarBorrados<T extends { id?: string; eliminadoEn?: string | null }>(
  filas: T[],
): { vivos: T[]; borradosIds: string[] } {
  const vivos: T[] = []
  const borradosIds: string[] = []
  for (const fila of filas) {
    // Solo una marca de borrado de verdad cuenta: `null`, `undefined` y la
    // cadena vacia significan «vivo», y confundirlos borraria la copia entera.
    if (fila?.eliminadoEn) {
      const id = String(fila.id || '')
      if (id) borradosIds.push(id)
    } else {
      vivos.push(fila)
    }
  }
  return { vivos, borradosIds }
}


/**
 * Lo que entra a `mapearPrestamoDescargado`.
 *
 * Es la fila del listado (`PrestamoDelListado`) en PARCIAL y con `cliente` ensanchado, por
 * dos razones medidas:
 *
 *  - El almacen `prestamos` tiene DOS escritores: esta descarga y `ListadoPrestamos`, que
 *    guarda las filas tal cual. Y hay una prueba —"acepta tambien el cliente como objeto,
 *    por si otro origen alimenta el almacen"— que pasa `{ nombres, apellidos }`. El listado
 *    manda `cliente` como TEXTO ya compuesto; el detalle, como objeto.
 *  - Las pruebas llaman al mapeador con fragmentos, asi que tiene que ser parcial.
 *
 * Antes era `Record<string, unknown>`, que aceptaba leer cualquier nombre sin avisar. Ahi
 * vivian los cuatro campos que se guardaban en 0 en TODOS los prestamos.
 */
type FilaPrestamoDescargable = Omit<PrestamoDelListadoParcial, 'cliente'> & {
  cliente?: string | { nombres?: string; apellidos?: string; razonSocial?: string }
}

export function mapearPrestamoDescargado(p: FilaPrestamoDescargable): OfflinePrestamo {
  const num = (valor: unknown): number => Number(valor) || 0
  const texto = (valor: unknown, siNoHay = ''): string =>
    typeof valor === 'string' && valor ? valor : siNoHay

  return {
    id: String(p.id ?? ''),
    numeroPrestamo: texto(p.numeroPrestamo),
    clienteId: texto(p.clienteId),
    // `cliente` llega como nombre ya compuesto, no como objeto. `nombreDePersona`
    // acepta las dos formas por si otro origen alimenta este almacen.
    clienteNombre: nombreDePersona(p.cliente),
    cliente: nombreDePersona(p.cliente),
    clienteDni: texto(p.clienteDni),
    clienteTelefono: texto(p.clienteTelefono),
    clienteDireccion: texto(p.clienteDireccion),

    monto: num(p.montoPrestado),
    montoPrestado: num(p.montoPrestado),
    montoTotal: num(p.montoTotal),
    // El listado lo llama `montoPendiente`; aqui el campo historico es
    // `saldoPendiente` y lo leen dos pantallas, asi que se guardan los dos.
    saldoPendiente: num(p.montoPendiente),
    montoPendiente: num(p.montoPendiente),
    montoPagado: num(p.montoPagado),
    interesTotal: num(p.interesTotal),
    moraAcumulada: num(p.moraAcumulada),
    cuotaInicial: num(p.cuotaInicial),
    precioVentaArticulo: p.precioVentaArticulo,
    valorCuota: num(p.valorCuota),

    tasaInteres: num(p.tasaInteres),
    // El listado NO manda `plazoMeses` (ver la nota de arriba): queda en 0, y quien lo
    // usa lo comprueba antes (`offP.plazoMeses ? formatLoanTerm(...)`).
    plazoMeses: 0,
    frecuenciaPago: texto(p.frecuenciaPago, 'MENSUAL'),
    estado: texto(p.estado, 'PENDIENTE'),

    cantidadCuotas: num(p.cuotasTotales),
    cuotasTotales: num(p.cuotasTotales),
    cuotasPagadas: num(p.cuotasPagadas),
    cuotasVencidas: num(p.cuotasVencidas),
    progreso: num(p.progreso),

    producto: texto(p.producto),
    tipoProducto: texto(p.tipoProducto),
    tipoPrestamo: texto(p.tipoPrestamo),
    riesgo: texto(p.riesgo),
    ruta: texto(p.ruta),
    rutaNombre: texto(p.rutaNombre),

    fechaInicio: texto(p.fechaInicio),
    fechaFin: texto(p.fechaFin),
    creadoEn: texto(p.creadoEn),
  }
}

// ─── Procesar cola de operaciones pendientes ─────────────────────

// Mutex de módulo para downloadAll: una sola descarga activa por sesión.
// Varias partes de la app pueden pedir downloadAll simultáneamente (login,
// ServiceWorkerRegister, importaciones × 3). Sin este guard se lanzaban 12+
// peticiones paralelas escribiendo IndexedDB al mismo tiempo.
// Mutex de modulo para processQueue: una sola SUBIDA activa.
//
// Medido el 09-12-2026 con el E2E del pago sin senal: un clic del cobrador
// producia DOS POST /payments. El dinero salia bien -la guarda de duplicados
// del servidor rechaza el segundo con 409 «El pago ya fue registrado
// previamente»- pero ese 409 es un fallo definitivo para `syncManager`, asi
// que cada pago offline dejaba un conflicto de sincronizacion PENDIENTE
// falso para que alguien lo revisara. En una ruta de 40 cobros al dia son 40
// conflictos inventados.
//
// La causa: `processQueue` no tenia guarda de reentrada y tiene tres
// llamadores independientes -el efecto de reconexion y el sondeo periodico de
// `use-auto-sync`, mas `useOffline`-. Al volver la senal coinciden dos, leen
// el mismo item en `pending` antes de que ninguno escriba `syncing`, y lo
// envian los dos. Marcar el item no basta: la carrera esta ANTES de la marca.
//
// Mismo patron que `downloadAll`, que ya lo resolvio asi.
let subidaEnCurso: Promise<SyncResult> | null = null

let descargaEnCurso: Promise<{
  clientes: number
  prestamos: number
  rutas: number
  productos: number
  cajas: number
  usuarios: number
}> | null = null

function construirRequestDeCola(
  item: OfflineQueueItem,
  dataRemapeada: unknown,
  token: string | null,
): { requestData: unknown; headers: Record<string, string> } {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(token && { Authorization: `Bearer ${token}` }),
  }

  // Soporte para archivos (Multimedia)
  if (!item.file) {
    headers['Content-Type'] = 'application/json'
    return { requestData: dataRemapeada, headers }
  }

  const formData = new FormData()
  formData.append('file', item.file, item.fileName || 'upload')

  if (dataRemapeada && typeof dataRemapeada === 'object') {
    Object.entries(dataRemapeada as Record<string, unknown>).forEach(([key, value]) => {
      formData.append(
        key,
        typeof value === 'object' ? JSON.stringify(value) : String(value),
      )
    })
  }
  // El navegador pondrá el Content-Type adecuado para FormData
  return { requestData: formData, headers }
}

export const syncManager = {
  /**
   * Sube al servidor todo lo que se hizo sin conexion.
   *
   * Lo dificil no es reenviar las peticiones, es que las operaciones offline se
   * referencian entre si con ids que todavia no existen. Un cobrador puede crear
   * un cliente y acto seguido un credito para ese cliente: el credito apunta a un
   * id temporal (`temp-...`) que el servidor no conoce.
   *
   * De ahi las tres piezas que trabajan juntas:
   *  1. Orden cronologico, para que la creacion vaya antes que quien la usa.
   *  2. Remapeo temp -> real, con el id que devolvio la creacion ya sincronizada.
   *  3. Una guarda final: si tras remapear todavia queda un id temporal, la
   *     operacion se devuelve a pendiente en vez de enviarse. Mandarla daria un
   *     400/404 y la marcaria como conflicto, cuando en realidad solo le faltaba
   *     esperar su turno.
   *
   * Sale sin hacer nada si no hay red o no hay sesion. Nunca lanza: los fallos se
   * acumulan en `result.errors` para que la UI los muestre sin romperse.
   */
  async processQueue(): Promise<SyncResult> {
    if (subidaEnCurso) {
      logger.log(
        '[Offline Sync] processQueue ya en curso — esperando la subida activa',
      )
      return subidaEnCurso
    }
    const ejecutar = async (): Promise<SyncResult> => {
      const vacio: SyncResult = {
        processed: 0,
        succeeded: 0,
        failed: 0,
        errors: [],
      }
      /*
       * `navigator.locks` no existe en jsdom ni en Node, y `navigator` SI
       * existe en Node: hay que preguntar por `locks`, no por `navigator`.
       * Sin Web Locks el mutex de modulo de arriba ya cubre el caso de esta
       * pestana, que es donde se medio el doble envio.
       */
      if (typeof navigator === 'undefined' || !navigator.locks) {
        return this._ejecutarProcessQueue()
      }
      return await navigator.locks.request(
        'credisur-subida',
        { ifAvailable: true },
        async (lock) => (lock ? this._ejecutarProcessQueue() : vacio),
      )
    }
    const enCurso = ejecutar().finally(() => {
      subidaEnCurso = null
    })
    subidaEnCurso = enCurso
    return enCurso
  },

  async _ejecutarProcessQueue(): Promise<SyncResult> {
    const startTime = Date.now()
    const result: SyncResult = { processed: 0, succeeded: 0, failed: 0, errors: [] }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return result
    }

    const currentUserId = getCurrentUserId()
    if (!currentUserId) return result

    let shouldNotifySync = false

    try {
      const pending = (await offlineQueue.getPending()).filter(
        (item) => item.userId === currentUserId,
      )
      const failed = (await offlineQueue.getFailed()).filter(
        (item) => item.userId === currentUserId,
      )

      // Reintentar fallidos con menos de MAX_RETRIES
      const retryable = failed.filter((item) => item.retries < MAX_RETRIES)
      // Orden CRONOLÓGICO (por fecha de creación): garantiza que una entidad se
      // cree antes que las operaciones que la referencian (no puedes referenciar
      // algo antes de crearlo). Esto hace que el remapeo temp→real funcione:
      // el `cliente_create` corre antes que el crédito que apunta a ese cliente,
      // aunque el crédito o un pago tengan mayor prioridad.
      const allToProcess = [...pending, ...retryable].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      )

      shouldNotifySync = allToProcess.length > 0

      // Disparar evento de inicio de sincronización
      if (shouldNotifySync && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('offline-sync-started'))
      }

      await allToProcess.reduce<Promise<void>>(
        (anterior, item) => anterior.then(() => this.procesarItemCola(item, result)),
        Promise.resolve(),
      )

      // Track sync completion
      const duration = Date.now() - startTime
      await trackOfflineEvent('sync', {
        duration,
        recordCount: result.processed,
        success: result.failed === 0,
      })

      // Si ya no queda nada pendiente ni fallido en la cola, los mapeos de ids
      // temporales cumplieron su función: se limpian para no acumularse.
      try {
        const [pend, fail] = await Promise.all([
          offlineQueue.countPending(),
          offlineQueue.countFailed(),
        ])
        if (pend === 0 && fail === 0) limpiarMapeos()
      } catch {
        /* el conteo es best-effort; no afecta el resultado del sync */
      }

      return result
    } finally {
      // Disparar evento de fin de sincronización siempre
      if (shouldNotifySync && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('offline-sync-finished', { detail: result }))
      }
    }
  },

  async procesarItemCola(item: OfflineQueueItem, result: SyncResult): Promise<void> {
    result.processed++
    await offlineQueue.updateStatus(item.id, 'syncing')

    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null

      // Remapear referencias a ids temporales por los ids reales ya conocidos
      // (p. ej. un crédito creado offline que apunta a un cliente cuya
      // creación ya se sincronizó). Se aplica al endpoint y al cuerpo.
      const endpointFinal = remapearEndpoint(item.endpoint)
      const dataRemapeada = remapearProfundo(item.data)

      // Red de seguridad: si tras remapear AÚN queda una referencia a un id
      // temporal (su creación no se ha sincronizado todavía), no enviamos la
      // operación —fallaría con 400/404 y se marcaría como conflicto—; la
      // dejamos pendiente para el próximo intento, cuando su prerrequisito
      // ya tenga id real.
      const quedaTempSinResolver = contieneTempIdSinResolver(endpointFinal, dataRemapeada)
      if (quedaTempSinResolver) {
        await offlineQueue.updateStatus(item.id, 'pending')
        result.processed--
        return
      }

      const { requestData, headers } = construirRequestDeCola(item, dataRemapeada, token)

      const resp = await apiClient.request({
        method: item.method,
        url: endpointFinal,
        data: requestData,
        headers,
        timeout: 30000,
      })

      // Si esta operación era una creación con id temporal, registramos el
      // mapeo temp → real para que las operaciones dependientes que aún
      // están en cola apunten al id correcto.
      if (item.tempId) {
        const idReal = extraerIdReal(resp?.data)
        if (idReal) registrarMapeo(item.tempId, idReal)
      }

      // Éxito: marcar como completado
      await offlineQueue.updateStatus(item.id, 'completed')
      result.succeeded++

      // Eliminar permanentemente tras 3 segundos (para que el usuario vea el check)
      setTimeout(async () => {
        await offlineQueue.remove(item.id)
      }, 3000)
    } catch (err) {
      await this.manejarErrorItemCola(item, err, result)
    }
  },

  async manejarErrorItemCola(item: OfflineQueueItem, err: unknown, result: SyncResult): Promise<void> {
    const status = estadoDeError(err)
    const errorMsg = mensajeDeError(err, 'Error desconocido')

    const newRetries = (item.retries || 0) + 1

    // Si es 401, no reintentar (token expirado) pero no lo borramos (esperamos login)
    if (status === 401) {
      await offlineQueue.updateStatus(
        item.id,
        'failed',
        'Token expirado. Inicie sesión nuevamente.',
        newRetries,
      )
    } else {
      const isFatal =
        status === 409 ||
        status === 400 ||
        status === 403 ||
        status === 404 ||
        newRetries >= MAX_RETRIES

      if (isFatal) {
        // Es un fallo definitivo, tratamos de enviarlo al Pipeline de Fallos Centralizado
        await this.reportarFalloDefinitivo(item, errorMsg, status, newRetries)
      } else {
        // Aún le quedan reintentos, solo actualizamos el error con el contador correcto
        await offlineQueue.updateStatus(item.id, 'failed', errorMsg, newRetries)
      }
    }

    result.failed++
    result.errors.push({ id: item.id, description: item.description, error: errorMsg })
    await trackOfflineEvent('error', { errorMessage: errorMsg })
  },

  async reportarFalloDefinitivo(
    item: OfflineQueueItem,
    errorMsg: string,
    status: number | undefined,
    newRetries: number,
  ): Promise<void> {
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
      await apiClient.request({
        method: 'POST',
        url: '/sync-conflicts/report-failed',
        data: {
          entidad: item.type || 'desconocido',
          operacion: item.method,
          datos: typeof item.data === 'string' ? JSON.parse(item.data) : item.data || {},
          errorMotivo: errorMsg,
          statusCode: status || 0,
          endpoint: item.endpoint,
        },
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` }),
        },
      })

      // Se reportó exitosamente al servidor. Ya podemos borrarlo seguro.
      await offlineQueue.remove(item.id)
    } catch {
      // Si falla el reporte (ej. no hay internet), actualizamos su estado y reintentos para que intente reportarlo después
      await offlineQueue.updateStatus(
        item.id,
        'failed',
        `Fallo definitivo. Pendiente de reporte al servidor. Error: ${errorMsg}`,
        newRetries,
      )
    }
  },

  // ─── Descargar datos para uso offline ────────────────────────

  async downloadClientes(identidad: IdentidadDescarga): Promise<number> {
    try {
      let esperado = (await offlineStore.getSyncMeta('clientes'))?.cursorClientes
      let cursor = abrirVentana(esperado)
      let total = 0
      for (let pagina = 0; pagina < 500; pagina++) {
        if (!sesionVigente(identidad)) break
        const respuesta = await apiRequest<{
          clientes: ClienteDelta[]
          deltaClientes?: { hasta: string }
        }>('GET', '/clients?' + consultaDeVentana(cursor), undefined, { cacheTTL: 0 })
        if (!Array.isArray(respuesta.clientes) || !respuesta.deltaClientes?.hasta) {
          throw new Error('El servidor no confirmo la ventana de clientes')
        }
        const siguiente = avanzarVentana(cursor, respuesta.deltaClientes.hasta, respuesta.clientes, TAMANO_PAGINA)
        const vivos = respuesta.clientes.filter(fila => !fila.eliminadoEn)
        const borrados = respuesta.clientes.filter(fila => fila.eliminadoEn).map(fila => fila.id!)
        if (!(await offlineStore.guardarClientesCartera(
          identidad, vivos.map(clienteDeLaPagina), borrados, { esperado, siguiente },
        ))) break
        total += vivos.length
        esperado = cursor = siguiente
        if (!cursor.hasta) break
      }
      return total
    } catch (error) {
      logger.warn('[Offline Sync] Delta de clientes incompleto:', mensajeDeError(error, 'Error desconocido'))
      return 0
    }
  },

  async downloadPrestamos(identidad: IdentidadDescarga): Promise<number> {
    try {
      let esperado = (await offlineStore.getSyncMeta('prestamos'))?.cursorPrestamos
      let cursor = abrirVentana(esperado)
      let total = 0
      for (let pagina = 0; pagina < 500; pagina++) {
        if (!sesionVigente(identidad)) break
        const respuesta = await apiRequest<{
          prestamos: PrestamoDelListadoParcial[]
          deltaPrestamos?: { hasta: string }
        }>('GET', '/loans?' + consultaDeVentana(cursor), undefined, { cacheTTL: 0 })
        if (!Array.isArray(respuesta.prestamos) || !respuesta.deltaPrestamos?.hasta) {
          throw new Error('El servidor no confirmo la ventana de creditos')
        }
        const siguiente = avanzarVentana(cursor, respuesta.deltaPrestamos.hasta, respuesta.prestamos, TAMANO_PAGINA)
        const vivos: PrestamoDeLaPagina[] = []
        const borrados: string[] = []
        for (const fila of respuesta.prestamos) {
          const copia = prestamoDeLaPagina(fila)
          if (copia) vivos.push(copia)
          else if (fila.id) borrados.push(fila.id)
        }
        if (!(await offlineStore.guardarPaginaPrestamos(identidad, esperado, siguiente, vivos, borrados))) break
        total += vivos.length
        esperado = cursor = siguiente
        if (!cursor.hasta) break
      }
      await trackOfflineEvent('download', { storeName: 'prestamos', recordCount: total })
      return total
    } catch (error) {
      logger.warn('[Offline Sync] Delta de creditos incompleto:', mensajeDeError(error, 'Error desconocido'))
      return 0
    }
  },

  async completarCuotas(identidad: IdentidadDescarga): Promise<void> {
    if (!sesionVigente(identidad)) return
    const cursor = (await offlineStore.getSyncMeta('prestamos'))?.cursorPrestamos
    try {
      const resultado = await descargarCuotasPendientes(
        await offlineStore.cuotasPendientes(),
        async ids => {
          if (!sesionVigente(identidad)) throw new Error('La sesion cambio durante la sincronizacion')
          return apiRequest<Record<string, Record<string, unknown>[]>>(
            'GET', '/loans/cuotas?ids=' + ids.map(encodeURIComponent).join(',') + '&origen=offline',
            undefined, { cacheTTL: 0 },
          )
        },
        async (pendiente, filas) => {
          if (!filas.every(fila => fila?.prestamoId === pendiente.id && typeof fila.id === 'string')) return false
          return offlineStore.confirmarCuotasPendientes(
            identidad, pendiente, filas.map(fila => mapearCuotaDescargada(fila, pendiente.id)),
          )
        },
      )
      if (cursor) await offlineStore.terminarDescargaPrestamos(identidad, cursor)
      if (resultado.cuotas) {
        await trackOfflineEvent('download', { storeName: 'cuotas', recordCount: resultado.cuotas })
      }
    } catch (error) {
      logger.warn('[Offline Sync] Cuotas pendientes:', mensajeDeError(error, 'Error desconocido'))
    }
  },

  async downloadRutas(): Promise<number> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0

    try {
      let token = localStorage.getItem('token')
      if (!token) {
        const restored = restoreOfflineSession()
        token = restored?.token || null
        if (!token) return 0
      }

      const data = await apiRequest<PaginatedRoutes>('GET', '/routes', undefined, {
        timeout: 30000,
        cacheTTL: 0,
      })

      const rutasRaw = Array.isArray(data) ? data : data.data || []
      const rutas: OfflineRuta[] = rutasRaw.map((r) => ({
        id: r.id,
        codigo: r.codigo || '',
        nombre: r.nombre || '',
        zona: r.zona || '',
        activa: r.activa ?? true,
        cobradorId: r.cobradorId || '',
        supervisorId: r.supervisorId || null,
      }))

      await offlineStore.saveMany('rutas', rutas, true)
      await trackOfflineEvent('download', { storeName: 'rutas', recordCount: rutas.length })
      return rutas.length
    } catch (err) {
      const errorMessage = mensajeDeError(err, 'Error desconocido')
      const statusCode = estadoDeError(err) ?? 'N/A'

      if (statusCode === 401 || statusCode === 403) {
        logger.log('[Offline Sync] Descarga de rutas omitida por permisos.')
        return 0
      }

      const errorDetails = {
        message: errorMessage,
        statusCode,
        ...detallesDeFallo(err),
      }

      try {
        console.error(`[Offline Sync] Error descargando rutas: ${JSON.stringify(errorDetails)}`)
      } catch {
        console.error('[Offline Sync] Error descargando rutas (no-serialize)')
      }
      return 0
    }
  },

  async downloadProductos(): Promise<number> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0
    try {
      const data = await apiRequest<Producto[]>('GET', '/inventory', undefined, {
        timeout: 30000,
        cacheTTL: 0,
      })
      const productos = data.map((p) => ({
        id: String(p.id),
        codigo: p.codigo || '',
        nombre: p.nombre || '',
        descripcion: p.descripcion || '',
        categoria: p.categoria || 'General',
        stock: p.stock || 0,
        costo: p.costo || 0,
        activo: p.activo ?? true,
      }))
      await offlineStore.saveMany('productos', productos, true)
      await trackOfflineEvent('download', { storeName: 'productos', recordCount: productos.length })
      return productos.length
    } catch (err) {
      console.error('[Offline Sync] Error descargando productos:', err)
      return 0
    }
  },

  async downloadCajas(): Promise<number> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0
    try {
      const data = await apiRequest<Caja[]>('GET', '/accounting/cajas', undefined, {
        timeout: 30000,
        cacheTTL: 0,
      })
      const cajas = data.map((c) => ({
        id: c.id,
        codigo: c.codigo || '',
        nombre: c.nombre || '',
        tipo: c.tipo || 'RUTA',
        responsable: c.responsable || '',
        saldo: Number(c.saldo) || 0,
        estado: c.estado || 'CERRADA',
      }))
      await offlineStore.saveMany('cajas', cajas, true)
      await trackOfflineEvent('download', { storeName: 'cajas', recordCount: cajas.length })
      return cajas.length
    } catch (err) {
      const errorMessage = mensajeDeError(err, 'Error desconocido')
      const statusCode = estadoDeError(err) ?? 'N/A'

      if (statusCode === 401 || statusCode === 403) {
        logger.log('[Offline Sync] Descarga de cajas omitida por permisos.')
        return 0
      }

      const errorDetails = {
        message: errorMessage,
        statusCode,
        ...detallesDeFallo(err),
      }

      try {
        console.error(`[Offline Sync] Error descargando cajas: ${JSON.stringify(errorDetails)}`)
      } catch {
        console.error('[Offline Sync] Error descargando cajas (no-serialize)')
      }
      return 0
    }
  },

  async downloadUsuarios(): Promise<number> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0
    try {
      const data = await apiRequest<Usuario[]>('GET', '/usuarios', undefined, {
        timeout: 30000,
        cacheTTL: 0,
      })
      const usuarios = data.map((u) => ({
        id: u.id,
        nombres: u.nombres || '',
        apellidos: u.apellidos || '',
        correo: u.correo || '',
        rol: u.rol || 'COBRADOR',
        estado: u.estado || 'ACTIVO',
      }))
      await offlineStore.saveMany('usuarios', usuarios, true)
      await trackOfflineEvent('download', { storeName: 'usuarios', recordCount: usuarios.length })
      return usuarios.length
    } catch (err) {
      const statusCode = estadoDeError(err) ?? 'N/A'
      if (
        statusCode === 401 ||
        statusCode === 403 ||
        crudoDeFallo(err).message.includes('403') ||
        crudoDeFallo(err).message.toLowerCase().includes('forbidden')
      ) {
        logger.log(
          '[Offline Sync] Descarga de usuarios omitida por permisos (SUPERVISOR/COBRADOR).',
        )
        return 0
      }

      const errorDetails = {
        message: mensajeDeError(err, 'Error desconocido'),
        statusCode,
        ...detallesDeFallo(err),
      }

      try {
        console.error(`[Offline Sync] Error descargando usuarios: ${JSON.stringify(errorDetails)}`)
      } catch {
        console.error('[Offline Sync] Error descargando usuarios (no-serialize)')
      }
      return 0
    }
  },

  // Limpiar todos los datos locales para forzar una resincronización limpia
  async clearLocalData(): Promise<void> {
    await offlineStore.clearAll()
    logger.log('[Offline Sync] Datos locales limpiados')
  },

  // Descargar todos los datos para uso offline
  // Guard de concurrencia: si ya hay una descarga en curso, retorna la misma
  // promesa en lugar de lanzar una segunda descarga paralela. Sin esto,
  // confirmar una importación mientras el SW Register descarga generaba 12+
  // peticiones duplicadas escribiendo IndexedDB simultáneamente.
  /**
   * Borrar la copia local si es de otra persona.
   *
   * El id sale de la sesión cacheada, no del token suelto de `localStorage`:
   * es el mismo sitio del que lee el resto del arranque sin conexión, así que
   * no hay dos ideas de quién está dentro.
   *
   * Si no se sabe quién es, NO se borra: una llamada antes de que la sesión
   * esté leída dejaría al cobrador sin datos en la calle, y eso es peor que
   * esperar a la siguiente sincronización.
   */
  async asegurarQueLaCopiaEsDelUsuario(): Promise<void> {
    try {
      const sesion = getCachedSession()
      const usuarioActual = sesion?.user?.id ? String(sesion.user.id) : null
      if (!usuarioActual || !sesion?.user) return
      const firmaActual = firmaDelAlcance(sesion.user)

      const [identidad, hayDatos] = await Promise.all([
        offlineStore.getIdentidadDeLaCopia(),
        offlineStore.hayDatosGuardados(),
      ])

      const decision = decidirSobreLaCopia(identidad.usuarioId, usuarioActual, hayDatos)
      const cambioDeAlcance = identidad.usuarioId === usuarioActual && identidad.firmaAlcance !== firmaActual

      if (decision === 'invalidar' || cambioDeAlcance) {
        logger.warn(
          '[Offline Sync] Cambió la cuenta o su alcance autorizado. Se renueva la copia sin tocar la cola.',
        )
        await offlineStore.clearAll()
      }

      /*
       * Se marca cuando hace falta: tras invalidar, o cuando la copia es
       * propia pero todavía no estaba marcada. Si ya está marcada con este
       * mismo usuario no se reescribe.
       */
      if (decision === 'invalidar' || cambioDeAlcance || !identidad.usuarioId) {
        await offlineStore.setDuenoDeLaCopia(usuarioActual, firmaActual)
      }
    } catch (err) {
      /*
       * Un fallo aquí no puede impedir la sincronización: sin red y con la
       * copia buena, el cobrador tiene que poder trabajar. Se anota y sigue.
       */
      logger.warn(
        `[Offline Sync] No se pudo comprobar el dueño de la copia: ${mensajeDeError(err, 'error desconocido')}`,
      )
    }
  },

  async downloadAll(opciones?: { completa?: boolean }): Promise<{
    clientes: number
    prestamos: number
    rutas: number
    productos: number
    cajas: number
    usuarios: number
  }> {
    if (descargaEnCurso) {
      logger.log('[Offline Sync] downloadAll ya en curso — esperando la descarga activa')
      return descargaEnCurso
    }
    const ejecutar = async () => {
      if (typeof navigator === 'undefined' || !navigator.locks) return this._ejecutarDownloadAll(opciones)
      return await navigator.locks.request('credisur-cartera', { ifAvailable: true }, async lock => lock
        ? this._ejecutarDownloadAll(opciones)
        : { clientes: 0, prestamos: 0, rutas: 0, productos: 0, cajas: 0, usuarios: 0 })
    }
    const enCurso = ejecutar().finally(() => {
      descargaEnCurso = null
    })
    descargaEnCurso = enCurso
    return enCurso
  },

  async verificarAlcanceDeCartera(identidad: IdentidadDescarga, recuperar: boolean): Promise<void> {
    if (!(await offlineStore.copiaVisibleParaLaSesion()) || !sesionVigente(identidad)) return
    const [clientes, prestamos] = await Promise.all([
      offlineStore.getAll<{ id: string }>('clientes'),
      offlineStore.getAll<OfflinePrestamo>('prestamos'),
    ])
    if (!recuperar && !clientes.length && !prestamos.length) return

    const pedir = async (entidad: string, consultar: () => Promise<ManifiestoCartera>): Promise<ManifiestoCartera | null> => {
      try {
        return await consultar()
      } catch (error) {
        const estado = estadoDeError(error)
        if (estado === 401 || estado === 403) return { ids: [], total: 0 }
        logger.warn('[Offline Sync] No se pudo verificar el alcance:', entidad)
        return null
      }
    }
    const [alcanceClientes, alcancePrestamos] = await Promise.all([
      pedir('clients', () => apiRequest('GET', '/clients/ids-autorizados', undefined, { cacheTTL: 0 })),
      pedir('loans', () => apiRequest('GET', '/loans/ids-autorizados', undefined, { cacheTTL: 0 })),
    ])
    if (!sesionVigente(identidad)) return
    const clientesPermitidos = idsReconciliables(alcanceClientes)
    const prestamosPermitidos = idsReconciliables(alcancePrestamos)
    const rechazados = <T extends { id: string }>(locales: T[], permitidos: Set<string>) =>
      locales.filter(({ id }) => !id.startsWith('temp-') && !permitidos.has(id)).map(({ id }) => id)

    if (prestamosPermitidos) {
      await offlineStore.deleteMany('prestamos', rechazados(prestamos, prestamosPermitidos), identidad)
    } else if (clientesPermitidos) {
      // Un backend anterior no expone el manifiesto de creditos.
      await offlineStore.deleteMany('prestamos', prestamos
        .filter(p => !p.id.startsWith('temp-') && p.clienteId && !clientesPermitidos.has(p.clienteId))
        .map(p => p.id), identidad)
    }
    if (clientesPermitidos) {
      await offlineStore.deleteMany('clientes', rechazados(clientes, clientesPermitidos), identidad)
    }
    if (!recuperar) return

    const [metaClientes, metaPrestamos] = await Promise.all([
      offlineStore.getSyncMeta('clientes'), offlineStore.getSyncMeta('prestamos'),
    ])
    const clientesCompletos = metaClientes?.cursorClientes && !metaClientes.cursorClientes.hasta
    const prestamosCompletos = metaPrestamos?.cursorPrestamos && !metaPrestamos.cursorPrestamos.hasta
    const [seRecuperaronClientes, seRecuperaronPrestamos] = await Promise.all([
      recuperarFaltantes(identidad, 'clients', clientesCompletos ? clientesPermitidos : null, clientes, async (ids, query) => {
        const { clientes: filas } = await apiRequest<{ clientes: ClienteDelta[] }>(
          'GET', '/clients?' + query, undefined, { cacheTTL: 0 },
        )
        const vivos = filas.filter(fila => fila.id && ids.has(fila.id) &&
          !fila.eliminadoEn && Number.isFinite(Date.parse(fila.actualizadoEn ?? '')))
        const guardado = await offlineStore.guardarClientesCartera(identidad, vivos.map(clienteDeLaPagina), [])
        return guardado && new Set(vivos.map(fila => fila.id)).size === ids.size
      }),
      recuperarFaltantes(identidad, 'loans', prestamosCompletos ? prestamosPermitidos : null, prestamos, async (ids, query) => {
        const { prestamos: filas } = await apiRequest<{ prestamos: PrestamoDelListadoParcial[] }>(
          'GET', '/loans?' + query, undefined, { cacheTTL: 0 },
        )
        const copias = filas.filter(fila => fila.id && ids.has(fila.id)).flatMap(fila => {
          const copia = prestamoDeLaPagina(fila)
          return copia ? [copia] : []
        })
        const guardado = await offlineStore.guardarPaginaPrestamos(identidad, undefined, undefined, copias, [])
        return guardado && new Set(copias.map(fila => fila.prestamo.id)).size === ids.size
      }),
    ])
    if (seRecuperaronClientes !== undefined) {
      await offlineStore.marcarAlcancePendiente(identidad, 'clientes', !seRecuperaronClientes)
    }
    if (seRecuperaronPrestamos !== undefined) {
      await offlineStore.marcarAlcancePendiente(identidad, 'prestamos', !seRecuperaronPrestamos)
    }

    if (prestamosPermitidos && alcancePrestamos?.revisionesCuotas) {
      const revisiones = new Map<string, string>()
      for (const id of prestamosPermitidos) {
        const huella = alcancePrestamos.revisionesCuotas[id]
        if (typeof huella !== 'string' || !/^(?:[a-f0-9]{32}|sin-cuotas)$/.test(huella)) return
        revisiones.set(id, huella)
      }
      await offlineStore.marcarRevisionesDeCuotas(identidad, revisiones)
    }
  },

  async _ejecutarDownloadAll(opciones?: { completa?: boolean }): Promise<{
    clientes: number
    prestamos: number
    rutas: number
    productos: number
    cajas: number
    usuarios: number
  }> {
    try {
      /*
       * ── Primero: ¿de quién es esta copia? ────────────────────────────────
       *
       * Antes de descargar nada. Si la copia es de otra persona hay que
       * borrarla, porque la descarga iría en modo incremental -hay cursor
       * guardado- y FUSIONARÍA el delta de quien entra sobre la cartera de
       * quien estaba. En un aparato compartido, que es lo normal aquí, eso
       * dejaba los nombres, documentos, teléfonos y direcciones de la ruta de
       * un cobrador en el teléfono del siguiente.
       *
       * Pasa porque al cerrar sesión la copia NO se borra: se programa una
       * purga para 8 h después, a propósito, para que quien vuelva no tenga
       * que descargarlo todo otra vez.
       *
       * La cola de trabajo sin enviar no se toca: `clearAll` la conserva.
       */
      await this.asegurarQueLaCopiaEsDelUsuario()
      const sesion = getCachedSession()
      if (!sesion || !(await offlineStore.copiaVisibleParaLaSesion())) {
        return { clientes: 0, prestamos: 0, rutas: 0, productos: 0, cajas: 0, usuarios: 0 }
      }
      const identidad = { usuarioId: sesion.user.id, token: sesion.token, firma: firmaDelAlcance(sesion.user) }

      /*
       * ── La copia PESADA, solo para quien la necesita sin señal ───────────
       *
       * `clientes` y `prestamos` son miles de filas con la deuda completa de
       * cada uno; los otros cuatro almacenes son decenas. La tabla de
       * `politica-de-sincronizacion.ts` dice, por rol, si los dos pesados se
       * bajan solos, y ahí está escrito el por qué de cada decisión.
       *
       * `completa: true` la salta: es lo que manda el botón de descargar de la
       * cápsula offline, para que un administrador que SÍ va a quedarse sin
       * conexión pueda pedir su copia.
       */
      const rol = getCachedSession()?.user?.rol
      const bajarPesados = !!opciones?.completa || bajaLaCopiaPesadaSola(rol)
      if (!bajarPesados) {
        logger.log(
          `[Offline Sync] Copia pesada omitida para ${String(rol)}: ${porqueDeLaPolitica(rol)} Sigue disponible a petición.`,
        )
      }

      const [clientes, prestamos, rutas, productos, cajas, usuarios] = await Promise.all([
        bajarPesados ? this.downloadClientes(identidad) : Promise.resolve(0),
        bajarPesados ? this.downloadPrestamos(identidad) : Promise.resolve(0),
        this.downloadRutas(),
        this.downloadProductos(),
        this.downloadCajas(),
        this.downloadUsuarios(),
      ])
      // La poda va después de ambas descargas: ninguna puede reinsertar créditos
      // al terminar mientras su cliente ya fue retirado.
      try {
        await this.verificarAlcanceDeCartera(identidad, bajarPesados)
      } finally {
        if (bajarPesados) await this.completarCuotas(identidad)
      }
      return { clientes, prestamos, rutas, productos, cajas, usuarios }
    } catch (err) {
      console.error('[Offline Sync] Error critico en downloadAll:', err)
      return { clientes: 0, prestamos: 0, rutas: 0, productos: 0, cajas: 0, usuarios: 0 }
    }
  },

  // Obtener estado de sincronización
  async getStatus(): Promise<{
    isOnline: boolean
    pendingOps: number
    failedOps: number
    lastSync: Record<string, string | undefined>
    recordCounts: Record<string, number>
  }> {
    const [
      pendingOps,
      failedOps,
      clientesMeta,
      prestamosMeta,
      rutasMeta,
      productosMeta,
      cajasMeta,
      usuariosMeta,
      clientesCount,
      prestamosCount,
      cuotasCount,
      rutasCount,
      productosCount,
      cajasCount,
      usuariosCount,
    ] = await Promise.all([
      offlineQueue.countPending(),
      offlineQueue.countFailed(),
      offlineStore.getSyncMeta('clientes'),
      offlineStore.getSyncMeta('prestamos'),
      offlineStore.getSyncMeta('rutas'),
      offlineStore.getSyncMeta('productos'),
      offlineStore.getSyncMeta('cajas'),
      offlineStore.getSyncMeta('usuarios'),
      offlineStore.count('clientes'),
      offlineStore.count('prestamos'),
      offlineStore.count('cuotas'),
      offlineStore.count('rutas'),
      offlineStore.count('productos'),
      offlineStore.count('cajas'),
      offlineStore.count('usuarios'),
    ])

    return {
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      pendingOps,
      failedOps,
      lastSync: {
        clientes: clientesMeta?.lastSyncAt,
        prestamos: prestamosMeta?.lastSyncAt,
        rutas: rutasMeta?.lastSyncAt,
        productos: productosMeta?.lastSyncAt,
        cajas: cajasMeta?.lastSyncAt,
        usuarios: usuariosMeta?.lastSyncAt,
      },
      recordCounts: {
        clientes: clientesCount,
        prestamos: prestamosCount,
        cuotas: cuotasCount,
        rutas: rutasCount,
        productos: productosCount,
        cajas: cajasCount,
        usuarios: usuariosCount,
      },
    }
  },
}
