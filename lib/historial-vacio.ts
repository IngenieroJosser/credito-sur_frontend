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

/** Cómo se llama en pantalla lo que cada historial esperaba encontrar. */
const LO_QUE_SE_ESPERABA: Record<string, string> = {
  INGRESOS: 'ingreso contable',
  EGRESOS: 'egreso operativo',
  CUOTAS_INICIALES: 'cuota inicial',
  UTILIDAD: 'movimiento de utilidad',
  CIERRES: 'cierre',
  CIERRES_RUTA: 'cierre de ruta',
};

/** La regla que descarta, dicha en palabras, para el que lee la pantalla. */
const LA_REGLA: Record<string, string> = {
  INGRESOS:
    'se cuentan las cuentas 3.x, sin cuotas iniciales ni margen de artículos',
  EGRESOS: 'se cuentan las cuentas 4.x, sin desembolsos ni traslados internos',
  CUOTAS_INICIALES: 'se cuentan solo los asientos de cuota inicial',
  UTILIDAD: 'se cuentan los egresos operativos y las recolecciones recibidas',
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

  const tipo = String(detalleTipo || '');
  const esperado = LO_QUE_SE_ESPERABA[tipo];

  /*
   * Nada llegó del servidor: el rango está vacío de verdad y no hay nada que
   * explicar.
   */
  if (recibidos <= 0) {
    return esperado
      ? `No hay ${esperado === 'ingreso contable' ? 'ingresos contables' : `${esperado}s`} en el rango.`
      : 'No hay movimientos en el rango.';
  }

  /*
   * Llegaron movimientos y ninguno se muestra. Esto es lo que antes se veía
   * igual que «no hay nada»: el número y la regla son el dato que faltaba.
   */
  const regla = LA_REGLA[tipo];
  const cuantos =
    recibidos === 1
      ? 'Llegó 1 movimiento del rango'
      : `Llegaron ${recibidos} movimientos del rango`;
  const ninguno = esperado
    ? `ninguno quedó clasificado como ${esperado}`
    : 'ninguno pasó el filtro de esta vista';

  return regla
    ? `${cuantos} y ${ninguno} (${regla}).`
    : `${cuantos} y ${ninguno}.`;
}
