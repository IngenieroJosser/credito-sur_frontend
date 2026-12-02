/**
 * Si las estadísticas guardadas pueden alimentar las tarjetas, y con qué aviso.
 *
 * ── El problema ───────────────────────────────────────────────────────────
 *
 * Las tarjetas de indicadores muestran cifras GLOBALES —cuántos clientes hay
 * en total, cuántos en mora— que el servidor calcula sobre todo el alcance
 * autorizado. Sin conexión no se pueden recalcular, así que se guardan las del
 * último refresco bueno.
 *
 * El riesgo es presentar unas cifras globales viejas, o de OTRA CUENTA, como
 * si fueran las de ahora. Un cobrador que entra en el aparato que antes usó el
 * administrador vería el total de la financiera entera como si fuera su ruta.
 *
 * ── Los cuatro estados ────────────────────────────────────────────────────
 *
 *   `al-dia`         las cifras corresponden a esta copia: se muestran.
 *   `desactualizada` son de una generación anterior de la copia: se muestran
 *                    diciendo de cuándo son.
 *   `parcial`        la copia se descargó truncada: las cifras locales NO
 *                    representan el conjunto y no se presentan como globales.
 *   `no-disponible`  no hay cifras guardadas, o son de otra cuenta.
 *
 * Los dos del medio se veían igual antes, y son distintos: «desactualizada»
 * es que falta lo nuevo, y «parcial» es que falta parte de lo viejo y no va a
 * llegar por su cuenta.
 *
 * ── Por qué el recuento no basta ──────────────────────────────────────────
 *
 * La comprobación anterior era «mismo usuario y mismo número de registros».
 * Que el número coincida NO demuestra que el contenido sea el mismo: una
 * sincronización que borra dos clientes y añade otros dos deja el mismo
 * recuento con un conjunto distinto. Por eso se compara además la GENERACIÓN
 * —el `lastSyncAt` del almacén cuando se guardaron las cifras—, que cambia en
 * cada descarga.
 */

export type EstadoDeLosIndicadores =
  | 'al-dia'
  | 'desactualizada'
  | 'parcial'
  | 'no-disponible';

/** Lo que se guardó junto a las cifras. */
export type StatsGuardadas = {
  /** Id del usuario al que pertenecen. */
  usuarioId: string | null;
  /** Registros que tenía la copia local cuando se guardaron. */
  recordCount: number;
  /** El `lastSyncAt` del almacén en ese momento. */
  generacion?: string | null;
  /** Si la copia estaba truncada cuando se guardaron. */
  parcial?: boolean;
};

/** El estado del almacén local ahora mismo. */
export type EstadoDelAlmacen = {
  /** Registros que hay guardados. */
  registros: number;
  /** El `lastSyncAt` actual. */
  generacion?: string | null;
  /** Si la última descarga quedó truncada. */
  parcial?: boolean;
};

export function estadoDeLosIndicadores(
  guardadas: StatsGuardadas | null | undefined,
  almacen: EstadoDelAlmacen,
  usuarioIdActual: string | null,
): EstadoDeLosIndicadores {
  if (!guardadas) return 'no-disponible';

  /*
   * El aislamiento por cuenta va primero y no admite matices: unas cifras de
   * otro usuario no se muestran ni como «desactualizadas». El alcance
   * autorizado de un cobrador y el de un administrador no son comparables.
   */
  if (guardadas.usuarioId !== usuarioIdActual) return 'no-disponible';

  /*
   * La copia truncada manda sobre lo demás. Aunque las cifras sean de esta
   * misma generación, lo que hay guardado no representa el conjunto, así que
   * no se pueden presentar como globales.
   */
  if (almacen.parcial || guardadas.parcial) return 'parcial';

  /*
   * La generación es la comprobación buena. Si falta en lo guardado —cifras
   * escritas por una versión anterior del código— se cae al recuento, que es
   * mejor que nada pero no demuestra que el contenido sea el mismo.
   */
  if (guardadas.generacion && almacen.generacion) {
    return guardadas.generacion === almacen.generacion
      ? 'al-dia'
      : 'desactualizada';
  }

  return guardadas.recordCount === almacen.registros
    ? 'al-dia'
    : 'desactualizada';
}

/** Si en ese estado las cifras se pueden mostrar como globales. */
export function sePuedenMostrarComoGlobales(
  estado: EstadoDeLosIndicadores,
): boolean {
  /*
   * «Desactualizada» sí se muestra: una cifra de ayer con su fecha delante es
   * útil. «Parcial» no, porque no es una cifra vieja: es una cifra de un
   * trozo, y presentarla como global miente sobre el tamaño de la cartera.
   */
  return estado === 'al-dia' || estado === 'desactualizada';
}
