/**
 * Como se PRESENTA la eficiencia de recaudo. Un solo sitio para las tres
 * pantallas de reporte operativo (admin, supervisor y coordinador).
 *
 * Aqui no se calcula nada: la cifra la manda el backend, sin redondear y sin
 * techo, desde `src/reports/meta-recaudo.ts`. Este modulo decide como se
 * escribe, de que color va y cuanto mide la barra.
 *
 * `null` significa «no aplicable»: la meta del periodo era cero, asi que no hay
 * nada que dividir. No se escribe «0 %», que se lee como «no recaudo nada» y es
 * lo contrario de «no habia nada que cobrar».
 *
 * Los cortes son 80 y 60, los que ya usaban las tres pantallas de reporte. NO
 * son los de `RutaStatsCards`, que son 90 y 70: son otra cifra, la de la
 * jornada de una ruta, y unificarlas cambiaria lo que ve el cobrador. Se dejan
 * separadas a proposito.
 */

/**
 * La eficiencia de la JORNADA de una ruta: recaudo sobre meta, en porcentaje.
 *
 * Existe porque esa misma division estaba escrita SIETE veces —la tarjeta de
 * la ruta, la vista del cobrador (dos), el detalle de admin, el de coordinador
 * (dos) y el panel de admin— y no decian lo mismo. Medido el 09-12-2026:
 *
 *  - CUATRO recortaban el numero a 100 (`Math.min(100, ...)` o
 *    `> 100 ? 100 : ...`). Con recaudo 150.000 contra meta 100.000 la tarjeta
 *    mostraba «100,00 %» y el rotulo OPTIMO; la cifra real es 150 %.
 *  - CINCO inventaban `100` cuando la meta era CERO y habia algun recaudo. El
 *    modal de cierre de ruta imprime esa cifra sin comprobar la meta, asi que
 *    decia «Efectividad 100 %» en verde donde no habia nada que cobrar.
 *  - Una redondeaba a entero y otra a un decimal, sobre la misma jornada.
 *
 * Aqui no se recorta y no se inventa:
 *
 *  - `null` significa «no aplicable»: la meta era cero. Lo escribe
 *    `textoDeEficiencia` como «Sin meta», que es lo cierto; «0 %» se lee como
 *    «no recaudo nada» y «100 %» como «lo recaudo todo», y las dos mienten.
 *  - sin techo: si se recaudo el 150 % de la meta, la cifra es 150. El techo
 *    es cosa de la BARRA, y para eso esta `anchoDeBarraDeEficiencia`.
 *
 * Es la misma semantica que el backend ya aplica en
 * `src/reports/meta-recaudo.ts` (`computeEficienciaRecaudo`), que es la fuente
 * canonica del periodo. Esta funcion no la sustituye: cuando el servidor manda
 * la cifra, manda la del servidor.
 */
export function eficienciaDeLaJornada(params: {
  recaudo?: unknown
  meta?: unknown
}): number | null {
  const meta = Number(params?.meta || 0)
  if (!(meta > 0)) return null

  const recaudo = Number(params?.recaudo || 0)
  return (recaudo / meta) * 100
}

/**
 * Un decimal, conservando el «no aplicable».
 *
 * El redondeo NO es lo mismo que el techo. Varias pantallas imprimen el campo
 * de eficiencia tal cual, y sin redondear salian quince decimales
 * (`36.508050936575316`); se vio al correr las pruebas de
 * `resolveRutaHoyKpiStats`. Asi que la regla no redondea —no le toca— y quien
 * guarda la cifra en un campo que se imprime usa esto.
 */
export function redondearUnDecimal(valor: number | null): number | null {
  if (valor === null || !Number.isFinite(valor)) return null
  return Number(valor.toFixed(1))
}

export const CORTE_EFICIENCIA_BUENA = 80
export const CORTE_EFICIENCIA_REGULAR = 60

/** Lo que se escribe cuando la eficiencia no es aplicable. */
export const EFICIENCIA_SIN_META = 'Sin meta'

export type NivelDeEficiencia = 'buena' | 'regular' | 'baja' | 'sin-meta'

function esAplicable(valor: number | null | undefined): valor is number {
  return typeof valor === 'number' && Number.isFinite(valor)
}

/**
 * El porcentaje tal como se lee en pantalla, ya con el signo.
 *
 * Un decimal: el backend manda 13,698630136986301 y sin recortar se imprimen
 * los quince decimales, que es lo que pasaba. Entero cuando no hay parte
 * decimal, para no escribir «100,0 %» donde se espera «100 %».
 */
export function textoDeEficiencia(valor: number | null | undefined): string {
  if (!esAplicable(valor)) return EFICIENCIA_SIN_META
  const redondeado = Math.round(valor * 10) / 10
  const escrito = Number.isInteger(redondeado)
    ? String(redondeado)
    : redondeado.toFixed(1).replace('.', ',')
  return `${escrito}%`
}

export function nivelDeEficiencia(valor: number | null | undefined): NivelDeEficiencia {
  if (!esAplicable(valor)) return 'sin-meta'
  if (valor >= CORTE_EFICIENCIA_BUENA) return 'buena'
  if (valor >= CORTE_EFICIENCIA_REGULAR) return 'regular'
  return 'baja'
}

/**
 * El ancho de la barra de progreso, en porcentaje de su carril.
 *
 * Aqui SI se recorta a 100, y solo aqui: una barra no puede salirse de su
 * carril. El numero de al lado sigue diciendo 150 % si se recaudo el 150 %.
 */
export function anchoDeBarraDeEficiencia(valor: number | null | undefined): number {
  if (!esAplicable(valor)) return 0
  return Math.max(0, Math.min(100, valor))
}
