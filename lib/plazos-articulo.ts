/**
 * Los plazos en meses que la empresa financia en un crédito de artículo.
 *
 * De 1 a 6 meses y 8 meses. Sale de las plantillas de precios que la
 * empresa usa y de los planes reales de producción.
 *
 * Antes esta lista estaba escrita cuatro veces, y ninguna de las cuatro decía
 * esto. Tres pantallas ofrecían `[1, 2, 3, 4, 5, 6, 9, 12, 18, 24]` y el
 * servicio de artículos inventaba `[1, 2, 3, 4, 6, 12]` cuando un artículo no
 * tenía precios cargados.
 *
 * Los precios de cada plazo no se calculan aquí: vienen del artículo, que los
 * trae cargados desde la plantilla. La cuenta con la que la empresa los fija vive
 * en el backend, en la plantilla de inventario: el precio de contado es
 * `costo / divisor` (0,65 deja 35% de ganancia) y cada plazo le suma su recargo
 * —30% a tres meses, 47% a cinco, 60% a ocho—.
 */
// `readonly number[]` y no `as const`: con la tupla de literales, el estado de
// los formularios quedaba tipado como `meses: 1` y no se le podia asignar el
// plazo que eligiera la persona.
export const PLAZOS_ARTICULO_MESES: readonly number[] = [1, 2, 3, 4, 5, 6, 8];

/** Una opción de crédito tal como la maneja el formulario de artículos. */
export interface OpcionDeCredito {
  meses: number
  precio: number
}

/**
 * Los plazos que ofrece el desplegable de una opción ya agregada.
 *
 * Son los de la empresa más, si hace falta, el que ya tenga esa opción. La
 * plantilla de Excel deja escribir cualquier número de meses, así que puede
 * haber artículos guardados con un plazo que no está en la lista. Sin esta
 * suma, un `<select>` cuyo valor no figura entre sus opciones se pinta en la
 * primera: abrir ese artículo para cambiarle el nombre le habría cambiado el
 * plazo de seis meses a tres sin avisar.
 */
export function opcionesDeMesesParaPlazo(meses: number): number[] {
  return PLAZOS_ARTICULO_MESES.includes(meses)
    ? [...PLAZOS_ARTICULO_MESES]
    : [...PLAZOS_ARTICULO_MESES, meses].sort((a, b) => a - b)
}

/** Plazos que aparecen más de una vez en la lista. */
export function plazosRepetidos(opciones: readonly OpcionDeCredito[]): Set<number> {
  return new Set(
    opciones.map((o) => o.meses).filter((m, i, todos) => todos.indexOf(m) !== i),
  )
}

/**
 * Lo que impide guardar las opciones de crédito, dicho en castellano.
 *
 * Las dos cosas pasaban sin aviso mientras las filas fueron texto de solo
 * lectura, porque lo único que se validaba era el formulario de arriba:
 *
 * - Un precio en cero entraba tal cual. El DTO del backend lo admite
 *   (`@Min(0)`), así que quedaba guardado un plazo que financia gratis.
 * - Dos opciones con el mismo plazo las rechaza la base por su índice único
 *   `@@unique([productoId, meses])`, y el mensaje que llegaba era el de Prisma:
 *   no nombraba el plazo, así que no se sabía qué corregir.
 */
export function problemasDeOpcionesDeCredito(
  opciones: readonly OpcionDeCredito[],
): string[] {
  const problemas: string[] = []

  if (opciones.some((o) => o.precio <= 0)) {
    problemas.push(
      'Hay opciones de crédito sin precio: escríbelo o quita la opción.',
    )
  }

  const repetidos = plazosRepetidos(opciones)
  if (repetidos.size > 0) {
    const lista = [...repetidos].sort((a, b) => a - b).join(' y ')
    problemas.push(
      `El plazo de ${lista} meses está repetido: debe haber una sola opción por plazo.`,
    )
  }

  return problemas
}
