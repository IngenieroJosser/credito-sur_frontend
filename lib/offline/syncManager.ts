import { bajaLaCopiaPesadaSola, porqueDeLaPolitica } from './politica-de-sincronizacion'
import { podarLoNoAutorizado, type RespuestaIdsAutorizados } from './podar-no-autorizado'
import { estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import { logger } from '@/lib/logger'
import { apiClient } from '@/lib/api/apiClient'
import { apiRequest } from '@/lib/api/api'
import { getCachedSession, restoreOfflineSession } from '@/lib/auth/offlineAuth'
import { decidirSobreLaCopia, firmaDelAlcance } from './dueno-de-la-copia'
import { offlineQueue } from './offlineQueue'
import { offlineStore, OfflinePrestamo, OfflineCuota, OfflineRuta } from './offlineDb'
import { trackOfflineEvent } from './offlineAnalytics'
import { nombreDePersona } from '@/lib/nombre-de-persona'
import type { Cliente } from '@/services/clientes-service'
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
import { descargarPorLotes } from './descarga-por-lotes'
import { mapearClienteDescargado } from './mapear-cliente-descargado'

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
 * Cuantos prestamos como maximo se le piden las cuotas, y cuantos caben en UNA peticion.
 *
 * `CUOTAS_POR_LOTE` paso de 5 a 100 porque cambio su significado: antes eran peticiones en
 * paralelo (una por credito) y ahora son creditos dentro de una sola peticion. El tope del
 * endpoint es 300.
 *
 * El techo es por un admin: `GET /loans` acota por cobrador
 * (`collectorLoanScope`), asi que un cobrador baja solo los creditos de su ruta
 * —decenas— pero un admin podria traerse los 500 del limite. Con 200 se cubre el caso
 * real y no se dispara el numero de peticiones.
 */
/*
 * Se bajan las cuotas de TODOS los creditos que se guardaron, sin tope.
 *
 * Aqui habia `CUOTAS_MAX_PRESTAMOS = 200`, elegido «porque cubre el caso
 * real». No lo cubre: deja al credito 201 en adelante sin cuotas offline y
 * sin que nada lo diga, y la app esta hecha para trabajar sin señal. Como el
 * endpoint acepta 300 ids por peticion y aqui se mandan de 100 en 100, bajar
 * mil creditos son diez peticiones, una sola vez, al descargar.
 */
const CUOTAS_POR_LOTE = 100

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
const PRESTAMOS_POR_PAGINA = 100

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
 * Baja las cuotas de varios prestamos, de a `CUOTAS_POR_LOTE` peticiones.
 *
 * Por que una peticion por prestamo: `GET /loans` NO devuelve el arreglo `cuotas` y no
 * tiene ningun flag para pedirlo; la fila del listado solo trae los conteos ya
 * calculados. Las cuotas completas estan en `/loans/:id` y en `/loans/:id/cuotas`, las
 * dos por credito. Se usa la segunda, que es la mas liviana.
 *
 * Un fallo en un prestamo no tumba el resto: se queda sin sus cuotas y ya.
 */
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

async function descargarCuotasDePrestamos(ids: string[]): Promise<OfflineCuota[]> {
  const cuotas: OfflineCuota[] = []

  // Sin token no hay autenticación: retornar vacío en lugar de generar 401s
  if (typeof window === 'undefined') return cuotas
  const token = localStorage.getItem('token')
  if (!token) {
    logger.warn('[Offline Sync] Sin token al descargar cuotas, omitiendo.')
    return cuotas
  }

  for (let i = 0; i < ids.length; i += CUOTAS_POR_LOTE) {
    const lote = ids.slice(i, i + CUOTAS_POR_LOTE)

    // UNA petición por lote, no una por crédito. Medido antes del cambio: abrir un tablero
    // disparaba 104 peticiones a `/loans/:id/cuotas` —el 82% de todas las de la pantalla— y
    // con el límite de 300 por minuto bastaban dos tableros para agotarlo.
    const respuesta = await apiRequest<Record<string, unknown[]>>(
      'GET',
      `/loans/cuotas?ids=${lote.map(encodeURIComponent).join(',')}`,
      undefined,
      { timeout: 30000, cacheTTL: 0 },
    ).catch(() => ({}) as Record<string, unknown[]>)

    for (const prestamoId of lote) {
      const filas = respuesta?.[prestamoId]
      if (!Array.isArray(filas)) continue
      for (const fila of filas) {
        if (fila && typeof fila === 'object') {
          cuotas.push(mapearCuotaDescargada(fila as Record<string, unknown>, prestamoId))
        }
      }
    }
  }

  return cuotas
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
let descargaEnCurso: Promise<{
  clientes: number
  prestamos: number
  rutas: number
  productos: number
  cajas: number
  usuarios: number
}> | null = null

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

      for (const item of allToProcess) {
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
            continue
          }

          let requestData = dataRemapeada
          const headers: Record<string, string> = {
            Accept: 'application/json',
            ...(token && { Authorization: `Bearer ${token}` }),
          }

          // Soporte para archivos (Multimedia)
          if (item.file) {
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
            requestData = formData
            // El navegador pondrá el Content-Type adecuado para FormData
          } else {
            headers['Content-Type'] = 'application/json'
          }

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
            } else {
              // Aún le quedan reintentos, solo actualizamos el error con el contador correcto
              await offlineQueue.updateStatus(item.id, 'failed', errorMsg, newRetries)
            }
          }

          result.failed++
          result.errors.push({ id: item.id, description: item.description, error: errorMsg })
          await trackOfflineEvent('error', { errorMessage: errorMsg })
        }
      }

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

  // ─── Descargar datos para uso offline ────────────────────────

  async downloadClientes(): Promise<number> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      logger.warn('[Offline Sync] Sin conexión a internet, omitiendo descarga de clientes')
      return 0
    }

    try {
      let token = localStorage.getItem('token')
      if (!token) {
        const restored = restoreOfflineSession()
        token = restored?.token || null
        if (!token) {
          logger.warn('[Offline Sync] No hay token de autenticación disponible')
          return 0
        }
      }

      // Sincronización incremental: solo descargar lo que cambió desde la
      // última vez. Igual que préstamos: primera vez completo, después delta.
      const metaClientes = await offlineStore.getSyncMeta('clientes')
      const desde = metaClientes?.lastSyncAt || null
      const incremental = Boolean(desde)

      /*
       * ── Un solo camino: el delta, también la primera vez ─────────────────
       *
       * La descarga completa usaba el listado normal (`?page=`), y eso costaba
       * caro por una razón medida: ese endpoint calcula en CADA página las
       * estadísticas globales y la lista de IDs del scope, que la
       * sincronización no mira. Medido contra 5.000 clientes:
       *
       *     listado completo, 100 filas .......  751 ms
       *     listado completo,   1 fila  .......  412 ms   ← coste fijo
       *     delta,            100 filas .......   14 ms
       *
       * O sea unos 400 ms por página de trabajo tirado, 51 páginas seguidas:
       * la primera sincronización tardaba 117 s contra este mismo servidor.
       *
       * Con `desde` en la época se usa el camino del delta, que trae las
       * mismas filas con un `select` escueto y pagina por CURSOR en vez de
       * por `skip` -sin saltos si algo se modifica mientras se descarga-.
       *
       * Y el estado final es el mismo: en cuanto hay una segunda
       * sincronización, todas van por aquí de todos modos.
       */
      const EPOCA = '1970-01-01T00:00:00.000Z'
      const cursorDeArranque = desde || EPOCA

      logger.log(
        `[Offline Sync] Iniciando descarga de clientes${incremental ? ' (incremental)' : ' (completa)'}...`,
      )

      /*
       * ── Descarga por lotes, reanudable ───────────────────────────────────
       *
       * Antes esto acumulaba TODAS las filas en memoria y guardaba una sola
       * vez al final, con un tope de 20 páginas. Dos consecuencias medidas:
       *
       *   - con más de 2.000 clientes la copia quedaba incompleta a
       *     propósito (la base de pruebas tiene 5.000);
       *   - un corte a mitad -red, pestaña cerrada, batería- no dejaba nada
       *     guardado, porque el único `put` venía al final.
       *
       * Ahora cada lote se guarda con su cursor en la misma transacción, así
       * que lo traído se queda y la siguiente sincronización continúa donde
       * se cortó. El motor está en `descarga-por-lotes.ts` y el porqué de
       * cada decisión, ahí.
       *
       * Los dos caminos usan modos distintos porque el backend pagina
       * distinto: el delta filtra por `desde` (cursor) y la descarga completa
       * ordena por `creadoEn desc` y solo acepta `page`.
       */
      const LIMITE = 100
      let totalGuardados = 0
      let totalBorrados = 0
      let primerLote = true

      const guardarLote = async (
        filas: (Cliente & { eliminadoEn?: string | null; actualizadoEn?: string })[],
        cursor: string | null,
        parcial: boolean,
      ) => {
        const { vivos, borradosIds } = separarBorrados(filas)
        /*
         * El mapeo vive en `mapearClienteDescargado` y omite a propósito los
         * campos que el delta no trae, en vez de rellenarlos con `0`. El
         * `|| 0` que había aquí ponía a cero la deuda y quitaba la ruta de
         * cada cliente tocado por un incremental.
         */
        const clientes = vivos.map((f) => mapearClienteDescargado(f))

        /*
         * `overwrite` SOLO en el primer lote de una descarga completa: vacía
         * el almacén una vez y los lotes siguientes se añaden. Hacerlo en
         * todos los lotes borraría el anterior en cada paso y la copia
         * acabaría con la última página.
         */
        const vaciarPrimero = !incremental && primerLote
        primerLote = false

        await offlineStore.saveManyConBorrados(
          'clientes',
          clientes,
          borradosIds,
          vaciarPrimero,
          cursor,
          parcial,
        )

        totalGuardados += clientes.length
        totalBorrados += borradosIds.length
      }

      const pedirPagina = async (cursor: string | null, limite: number) => {
        /*
         * Siempre `page=1`: lo que avanza es el cursor. Con `page` creciente
         * y `desde` fijo se saltarían filas en cuanto algo se modificara a
         * mitad de la descarga, porque `skip` cuenta sobre un conjunto que ya
         * cambió.
         */
        const sufijo = `?desde=${encodeURIComponent(cursor ?? cursorDeArranque)}&limit=${limite}&page=1`

        const data = await apiRequest<Cliente[] | { clientes: Cliente[] }>(
          'GET',
          `/clients${sufijo}`,
          undefined,
          { timeout: 30000, cacheTTL: 0 },
        )
        return Array.isArray(data) ? data : ((data as { clientes?: Cliente[] }).clientes ?? [])
      }

      const resultado = await descargarPorLotes({
        pedirPagina,
        guardarLote,
        cursorInicial: cursorDeArranque,
        limite: LIMITE,
        modo: 'cursor',
        alAvanzar: ({ lotes, recibidas }) => {
          logger.log(`[Offline Sync] clientes: lote ${lotes}, ${recibidas} filas recibidas`)
        },
      })

      if (resultado.parcial) {
        /*
         * Que quede DICHO. Con `tope-de-lotes` el motor vuelve sin un último
         * guardado, así que la marca de parcial se escribe aquí: lista vacía,
         * cursor `null` -no avanzar- y `parcial` en `true`. Sin esto, la
         * pantalla presentaría como completa una copia que no lo es.
         */
        if (resultado.motivo === 'tope-de-lotes') {
          await offlineStore.saveManyConBorrados('clientes', [], [], false, null, true)
        }
        logger.warn(
          `[Offline Sync] La copia de clientes quedó PARCIAL (${resultado.motivo}) tras ${resultado.lotes} lotes.`,
        )
      }

      if (totalBorrados > 0) {
        logger.log(
          `[Offline Sync] ${totalBorrados} clientes eliminados se quitaron de la copia local.`,
        )
      }

      await trackOfflineEvent('download', { storeName: 'clientes', recordCount: totalGuardados })
      logger.log(
        `[Offline Sync] Descarga de clientes completada: ${totalGuardados} registros en ${resultado.lotes} lotes${resultado.parcial ? ' (PARCIAL)' : ''}`,
      )
      return totalGuardados
    } catch (err) {
      const errorMessage = mensajeDeError(err, 'Error desconocido')
      const statusCode = estadoDeError(err) ?? 'N/A'

      if (statusCode === 401 || statusCode === 403) {
        logger.log('[Offline Sync] Descarga de clientes omitida por permisos.')
        return 0
      }

      const errorDetails = {
        message: errorMessage,
        statusCode,
        ...detallesDeFallo(err),
      }

      try {
        console.error(`[Offline Sync] Error descargando clientes: ${JSON.stringify(errorDetails)}`)
      } catch {
        console.error('[Offline Sync] Error descargando clientes (no-serialize)')
      }

      // Si es un error de red, no lanzar excepción para evitar que detenga otras descargas
      const crudo = crudoDeFallo(err)
      if (
        statusCode === 0 ||
        crudo.code === 'ERR_NETWORK' ||
        crudo.message.includes('Network Error')
      ) {
        logger.warn(
          '[Offline Sync] Error de red al descargar clientes. El servidor puede no estar disponible.',
        )
      }

      return 0
    }
  },

  async downloadPrestamos(): Promise<number> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0

    try {
      let token = localStorage.getItem('token')
      if (!token) {
        const restored = restoreOfflineSession()
        token = restored?.token || null
        if (!token) return 0
      }

      /*
       * Se piden TODAS las paginas, no una de 500.
       *
       * Antes era `GET /loans?limit=500`, y el backend recorta cualquier
       * `limit` por encima de 200 (`getAllLoans`: `Math.min(..., 200)`). O
       * sea que la copia local se quedaba en 200 creditos SIEMPRE, en
       * silencio: ni un aviso, ni una pagina siguiente. Para un cobrador con
       * su ruta daba igual; para la oficina, o para un cobrador de una ruta
       * grande, faltaba cartera sin que nada lo dijera.
       */
      /*
       * Solo lo que cambio desde la ultima bajada.
       *
       * Antes se traia la cartera entera en cada arranque y se REEMPLAZABA
       * el almacen. Con una conexion mala -la de un cobrador en zona sin
       * cobertura- eso es la diferencia entre una peticion de unos kilobytes
       * y bajarse todo otra vez.
       *
       * `desde` sale del propio almacen (`lastSyncAt`, que `saveMany` ya
       * guardaba). La primera vez no hay, y entonces se baja todo.
       */
      const metaPrestamos = await offlineStore.getSyncMeta('prestamos')
      const desde = metaPrestamos?.lastSyncAt || null
      const incremental = Boolean(desde)
      const sufijoDesde = desde ? `&desde=${encodeURIComponent(desde)}` : ''

      /*
       * ── Descarga por lotes, reanudable ───────────────────────────────────
       *
       * Antes: acumular hasta 5.000 creditos en memoria, paginar con `page`
       * sobre un `desde` fijo, y guardar una sola vez al final. Tres fallos a
       * la vez:
       *
       *   - el bucle cortaba en la primera pagina (ver PRESTAMOS_POR_PAGINA);
       *   - con `page` creciente y `desde` fijo, `skip` cuenta sobre un
       *     conjunto que cambia mientras se descarga, asi que se saltan
       *     filas;
       *   - un corte a mitad no dejaba NADA guardado.
       *
       * Ahora se pagina por cursor -el servidor ordena por `actualizadoEn`
       * ascendente cuando viene `desde`, asi que el delta es un prefijo- y
       * cada lote se guarda con su cursor en la misma transaccion.
       */
      const EPOCA = '1970-01-01T00:00:00.000Z'
      const cursorDeArranque = desde || EPOCA
      let totalGuardados = 0
      let totalBorrados = 0
      let totalDescartados = 0
      let primerLote = true
      /*
       * Los ids de lo que SI se guardo, para bajarles las cuotas despues. Hay
       * que acumularlos lote a lote: con la descarga troceada ya no existe una
       * lista final de todo lo guardado.
       */
      const idsGuardados: string[] = []

      const guardarLote = async (
        filas: PrestamoDelListadoParcial[],
        cursor: string | null,
        parcial: boolean,
      ) => {
        /*
         * Lo borrado se QUITA, no se guarda. Con `desde` el servidor incluye
         * las filas con `eliminadoEn`; guardarlas como las demas dejaria un
         * credito borrado en la oficina saliendo en la ruta del cobrador, y
         * podria cobrarse.
         */
        const { vivos, borradosIds } = separarBorrados(filas)
        const mapeados = vivos.map(mapearPrestamoDescargado)

        /*
         * Solo lo operativo. Un FINALIZADO o un ARCHIVADO no se cobra, y
         * guardarlo ocuparia sitio en el telefono sin servir para nada.
         */
        const operativos = mapeados.filter(
          (pr) =>
            pr.estado === 'ACTIVO' ||
            pr.estado === 'VENCIDO' ||
            pr.estado === 'EN_MORA' ||
            pr.estado === 'PENDIENTE',
        )
        totalDescartados += mapeados.length - operativos.length

        /*
         * Los NO operativos que ya estuvieran guardados hay que quitarlos: un
         * credito que se finalizo desde la ultima sincronizacion llega en el
         * delta con su estado nuevo, y si solo se filtrara, la copia local se
         * quedaria con la version vieja —ACTIVO— para siempre.
         */
        const aQuitar = [
          ...borradosIds,
          ...mapeados.filter((pr) => !operativos.includes(pr)).map((pr) => pr.id),
        ]

        const vaciarPrimero = !incremental && primerLote
        primerLote = false

        await offlineStore.saveManyConBorrados(
          'prestamos',
          operativos,
          aQuitar,
          vaciarPrimero,
          cursor,
          parcial,
        )

        totalGuardados += operativos.length
        totalBorrados += aQuitar.length
        for (const pr of operativos) if (pr.id) idsGuardados.push(pr.id)
      }

      const resultado = await descargarPorLotes({
        pedirPagina: async (cursor, limite) => {
          const data = await apiRequest<{ prestamos?: PrestamoDelListadoParcial[] }>(
            'GET',
            `/loans?limit=${limite}&page=1&desde=${encodeURIComponent(cursor ?? cursorDeArranque)}`,
            undefined,
            { timeout: 30000, cacheTTL: 0 },
          )
          return data.prestamos || []
        },
        guardarLote,
        cursorInicial: cursorDeArranque,
        limite: PRESTAMOS_POR_PAGINA,
        modo: 'cursor',
        alAvanzar: ({ lotes, recibidas }) => {
          logger.log(`[Offline Sync] creditos: lote ${lotes}, ${recibidas} filas recibidas`)
        },
      })

      if (resultado.parcial) {
        if (resultado.motivo === 'tope-de-lotes') {
          await offlineStore.saveManyConBorrados('prestamos', [], [], false, null, true)
        }
        logger.warn(
          `[Offline Sync] La copia de creditos quedo PARCIAL (${resultado.motivo}) tras ${resultado.lotes} lotes.`,
        )
      }

      if (totalBorrados > 0) {
        logger.log(
          `[Offline Sync] ${totalBorrados} creditos se quitaron de la copia local (borrados o ya no operativos).`,
        )
      }
      if (totalDescartados > 0) {
        logger.log(`[Offline Sync] ${totalDescartados} creditos no operativos no se guardaron.`)
      }
      logger.log(
        `[Offline Sync] Descarga de creditos completada: ${totalGuardados} registros en ${resultado.lotes} lotes${resultado.parcial ? ' (PARCIAL)' : ''}`,
      )

      await trackOfflineEvent('download', { storeName: 'prestamos', recordCount: totalGuardados })

      // Aqui habia un bucle que leia `p.cuotas` de cada fila del listado. Ese arreglo
      // NO existe: `GET /loans` solo manda los conteos ya calculados
      // (`cuotasPagadas`, `cuotasTotales`, `cuotasVencidas`). Asi que el bucle nunca
      // corria, el almacen `cuotas` no se llenaba NUNCA, y encima el
      // `saveMany('prestamos', ..., true)` de arriba lo borra en cada login.
      //
      // Se veia en el detalle de prestamo sin conexion: la tabla de cuotas salia
      // vacia siempre. Ahora se bajan de verdad, una peticion por credito y de a
      // cinco, solo para los que se guardan (ya filtrados a los estados operativos).
      // De TODOS los que se guardaron, sin recortar: un credito sin sus
      // cuotas no se puede cobrar sin señal, que es para lo que existe esto.
      const idsParaCuotas = idsGuardados
      const allCuotas = await descargarCuotasDePrestamos(idsParaCuotas)

      if (allCuotas.length > 0) {
        await offlineStore.saveMany('cuotas', allCuotas)
        await trackOfflineEvent('download', { storeName: 'cuotas', recordCount: allCuotas.length })
      }

      return totalGuardados
    } catch (err) {
      const statusCode = estadoDeError(err) ?? 'N/A'
      if (statusCode === 401 || statusCode === 403) {
        logger.log('[Offline Sync] Descarga de préstamos omitida por permisos.')
        return 0
      }

      const errorDetails = {
        message: mensajeDeError(err, 'Error desconocido'),
        statusCode,
        ...detallesDeFallo(err),
      }

      try {
        console.error(`[Offline Sync] Error descargando préstamos: ${JSON.stringify(errorDetails)}`)
      } catch {
        console.error('[Offline Sync] Error descargando préstamos (no-serialize)')
      }
      return 0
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
    descargaEnCurso = this._ejecutarDownloadAll(opciones).finally(() => {
      descargaEnCurso = null
    })
    return descargaEnCurso
  },

  async verificarAlcanceDeCartera(): Promise<void> {
    if (!(await offlineStore.copiaVisibleParaLaSesion())) return
    const [clientes, prestamos] = await Promise.all([
      offlineStore.count('clientes'), offlineStore.count('prestamos'),
    ])
    if (!clientes && !prestamos) return

    const usuario = getCachedSession()?.user.id
    let alcance: RespuestaIdsAutorizados
    try {
      alcance = await apiRequest<RespuestaIdsAutorizados>(
        'GET', '/clients/ids-autorizados', undefined, { timeout: 30000, cacheTTL: 0 },
      )
    } catch (err) {
      const status = estadoDeError(err)
      if ((status === 401 || status === 403) && usuario === await offlineStore.getDuenoDeLaCopia()) {
        // Una denegación explícita invalida la copia, nunca la cola de pagos.
        await offlineStore.clearAll()
      } else {
        logger.warn('[Offline Sync] No se pudo comprobar el alcance de la cartera local.')
      }
      return
    }
    if (usuario !== getCachedSession()?.user.id) return
    await podarLoNoAutorizado({
      pedirIds: async () => alcance,
      idsLocales: async () => (await offlineStore.getAll<{ id: string }>('clientes')).map((c) => c.id),
      prestamosLocales: () => offlineStore.getAll<OfflinePrestamo>('prestamos'),
      borrar: (store, ids) => offlineStore.deleteMany(store, ids),
      registrar: (m) => logger.log(m),
    })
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
      if (!(await offlineStore.copiaVisibleParaLaSesion())) {
        return { clientes: 0, prestamos: 0, rutas: 0, productos: 0, cajas: 0, usuarios: 0 }
      }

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
        bajarPesados ? this.downloadClientes() : Promise.resolve(0),
        bajarPesados ? this.downloadPrestamos() : Promise.resolve(0),
        this.downloadRutas(),
        this.downloadProductos(),
        this.downloadCajas(),
        this.downloadUsuarios(),
      ])
      // La poda va después de ambas descargas: ninguna puede reinsertar créditos
      // al terminar mientras su cliente ya fue retirado.
      await this.verificarAlcanceDeCartera()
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
