/**
 * Descarga incremental por lotes: reanudable, con memoria acotada.
 *
 * ── Lo que hacía el diseño anterior ───────────────────────────────────────
 *
 * Acumulaba TODAS las páginas en un arreglo y guardaba una sola vez al final.
 * De ahí salían tres problemas:
 *
 *  1. La cartera entera en memoria del teléfono a la vez. Por eso existía un
 *     tope —5.000 créditos, 2.000 clientes— que no era una decisión de
 *     negocio sino un parche contra el consumo.
 *  2. Una interrupción a mitad perdía todo el trabajo: nada se había
 *     guardado.
 *  3. Al alcanzar el tope se guardaba y se avanzaba el cursor igual, así que
 *     lo que no cupo no se volvía a pedir nunca. Eso ya se corrigió dejando
 *     la copia marcada como parcial, pero el usuario se quedaba ahí para
 *     siempre: la siguiente sincronización volvía a toparse con el mismo
 *     límite.
 *
 * ── Cómo funciona ahora ───────────────────────────────────────────────────
 *
 * Cada lote se GUARDA en cuanto llega, con su cursor, en la misma
 * transacción. El bucle sigue desde ese cursor. Así:
 *
 *  - en memoria hay un lote, no la cartera;
 *  - una interrupción deja datos y cursor coherentes, y la siguiente
 *    sincronización continúa donde se quedó en vez de empezar de cero;
 *  - no hace falta tope: el bucle termina cuando una página llega corta.
 *
 * ── El problema de las marcas iguales, y cómo se resuelve ─────────────────
 *
 * El servidor ordena por `actualizadoEn` ascendente y la consulta pide lo
 * ESTRICTAMENTE posterior al cursor. Si una página llena acaba en medio de un
 * grupo de filas que comparten la misma marca, poner el cursor en esa marca
 * descartaría las del grupo que no cupieron.
 *
 * Así que el cursor de una página llena es la marca ANTERIOR al último grupo:
 * ese grupo se vuelve a pedir entero en la siguiente página. Repetirlo no
 * cuesta nada porque guardar es idempotente —se escribe por id— y lo que ya
 * estaba se sobreescribe con lo mismo.
 *
 * ── Y si un solo grupo no cabe en una página ──────────────────────────────
 *
 * Entonces no hay marca anterior y el cursor no puede avanzar. Eso pasaría,
 * por ejemplo, tras una importación masiva que deja miles de filas con el
 * mismo `actualizadoEn` al milisegundo.
 *
 * Sin tratarlo, el bucle pediría la misma página para siempre. Lo que se hace
 * es DOBLAR el tamaño de página y reintentar, hasta un máximo. Si ni así
 * cabe, se avanza por encima del grupo y la copia queda marcada como parcial
 * con ese motivo: es la única salida que no se cuelga, y queda dicho en vez
 * de silenciado.
 */

/** Lo mínimo que el motor necesita leer de una fila. */
export type FilaSincronizable = {
  actualizadoEn?: string | null;
  eliminadoEn?: string | null;
};

/** Qué hacer tras recibir una página. */
export type PasoDeLote = {
  /** El cursor con el que pedir la siguiente página, o guardar al terminar. */
  cursor: string | null;
  /** Si hay que pedir otra página. */
  continuar: boolean;
  /**
   * La página venía llena y todas sus filas comparten una sola marca, así que
   * el cursor no puede avanzar sin descartar filas.
   */
  grupoNoCabe: boolean;
};

/** Las marcas de tiempo de una tanda, en milisegundos y sin las ilegibles. */
function marcasDe(filas: FilaSincronizable[]): number[] {
  const marcas: number[] = [];
  for (const f of filas) {
    const t = Date.parse(f.actualizadoEn || f.eliminadoEn || '');
    if (!Number.isNaN(t)) marcas.push(t);
  }
  return marcas;
}

/**
 * El cursor y la decisión de seguir, a partir de una página recibida.
 *
 * `cursorActual` se devuelve tal cual cuando no se puede avanzar: nunca se
 * inventa una marca, porque un cursor por delante de los datos es
 * exactamente la pérdida silenciosa que esto evita.
 */
export function siguientePaso(
  filas: FilaSincronizable[],
  limite: number,
  cursorActual: string | null,
): PasoDeLote {
  const marcas = marcasDe(filas);

  // Página corta: la ventana se agotó, todo lo que había llegó.
  if (filas.length < limite) {
    if (marcas.length === 0) {
      return { cursor: cursorActual, continuar: false, grupoNoCabe: false };
    }
    return {
      cursor: new Date(Math.max(...marcas)).toISOString(),
      continuar: false,
      grupoNoCabe: false,
    };
  }

  // Página llena sin ninguna marca legible: no se puede avanzar.
  if (marcas.length === 0) {
    return { cursor: cursorActual, continuar: false, grupoNoCabe: true };
  }

  const maxima = Math.max(...marcas);
  const anteriores = marcas.filter((t) => t < maxima);

  if (anteriores.length === 0) {
    // Todo el lote comparte una marca: el grupo no cabe en esta página.
    return { cursor: cursorActual, continuar: false, grupoNoCabe: true };
  }

  return {
    cursor: new Date(Math.max(...anteriores)).toISOString(),
    continuar: true,
    grupoNoCabe: false,
  };
}

/**
 * El paso cuando el servidor pagina con `page`/`skip` en vez de con el cursor.
 *
 * Aparte de `siguientePaso` porque la regla es distinta, no una variante: aquí
 * el cursor no decide qué llega, solo se guarda para el delta siguiente. Por
 * eso puede ser la marca más alta y por eso nunca hay «grupo que no cabe».
 */
export function pasoPorPaginas(
  filas: FilaSincronizable[],
  limite: number,
  cursorActual: string | null,
): PasoDeLote {
  const marcas = marcasDe(filas);
  return {
    cursor:
      marcas.length > 0
        ? new Date(Math.max(...marcas)).toISOString()
        : cursorActual,
    continuar: filas.length >= limite,
    grupoNoCabe: false,
  };
}

/** Lo que el motor informa al terminar. */
export type ResultadoDeLaDescarga = {
  /** Filas recibidas en total (puede repetir el grupo de borde). */
  recibidas: number;
  /** Lotes pedidos. */
  lotes: number;
  /** El cursor final, listo para guardar. */
  cursor: string | null;
  /** La copia quedó incompleta. */
  parcial: boolean;
  /** Por qué, cuando lo está. */
  motivo?: 'grupo-no-cabe' | 'tope-de-lotes';
};

export type OpcionesDeDescarga<T extends FilaSincronizable> = {
  /** Pide una página desde un cursor. `null` = desde el principio. */
  pedirPagina: (cursor: string | null, limite: number) => Promise<T[]>;
  /**
   * Guarda el lote Y su cursor, en una sola transacción.
   *
   * Es el punto que hace la descarga reanudable: si esto no guardara el
   * cursor junto a los datos, una interrupción dejaría datos sin cursor —se
   * repetirían— o cursor sin datos —se perderían—.
   */
  guardarLote: (filas: T[], cursor: string | null, parcial: boolean) => Promise<void>;
  /** Desde dónde empezar. */
  cursorInicial: string | null;
  /** Tamaño de página inicial. */
  limite: number;
  /** Hasta cuánto doblar la página cuando un grupo no cabe. */
  limiteMaximo?: number;
  /**
   * Tope de lotes, como salvaguarda contra un bucle inesperado.
   *
   * No es el tope de registros que había antes: con 200 por lote, 500 lotes
   * son 100.000 filas. Está para que un servidor que devolviera siempre
   * páginas llenas no deje el teléfono pidiendo para siempre.
   */
  lotesMaximos?: number;
  /** Para pintar el progreso. */
  alAvanzar?: (progreso: {
    lotes: number;
    recibidas: number;
    cursor: string | null;
  }) => void;
  /**
   * Cómo avanza el servidor de una página a la siguiente.
   *
   * `cursor` (por omisión): el servidor filtra por `> cursor`, así que una
   * página entera con la misma marca de tiempo NO puede avanzar sin
   * descartar filas. De ahí el doblado del límite y el `grupo-no-cabe`.
   *
   * `paginas`: el servidor avanza con `page`/`skip` y devuelve filas nuevas
   * pase lo que pase con las marcas. Es el caso de la descarga COMPLETA de
   * clientes, que el backend ordena por `creadoEn desc` y no acepta cursor.
   * Ahí el grupo de marcas iguales no pierde nada, así que tratarlo como
   * «no cabe» marcaría la copia como parcial sin que falte nada: por eso el
   * modo existe en vez de aplicarse la misma regla a los dos.
   *
   * El cursor se sigue calculando y guardando en los dos modos, porque es lo
   * que necesita la sincronización SIGUIENTE para pedir solo el delta.
   */
  modo?: 'cursor' | 'paginas';
};

export async function descargarPorLotes<T extends FilaSincronizable>(
  opciones: OpcionesDeDescarga<T>,
): Promise<ResultadoDeLaDescarga> {
  const limiteMaximo = opciones.limiteMaximo ?? opciones.limite * 8;
  const lotesMaximos = opciones.lotesMaximos ?? 500;
  const porPaginas = opciones.modo === 'paginas';

  let cursor = opciones.cursorInicial;
  let limite = opciones.limite;
  let recibidas = 0;
  let lotes = 0;

  for (;;) {
    if (lotes >= lotesMaximos) {
      return {
        recibidas,
        lotes,
        cursor,
        parcial: true,
        motivo: 'tope-de-lotes',
      };
    }

    const filas = await opciones.pedirPagina(cursor, limite);
    lotes += 1;
    recibidas += filas.length;

    /*
     * Por páginas la regla es otra, y más simple: el servidor avanza con
     * `skip`, no con la marca, así que ningún grupo de marcas iguales pierde
     * filas. Se sigue mientras la página venga llena, y el cursor es la marca
     * MÁS ALTA vista —no la anterior al último grupo—, porque aquí no hay que
     * dejar fuera ningún borde: nadie va a volver a pedir por `> cursor`
     * dentro de esta misma descarga.
     */
    const paso = porPaginas
      ? pasoPorPaginas(filas, limite, cursor)
      : siguientePaso(filas, limite, cursor);

    /*
     * Un grupo que no cabe: se dobla la página y se reintenta ANTES de
     * guardar, porque guardar con el cursor sin avanzar dejaría la copia
     * estancada en este punto.
     */
    if (paso.grupoNoCabe && limite < limiteMaximo) {
      limite = Math.min(limite * 2, limiteMaximo);
      continue;
    }

    if (paso.grupoNoCabe) {
      /*
       * Ni doblando cabe. Se guarda lo recibido y se avanza POR ENCIMA del
       * grupo: es la única salida que no se cuelga. La copia queda marcada
       * como parcial con el motivo, para que la pantalla lo diga en vez de
       * presentarla como completa.
       */
      const marcas = marcasDe(filas);
      const cursorForzado =
        marcas.length > 0
          ? new Date(Math.max(...marcas)).toISOString()
          : cursor;
      await opciones.guardarLote(filas, cursorForzado, true);
      opciones.alAvanzar?.({ lotes, recibidas, cursor: cursorForzado });
      return {
        recibidas,
        lotes,
        cursor: cursorForzado,
        parcial: true,
        motivo: 'grupo-no-cabe',
      };
    }

    await opciones.guardarLote(filas, paso.cursor, false);
    cursor = paso.cursor;
    opciones.alAvanzar?.({ lotes, recibidas, cursor });

    if (!paso.continuar) {
      return { recibidas, lotes, cursor, parcial: false };
    }
  }
}
