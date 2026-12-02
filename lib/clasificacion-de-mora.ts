/**
 * La banda de mora de un cliente. La decide el servidor; esto es el respaldo.
 *
 * ── Quién clasifica ──────────────────────────────────────────────────────
 *
 * El backend. `GET /clients` devuelve `nivelMora` (banda fina) y `bandaMora`
 * (agrupación gruesa) ya calculados, desde
 * `src/common/clasificacion-de-mora.ts`. El frontend solo las lee.
 *
 * Esto existe por un caso concreto: la **copia sin conexión**. Lo que está
 * guardado en IndexedDB se bajó antes de que el backend empezara a mandar
 * esos campos, y el cobrador sin señal tiene que ver la banda igual. Así que
 * aquí está la misma escala, usada SOLO cuando el campo no viene.
 *
 * ── Por qué no se puede compartir el archivo ─────────────────────────────
 *
 * Son dos repositorios. La tabla está duplicada a la fuerza, y por eso está
 * escrita con los umbrales en una constante y con una prueba que la fija: si
 * alguien mueve un corte en un lado, la prueba del otro no se enterará, pero
 * al menos no hay una tercera copia escondida dentro de un componente, que es
 * lo que había.
 *
 *     días    banda fina     agrupación
 *     ────────────────────────────────────
 *     ≤ 0     mínimo         sin mora
 *     1 – 2   leve           riesgo medio
 *     3 – 4   precaución     riesgo medio
 *     5 – 7   moderado       alto riesgo
 *     ≥ 8     crítico        alto riesgo
 *
 * «Alto riesgo desde 5» y «crítico desde 8» no se contradicen: la primera es
 * `moderado` + `crítico`. Es la misma escala con dos granularidades.
 *
 * ── Lo que esta escala NO es ─────────────────────────────────────────────
 *
 * No es el riesgo crediticio del cliente (VERDE/AMARILLO/ROJO/LISTA_NEGRA,
 * que sale del puntaje), ni la prioridad de cobranza (que combina días CON
 * número de cuotas, en `rutas/riesgo-obligacion.ts`), ni la antigüedad de una
 * cuenta vencida (que cuenta desde la `fechaFin` del crédito, en
 * `severidad-cuenta-vencida.ts`). Son cuatro cosas distintas que se han
 * llamado «riesgo» en algún sitio.
 */

/** Los umbrales, en días. Espejo de `UMBRALES_DE_MORA` del backend. */
export const UMBRALES_DE_MORA = {
  leve: 1,
  precaucion: 3,
  moderado: 5,
  critico: 8,
} as const

/** Las cinco bandas finas. */
export type NivelDeMora =
  | 'minimo'
  | 'leve'
  | 'precaucion'
  | 'moderado'
  | 'critico'

/** La agrupación de tres de las tarjetas. */
export type BandaDeMora = 'sinMora' | 'riesgoMedio' | 'altoRiesgo'

/**
 * La banda fina de unos días de mora.
 *
 * `null` entra y sale como `null`: «no se sabe» no es «está al día». Un
 * `'minimo'` se pinta en verde y taparía a un cliente del que no se sabe nada.
 */
export function nivelDeMora(
  dias: number | null | undefined,
): NivelDeMora | null {
  if (dias === null || dias === undefined) return null
  const d = Number(dias)
  if (Number.isNaN(d)) return null

  if (d >= UMBRALES_DE_MORA.critico) return 'critico'
  if (d >= UMBRALES_DE_MORA.moderado) return 'moderado'
  if (d >= UMBRALES_DE_MORA.precaucion) return 'precaucion'
  if (d >= UMBRALES_DE_MORA.leve) return 'leve'
  return 'minimo'
}

/** De qué grupo de las tarjetas es una banda fina. */
export function bandaDeNivel(nivel: NivelDeMora): BandaDeMora {
  if (nivel === 'critico' || nivel === 'moderado') return 'altoRiesgo'
  if (nivel === 'precaucion' || nivel === 'leve') return 'riesgoMedio'
  return 'sinMora'
}

/**
 * La agrupación gruesa de unos días de mora.
 *
 * La usan las tarjetas de indicadores cuando el backend no las manda -modo
 * sin conexión o respuesta legada-. Ahí había los umbrales escritos a mano
 * por cuarta vez.
 */
export function bandaDeMora(
  dias: number | null | undefined,
): BandaDeMora | null {
  const nivel = nivelDeMora(dias)
  return nivel ? bandaDeNivel(nivel) : null
}

/**
 * La banda de un cliente: la que mandó el servidor, o la calculada aquí.
 *
 * El orden importa. Si se calculara siempre en local, volveríamos a tener dos
 * clasificaciones que pueden divergir; si solo se leyera la del servidor, la
 * copia sin conexión saldría en blanco.
 */
export function nivelDeMoraDeCliente(cliente: {
  nivelMora?: string | null
  diasMora?: number | null
}): NivelDeMora | null {
  const delServidor = cliente?.nivelMora
  if (delServidor && esNivelDeMora(delServidor)) return delServidor
  return nivelDeMora(cliente?.diasMora)
}

/** Si un texto es una de las cinco bandas finas. */
export function esNivelDeMora(valor: unknown): valor is NivelDeMora {
  return (
    typeof valor === 'string' &&
    ['minimo', 'leve', 'precaucion', 'moderado', 'critico'].includes(valor)
  )
}

/**
 * La clave que entiende el backend para una etiqueta de filtro de pantalla.
 *
 * Las pantallas usan `AL_DIA`, `LEVE`, `PRECAUCION`, `MODERADO`, `CRITICO`
 * —en mayúsculas, por historia— y el backend espera las claves de la escala.
 * Esta traducción vive aquí para que no la invente cada pantalla.
 *
 * `LISTA_NEGRA` y `PENDIENTE` NO se traducen: no son bandas de mora. La
 * primera es una decisión del negocio sobre el cliente y la segunda un estado
 * de aprobación; viajan por `nivelRiesgo` y por su propio criterio.
 */
export function claveDeBandaParaBackend(
  filtroDePantalla: string | null | undefined,
): string | null {
  switch (String(filtroDePantalla || '').toUpperCase()) {
    case 'AL_DIA':
      return 'minimo'
    case 'LEVE':
      return 'leve'
    case 'PRECAUCION':
      return 'precaucion'
    case 'MODERADO':
      return 'moderado'
    case 'CRITICO':
      return 'critico'
    default:
      return null
  }
}
