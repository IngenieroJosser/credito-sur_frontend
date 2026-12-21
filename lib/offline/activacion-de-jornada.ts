/**
 * La activación de la jornada, recordada en el aparato.
 *
 * ── El defecto ──────────────────────────────────────────────────────────────
 *
 * `VistaCobrador` arranca con `rutaActivadaHoy = false` y lo resuelve pidiendo
 * `GET /routes/:id/activacion-hoy` con `cacheTTL: 0`. Sin conexión la petición
 * falla, el `catch` se la traga sin decir nada, el estado se queda en `false` y
 * `rutaOperable` bloquea **todas** las acciones de cobranza. El cobrador que
 * activó su ruta por la mañana, con señal, se queda sin poder cobrar en cuanto
 * entra en una zona sin cobertura.
 *
 * ── Por qué no se arregla subiendo el TTL ───────────────────────────────────
 *
 * Un TTL más alto cachea *una respuesta HTTP* sin saber de quién es, de qué
 * ruta ni de qué día. Dos cobradores en el mismo aparato compartirían la
 * caché, y una respuesta de ayer serviría hoy. Lo que hace falta es un permiso
 * con dueño y con fecha, que es lo que guarda este módulo.
 *
 * ── Qué se guarda, y qué hace falta para que valga ──────────────────────────
 *
 * Solo se guarda lo que el SERVIDOR confirmó. Para que el registro sirva como
 * respaldo tienen que cumplirse las cuatro condiciones a la vez:
 *
 *  1. el usuario es el mismo que lo guardó —la clave lleva su id—;
 *  2. la ruta es la misma;
 *  3. la fecha operativa del registro es HOY en hora de Bogotá;
 *  4. el reloj del aparato no ha ido hacia atrás (ver abajo).
 *
 * Si falla cualquiera, no hay respaldo y la pantalla se queda bloqueada, que es
 * el lado seguro: un cobrador bloqueado llama a la oficina; un cobrador
 * cobrando sin autorización deja dinero sin respaldo.
 *
 * ── El reloj del aparato ────────────────────────────────────────────────────
 *
 * La fecha de hoy se calcula con el reloj del aparato, así que moverlo cambia
 * qué día es. Hacia adelante no abre nada: el registro de ayer deja de
 * coincidir y queda bloqueado. Hacia atrás sí podría revivir la activación de
 * un día anterior, y contra eso se guarda la fecha operativa MÁS ALTA que el
 * servidor ha confirmado nunca: si el día que calcula el aparato es anterior a
 * esa, el reloj está atrasado y no se da respaldo.
 *
 * ── Lo que esto NO resuelve ─────────────────────────────────────────────────
 *
 * Si a alguien le **revocan** el permiso o le **reasignan** la ruta mientras
 * está sin conexión, el aparato no puede saberlo: seguirá dejándole cobrar
 * hasta que recupere señal. Es inherente a trabajar desconectado y no se puede
 * cerrar desde el cliente. Lo que sí está garantizado es que el backend es la
 * autoridad final: los pagos encolados se validan al sincronizar y los que no
 * se puedan aplicar quedan como conflicto, sin borrarse.
 */

const CLAVE_BASE = 'credisur:activacion-jornada'
const CLAVE_TOPE_DE_FECHA = 'credisur:activacion-jornada:tope-fecha'

/** Lo que el servidor confirmó de una jornada. */
export type ActivacionConfirmada = {
  /** Clave de día de Bogotá (`YYYY-MM-DD`) de la jornada activada. */
  claveDia: string
  /** Si la ruta está activada hoy. */
  activada: boolean
  /** Si además es operable (no completada, no día no laboral). */
  operable: boolean
  /** Cuándo se guardó, en ISO, solo para diagnóstico. */
  guardadaEn: string
  /**
   * `true` cuando la activación solo está ENCOLADA en el aparato, sin que el
   * servidor la haya confirmado: el cobrador la pidió sin señal y la cola la
   * está reintentando. Vale para operar offline igual que una confirmada,
   * porque los pagos que encole después se validan al sincronizar —pero la
   * pantalla lo dice, para que nadie crea que la oficina ya lo autorizó.
   */
  pendiente?: boolean
}

function almacen(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    return window.localStorage
  } catch {
    // Un navegador con el almacenamiento bloqueado lanza al tocarlo.
    return null
  }
}

function clave(usuarioId: string, rutaId: string) {
  return `${CLAVE_BASE}:${usuarioId}:${rutaId}`
}

/** El día más alto que el servidor ha confirmado, para detectar el reloj atrasado. */
function topeDeFecha(): string {
  return almacen()?.getItem(CLAVE_TOPE_DE_FECHA) || ''
}

function subirTopeDeFecha(claveDia: string) {
  const tienda = almacen()
  if (!tienda || !claveDia) return
  if (claveDia > topeDeFecha()) tienda.setItem(CLAVE_TOPE_DE_FECHA, claveDia)
}

/**
 * Guarda lo que el servidor acaba de confirmar.
 *
 * Se llama SIEMPRE que la respuesta llega, también cuando dice que la ruta no
 * está activada: así, si luego se corta la conexión, el respaldo refleja el
 * último estado real y no uno optimista.
 */
export function guardarActivacionConfirmada(params: {
  usuarioId: string | null | undefined
  rutaId: string | null | undefined
  claveDia: string
  activada: boolean
  operable: boolean
}): void {
  const tienda = almacen()
  const { usuarioId, rutaId, claveDia } = params
  if (!tienda || !usuarioId || !rutaId || !claveDia) return

  const registro: ActivacionConfirmada = {
    claveDia,
    activada: Boolean(params.activada),
    operable: Boolean(params.operable),
    guardadaEn: new Date().toISOString(),
  }
  try {
    tienda.setItem(clave(usuarioId, rutaId), JSON.stringify(registro))
    subirTopeDeFecha(claveDia)
  } catch {
    // Cuota llena: se queda sin respaldo, que es el lado seguro.
  }
}

/**
 * Guarda una activación que el servidor TODAVÍA no confirmó.
 *
 * El cobrador la pidió sin señal: `routesService.activarHoy` la encoló y
 * devolvió el valor optimista. Este registro la deja operable en el aparato
 * —si no, la jornada entera quedaría bloqueada hasta que volviera la señal,
 * que es justo el caso que la activación offline viene a cubrir— pero marcada
 * `pendiente` para que la interfaz lo diga y para que la primera respuesta
 * del servidor la reemplace por la verdad.
 *
 * No toca el tope de fecha: ese solo lo sube lo que el servidor confirmó, y
 * una activación encolada no es confirmación de nada.
 */
export function guardarActivacionPendiente(params: {
  usuarioId: string | null | undefined
  rutaId: string | null | undefined
  claveDia: string
}): void {
  const tienda = almacen()
  const { usuarioId, rutaId, claveDia } = params
  if (!tienda || !usuarioId || !rutaId || !claveDia) return

  const registro: ActivacionConfirmada = {
    claveDia,
    activada: true,
    operable: true,
    pendiente: true,
    guardadaEn: new Date().toISOString(),
  }
  try {
    tienda.setItem(clave(usuarioId, rutaId), JSON.stringify(registro))
  } catch {
    // Cuota llena: se queda sin respaldo, que es el lado seguro.
  }
}

/** Por qué no hay respaldo, cuando no lo hay. */
export type MotivoSinRespaldo =
  | 'sin-almacen'
  | 'sin-usuario'
  | 'sin-registro'
  | 'otro-dia'
  | 'reloj-atrasado'

export type RespaldoDeActivacion =
  | {
      hay: true
      activada: boolean
      operable: boolean
      claveDia: string
      /** La activación está encolada en el aparato, sin confirmar por el servidor. */
      pendiente: boolean
    }
  | { hay: false; motivo: MotivoSinRespaldo }

/**
 * El respaldo de la activación de HOY para este usuario y esta ruta.
 *
 * `claveDiaHoy` se pasa desde fuera, calculada en hora de Bogotá, para que esta
 * función no lea el reloj por su cuenta y se pueda ejercitar.
 */
export function leerActivacionVigente(params: {
  usuarioId: string | null | undefined
  rutaId: string | null | undefined
  claveDiaHoy: string
}): RespaldoDeActivacion {
  const tienda = almacen()
  if (!tienda) return { hay: false, motivo: 'sin-almacen' }

  const { usuarioId, rutaId, claveDiaHoy } = params
  if (!usuarioId || !rutaId || !claveDiaHoy) {
    return { hay: false, motivo: 'sin-usuario' }
  }

  const tope = topeDeFecha()
  if (tope && claveDiaHoy < tope) {
    return { hay: false, motivo: 'reloj-atrasado' }
  }

  let registro: ActivacionConfirmada | null = null
  try {
    const crudo = tienda.getItem(clave(usuarioId, rutaId))
    registro = crudo ? (JSON.parse(crudo) as ActivacionConfirmada) : null
  } catch {
    registro = null
  }
  if (!registro || typeof registro !== 'object') {
    return { hay: false, motivo: 'sin-registro' }
  }
  if (registro.claveDia !== claveDiaHoy) {
    return { hay: false, motivo: 'otro-dia' }
  }

  return {
    hay: true,
    activada: Boolean(registro.activada),
    operable: Boolean(registro.operable),
    claveDia: registro.claveDia,
    pendiente: registro.pendiente === true,
  }
}

/** Olvida el respaldo de una ruta. Se usa al cerrar sesión. */
export function olvidarActivacion(
  usuarioId: string | null | undefined,
  rutaId: string | null | undefined,
): void {
  const tienda = almacen()
  if (!tienda || !usuarioId || !rutaId) return
  try {
    tienda.removeItem(clave(usuarioId, rutaId))
  } catch {
    // nada que hacer
  }
}
