import { TEXTOS_DE_HISTORIAL } from '@/lib/display-labels';

/**
 * Qué decir cuando el historial de movimientos sale vacío.
 *
 * ── Por qué hace falta distinguir ─────────────────────────────────────────
 *
 * El modal de «Historial de Ingresos» salía en blanco mientras el de Egresos
 * mostraba sus filas, y el aviso era el mismo en los dos casos posibles: «No
 * hay ingresos contables en el rango». Con ese texto no hay forma de saber si
 * de verdad no hubo ingresos ese día o si llegaron doscientos asientos y la
 * clasificación los descartó todos. Son dos cosas distintas: la primera es el
 * negocio, la segunda es un defecto.
 *
 * Así que cuando el servidor SÍ devolvió asientos y ninguno quedó clasificado,
 * el aviso lo dice con el número delante y nombra la regla que los descartó.
 * No arregla la clasificación —para eso hay que saber primero qué cuenta trae
 * cada asiento— pero convierte una pantalla muda en un dato.
 *
 * ── De dónde salen los nombres ────────────────────────────────────────────
 *
 * De `TEXTOS_DE_HISTORIAL`, el mismo sitio del que sale el título del modal.
 * Tener aquí una segunda lista era exactamente lo que vigila la centinela
 * `un-nombre-por-cosa`: con dos mapas apuntando al mismo enum, nada impide
 * que uno diga «Ingresos» y el otro «Entradas».
 *
 * ── Lo que esto NO hace ───────────────────────────────────────────────────
 *
 * No decide si la clasificación es correcta. Solo informa de la diferencia
 * entre lo que llegó y lo que se muestra.
 */

export type EstadoHistorialVacio = {
  /** Cuántos movimientos devolvió el servidor para el rango pedido. */
  recibidos: number;
  /** Qué historial se está mirando. */
  detalleTipo?: string | null;
  /** Si se está viendo el detalle de una caja concreta. */
  movimientosDeCaja?: boolean;
  /** Dentro de una caja: entradas o salidas. */
  detalleCajaFocus?: 'RECAUDO' | 'GASTOS' | null;
};

export function mensajeDeHistorialVacio({
  recibidos,
  detalleTipo,
  movimientosDeCaja,
  detalleCajaFocus,
}: EstadoHistorialVacio): string {
  // Dentro de una caja el filtro es el signo del movimiento, no la cuenta.
  if (movimientosDeCaja && detalleCajaFocus === 'RECAUDO') {
    return 'No hay entradas de caja en el rango.';
  }
  if (movimientosDeCaja && detalleCajaFocus === 'GASTOS') {
    return 'No hay salidas de caja en el rango.';
  }

  const textos = TEXTOS_DE_HISTORIAL[String(detalleTipo || '')];

  /*
   * Nada llegó del servidor: el rango está vacío de verdad y no hay nada que
   * explicar.
   */
  if (recibidos <= 0) {
    return textos
      ? `No hay ${textos.plural} en el rango.`
      : 'No hay movimientos en el rango.';
  }

  /*
   * Llegaron movimientos y ninguno se muestra. Esto es lo que antes se veía
   * igual que «no hay nada»: el número y la regla son el dato que faltaba.
   */
  const cuantos =
    recibidos === 1
      ? 'Llegó 1 movimiento del rango'
      : `Llegaron ${recibidos} movimientos del rango`;
  const ninguno = textos
    ? `ninguno quedó clasificado como ${textos.singular}`
    : 'ninguno pasó el filtro de esta vista';

  return textos?.regla
    ? `${cuantos} y ${ninguno} (${textos.regla}).`
    : `${cuantos} y ${ninguno}.`;
}
