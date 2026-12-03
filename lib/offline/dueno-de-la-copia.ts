/**
 * De quién es la copia local, y qué hacer cuando entra otra persona.
 *
 * ── El problema ───────────────────────────────────────────────────────────
 *
 * La copia offline no guardaba a quién pertenece. Y al cerrar sesión no se
 * borra al instante: se programa una purga para 8 h después, a propósito, para
 * que quien vuelva a entrar no tenga que descargarlo todo otra vez.
 *
 * Las dos cosas juntas son un agujero en un aparato compartido, que en este
 * negocio es lo normal:
 *
 *   1. El cobrador A sincroniza su ruta: 500 clientes en IndexedDB.
 *   2. A cierra sesión. La purga queda para dentro de 8 h.
 *   3. El cobrador B entra diez minutos después.
 *   4. La sincronización de B ve un cursor guardado, así que va en modo
 *      INCREMENTAL: pide solo el delta y lo FUSIONA sobre lo que hay.
 *   5. B termina con los 500 clientes de A más su propio delta.
 *
 * Y no salta nada, porque para el código es una copia válida con un cursor
 * válido. Los nombres, documentos, teléfonos y direcciones de la cartera de A
 * quedan en el aparato de B.
 *
 * ── La regla ──────────────────────────────────────────────────────────────
 *
 * La copia tiene UN dueño. Si quien sincroniza no es el dueño, los datos se
 * borran y se descarga de cero. No se fusiona, no se intenta filtrar: lo que
 * no es de esta persona no se queda.
 *
 * La cola de trabajo sin enviar NO se toca: son operaciones que alguien hizo y
 * que todavía tienen que llegar al servidor. Perderlas sería perder dinero
 * registrado, y el remapeo de ids ya las reenlaza por su cuenta.
 */

/** Clave del marcador en el almacén de metadatos. */
export const CLAVE_DUENO = '__dueno__'

export function firmaDelAlcance(usuario: { rol: string; permisos?: string[] }) {
  return JSON.stringify([usuario.rol, [...new Set(usuario.permisos ?? [])].sort()])
}

/** Lo que se decide al comparar. */
export type DecisionDeDueno =
  /** Misma persona: seguir con la copia que hay. */
  | 'continuar'
  /** Copia de otra persona: borrarla y descargar de cero. */
  | 'invalidar'
  /** No hay copia ni dueño: nada que borrar. */
  | 'estrenar'

/**
 * Qué hacer con la copia local, dado su dueño guardado y quién sincroniza.
 *
 * Separado del almacén para poder probarlo sin IndexedDB, que es la razón de
 * que la comprobación anterior -repartida entre el login y la purga- no
 * tuviera ninguna prueba.
 */
export function decidirSobreLaCopia(
  duenoGuardado: string | null | undefined,
  usuarioActual: string | null | undefined,
  hayDatos: boolean,
): DecisionDeDueno {
  /*
   * Sin usuario actual no se puede decidir, y borrar sería lo peor: una
   * llamada temprana —antes de que la sesión esté leída— dejaría al cobrador
   * sin datos en la calle. Se continúa y se decidirá cuando se sepa.
   */
  if (!usuarioActual) return 'continuar'

  if (!duenoGuardado) {
    /*
     * Sin dueño guardado hay dos casos muy distintos, y confundirlos deja el
     * agujero abierto una última vez:
     *
     *   - no hay datos: es un estreno, no hay nada que borrar;
     *   - HAY datos: es una copia anterior a que esto existiera, y no se sabe
     *     de quién es. Se borra. Cuesta una descarga completa, una sola vez,
     *     y es la única respuesta que no deja la cartera de otro en el
     *     aparato.
     */
    return hayDatos ? 'invalidar' : 'estrenar'
  }

  return duenoGuardado === usuarioActual ? 'continuar' : 'invalidar'
}
