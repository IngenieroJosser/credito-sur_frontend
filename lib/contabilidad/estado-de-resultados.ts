/**
 * El estado de resultados del panel contable, como filas.
 *
 * ── Qué estaba mal ───────────────────────────────────────────────────────
 *
 * El modal de utilidad enseñaba una sola línea de egresos rotulada
 *
 *     «Gastos y costos (4.x / 5.x)»
 *
 * y el número era `egresosHoy`, que es SOLO 4.x. Medido contra el API con el
 * juego de pruebas:
 *
 *     egresosHoy ..........  6.400.000   (los gastos 4.x)
 *     costosVentasHoy ..... 28.000.000   (los costos 5.x)
 *
 * O sea que el rótulo prometía 34.400.000 y mostraba 6.400.000. Los 28
 * millones de costos no faltaban de la cuenta —entran restando dentro de
 * «Margen artículos»— pero no se veían en ninguna línea, así que el estado de
 * resultados no cuadraba al leerlo:
 *
 *     intereses + mora + margen − gastos = utilidad operativa
 *
 * con el margen escondiendo un costo de 28 millones sin decirlo.
 *
 * ── Por qué los costos van en su sitio y no sumados a los gastos ─────────
 *
 * Porque no son lo mismo, y el plan de cuentas ya los separa:
 *
 *   4.x GASTOS  — lo que cuesta operar: ruta, administración, incobrables.
 *                 No tiene contrapartida de ingreso.
 *   5.x COSTOS  — lo que costó la mercancía que se vendió. Va contra la venta
 *                 que lo generó (3.4), y su diferencia es el margen.
 *
 * Sumarlos en una línea daría la misma utilidad y perdería lo único que hace
 * útil la distinción: saber si el negocio de artículos deja margen. Con los
 * dos juntos no se puede responder.
 *
 * Esta función existe aparte para poder probarla: estaba escrita dentro de un
 * JSX de 3.000 líneas, y de ahí que el rótulo pudiera mentir sin que nada lo
 * notara.
 */

/** Lo que hace falta del resumen financiero. */
export type ResumenParaResultados = {
  interesHoy?: number | null;
  moraHoy?: number | null;
  ingresosArticulosHoy?: number | null;
  costosVentasHoy?: number | null;
  margenArticulosHoy?: number | null;
  egresosHoy?: number | null;
  utilidadOperativa?: number | null;
};

/** Una fila del estado de resultados. */
export type FilaDeResultados = {
  clave: string;
  etiqueta: string;
  valor: number;
  /** `ingreso` suma, `egreso` resta, `total` es un subtotal. */
  signo: 'ingreso' | 'egreso' | 'total';
  /** Sangrada: forma parte del cálculo de la fila anterior. */
  detalle?: boolean;
};

const numero = (valor: number | null | undefined): number =>
  typeof valor === 'number' && Number.isFinite(valor) ? valor : 0;

/**
 * Las filas del estado de resultados, en orden de lectura.
 *
 * El margen de artículos se desglosa SOLO cuando hay movimiento de artículos.
 * Un negocio que ese día no vendió ninguno no necesita ver dos ceros y una
 * resta; y mostrar «Costo de artículos vendidos: $ 0» donde no hubo ventas
 * dice «no costó nada», que no es lo mismo que «no hubo».
 */
export function filasDelEstadoDeResultados(
  resumen: ResumenParaResultados,
): FilaDeResultados[] {
  const interes = numero(resumen.interesHoy);
  const mora = numero(resumen.moraHoy);
  const ventas = numero(resumen.ingresosArticulosHoy);
  const costos = numero(resumen.costosVentasHoy);
  const margen = numero(resumen.margenArticulosHoy);
  const gastos = numero(resumen.egresosHoy);

  const filas: FilaDeResultados[] = [
    {
      clave: 'interes',
      etiqueta: 'Intereses cobrados',
      valor: interes,
      signo: 'ingreso',
    },
    {
      clave: 'mora',
      etiqueta: 'Intereses por mora',
      valor: mora,
      signo: 'ingreso',
    },
  ];

  const hayArticulos = ventas !== 0 || costos !== 0 || margen !== 0;
  if (hayArticulos) {
    filas.push({
      clave: 'margen',
      etiqueta: 'Margen de artículos',
      valor: margen,
      signo: 'ingreso',
    });
    filas.push({
      clave: 'ventas',
      etiqueta: 'Venta de artículos (3.4)',
      valor: ventas,
      signo: 'ingreso',
      detalle: true,
    });
    filas.push({
      clave: 'costos',
      etiqueta: 'Costo de lo vendido (5.1)',
      valor: costos,
      signo: 'egreso',
      detalle: true,
    });
  }

  filas.push({
    clave: 'gastos',
    /*
     * «(4.x)» y nada más. El rótulo anterior decía «4.x / 5.x» sobre una
     * cifra que no llevaba los 5.x.
     */
    etiqueta: 'Gastos operativos (4.x)',
    valor: gastos,
    signo: 'egreso',
  });

  filas.push({
    clave: 'uaii',
    etiqueta: 'Utilidad operativa (UAII)',
    valor: numero(resumen.utilidadOperativa),
    signo: 'total',
  });

  return filas;
}

/**
 * ¿Cuadra lo que se enseña?
 *
 * Suma las filas que no son detalle ni subtotal y lo compara con la utilidad
 * operativa que manda el servidor. Se usa en la pantalla para avisar en vez de
 * presentar como cuadrado un estado que no lo está, y es la comprobación que
 * habría cazado el rótulo mentiroso.
 *
 * `toleranciaPesos` existe porque el servidor redondea a peso: una diferencia
 * de un peso no es un descuadre.
 */
export function elEstadoCuadra(
  resumen: ResumenParaResultados,
  toleranciaPesos = 1,
): boolean {
  const filas = filasDelEstadoDeResultados(resumen);
  const calculado = filas
    .filter((f) => !f.detalle && f.signo !== 'total')
    .reduce((suma, f) => (f.signo === 'ingreso' ? suma + f.valor : suma - f.valor), 0);
  const declarado = numero(resumen.utilidadOperativa);
  return Math.abs(calculado - declarado) <= toleranciaPesos;
}
