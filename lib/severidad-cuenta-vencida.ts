import { diasEntreEnBogota, getBogotaNowKey } from '@/lib/rutas-core';

/**
 * Cuán grave es una cuenta vencida. Una sola escala para todos los roles.
 *
 * ── Lo que había, medido ──────────────────────────────────────────────────
 *
 * La pantalla de cuentas vencidas está bifurcada por rol, y las dos copias
 * tenían una función llamada igual —`severidadVencida`— con umbrales
 * distintos:
 *
 *     días      admin / contador      supervisor
 *     ───────────────────────────────────────────
 *     1 – 3     Leve                  Reciente
 *     4 – 7     Moderado              Reciente
 *     8 – 14    Grave                 Reciente
 *     15 – 29   Crítico               Reciente
 *     30 – 59   Crítico               Moderado
 *     60 – 89   Crítico               Grave
 *     90 +      Crítico               Crítico
 *
 * O sea que una cuenta con veinte días vencida era «Crítico» para el
 * administrador y «Reciente» para el supervisor. Y el supervisor no es un rol
 * de consulta: sale a cobrar en las rutas que lleva. El que tenía que ir a
 * buscar ese dinero era justamente el que veía la palabra más tranquila.
 *
 * Peor aún: las dos pantallas usan la etiqueta COMO VALOR DEL FILTRO
 * (`severidadVencida(...).label === filtroSeveridad`), así que los chips de
 * filtrado ofrecían listas distintas según quién entrara. «Leve» no existía
 * para el supervisor y «Reciente» no existía para el administrador.
 *
 * ── Por qué esta escala y no la otra ──────────────────────────────────────
 *
 * Se queda la de 1 / 4 / 8 / 15, que es la que ya usa el resto del sistema:
 * `riesgo-obligacion.ts` y `CuentasMoraFeature` pasan a ROJO a los 8 días, y
 * el listado de clientes marca `critico` a los 8. La de 30 / 60 / 90 es la
 * antigüedad contable clásica, pero en este negocio —cuotas diarias y
 * semanales— treinta días sin pagar no es «Moderado»: es una cuenta perdida.
 *
 * Esto CAMBIA lo que ve el supervisor. Lo que antes le salía como «Reciente»
 * durante casi un mes ahora pasa por Leve, Moderado, Grave y Crítico en
 * quince días. Es el cambio que se buscaba, no un efecto secundario.
 *
 * ── Los colores ───────────────────────────────────────────────────────────
 *
 * Salen de la misma paleta que el resto de los distintivos de riesgo, para
 * que un amarillo signifique lo mismo en todas las pantallas.
 */

export type SeveridadVencida = {
  /** La palabra que se muestra, y que además es el valor del filtro. */
  label: string;
  /** Clases del distintivo. */
  badge: string;
  /** Clase del color de la barra de progreso. */
  barColor: string;
};

/** Las bandas, de la más grave a la más leve. El orden importa. */
const BANDAS: Array<{ desde: number } & SeveridadVencida> = [
  {
    desde: 15,
    label: 'Crítico',
    badge: 'bg-rose-100 text-rose-800 border-rose-200',
    barColor: 'bg-rose-600',
  },
  {
    desde: 8,
    label: 'Grave',
    badge: 'bg-orange-100 text-orange-800 border-orange-200',
    barColor: 'bg-orange-500',
  },
  {
    desde: 4,
    label: 'Moderado',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
    barColor: 'bg-amber-500',
  },
  {
    desde: 1,
    label: 'Leve',
    badge: 'bg-yellow-100 text-yellow-800 border-yellow-200',
    barColor: 'bg-yellow-500',
  },
];

/** La banda de quien no debe nada. Va aparte: no es «menos grave», es nada. */
const AL_DIA: SeveridadVencida = {
  label: 'Al día',
  badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  barColor: 'bg-emerald-500',
};

/**
 * Las etiquetas que puede ofrecer un filtro, de la más leve a la más grave.
 *
 * Existe para que los chips de filtrado salgan de la misma lista que las
 * etiquetas. Antes cada pantalla escribía las suyas y no coincidían.
 */
export const ETIQUETAS_DE_SEVERIDAD = ['Leve', 'Moderado', 'Grave', 'Crítico'];

export function severidadVencida(dias: number): SeveridadVencida {
  const d = Number(dias);

  /*
   * `NaN` cae en «Al día», y no es una buena respuesta: es la menos mala.
   *
   * Lo honesto sería una banda de «no se sabe», pero eso obliga a cambiar el
   * tipo y los cuatro sitios que lo leen para cubrir un caso que la pantalla
   * no puede provocar: `diasVencidos` viene de `diasVencidosDesde`, que ya
   * devuelve 0 ante una fecha ilegible. Si algún día llega un `NaN` aquí, lo
   * que hay que arreglar es quien lo manda.
   *
   * `Infinity` sí sigue de largo y sale «Crítico». Es absurdo como dato, pero
   * un número enorme de días no es «Al día» bajo ninguna lectura, y con el
   * guarda de `isFinite` lo era.
   */
  if (Number.isNaN(d) || d < 1) return AL_DIA;
  for (const banda of BANDAS) {
    if (d >= banda.desde) {
      const { desde: _desde, ...resto } = banda;
      return resto;
    }
  }
  return AL_DIA;
}

/**
 * Cuántos días lleva vencida una fecha, contados en hora de Bogotá.
 *
 * ── Esta es la versión que ya estaba bien ─────────────────────────────────
 *
 * Las dos copias tampoco contaban igual. La del administrador ya usaba
 * `diasEntreEnBogota`, con este comentario que se conserva porque explica una
 * decisión medida:
 *
 *   «Antes el "hoy" salía de `new Date()` con `setHours(0,0,0,0)`: el día del
 *   DISPOSITIVO. Con el huso mal puesto o en el cambio de día, esta cifra sale
 *   corrida, y de ella salen la severidad de la cuenta y la decisión de
 *   castigarla.
 *
 *   Devuelve `number` y no `number | null` a propósito, medido: el único sitio
 *   que la llama ya garantiza una fecha —`p.fechaFin || <hoy>`—, así que el
 *   caso de "no se sabe" no ocurre. Hacerla nullable obligaría a cambiar el
 *   tipo `CuentaVencida.diasVencidos` y todo lo que lo lee, para cubrir un
 *   caso que nadie puede provocar.
 *
 *   El cero del guarda vale "venció hoy", que sería una mentira: si algún día
 *   otro sitio llama a esto con una fecha vacía, lo que hay que arreglar es
 *   esa llamada.»
 *
 * La del supervisor seguía con el `new Date()` y el reloj del dispositivo,
 * pero —comprobado antes de decirlo— estaba DECLARADA Y NUNCA LLAMADA: esa
 * pantalla lee `c.diasVencidos` tal como viene del servicio. Así que ahí no
 * era un defecto vivo, era una trampa esperando a quien la usara.
 *
 * Lo que sí estaba vivo en el supervisor es la escala de severidad de arriba,
 * que se llama en tres sitios de esa pantalla.
 */
export function diasVencidosDesde(fecha: string): number {
  const dias = diasEntreEnBogota(fecha, getBogotaNowKey());
  return Math.max(0, dias ?? 0);
}

/**
 * Las clases del distintivo de una etiqueta de severidad.
 *
 * Existe para los chips del filtro, que necesitan el color sin tener los días
 * a mano. Cada pantalla tenía su propio `badgeConfig` con los mismos colores
 * escritos otra vez —y en la del supervisor «Reciente» era amarillo mientras
 * en la del administrador era verde, para la misma palabra—.
 */
export function badgeDeSeveridad(label: string): string {
  const banda = BANDAS.find((b) => b.label === label);
  if (banda) return banda.badge;
  return label === AL_DIA.label ? AL_DIA.badge : '';
}
