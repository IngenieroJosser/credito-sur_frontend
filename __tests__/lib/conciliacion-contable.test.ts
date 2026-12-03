import {
  componentesDeResultado,
  esAsientoMixto,
  type MovimientoClasificable,
} from '@/lib/contabilidad-clasificacion'
import {
  elEstadoCuadra,
  filasDelEstadoDeResultados,
} from '@/lib/contabilidad/estado-de-resultados'

/**
 * Conciliación: las tres vistas del mismo dinero tienen que coincidir.
 *
 * ── Qué se concilia con qué ──────────────────────────────────────────────
 *
 * El mismo día se presenta en tres sitios y cada uno lo calcula por su cuenta:
 *
 *   TARJETAS / REPORTES  `GET /accounting/resumen`, agregado en PostgreSQL por
 *                        prefijo de cuenta.
 *   LISTADO              `GET /accounting/movimientos`, asiento por asiento.
 *   ESTADO DE RESULTADOS las filas que pinta la pantalla.
 *
 * Si los tres no dan lo mismo, uno miente y no se sabe cuál. El caso que lo
 * destapó: el costo de artículos (5.1) estaba en el resumen pero desaparecía
 * del listado, porque cada movimiento llegaba con una sola clasificación
 * —la cuenta principal— y en una venta ésa es la de ingreso.
 *
 * Las cifras del juego de abajo imitan un día con las cuatro clases de asiento
 * que existen: cobro de interés, mora, venta de artículo con su costo, y gasto
 * operativo.
 */

/** Un día de movimientos, como los manda el backend. */
const MOVIMIENTOS: MovimientoClasificable[] = [
  {
    tipo: 'INGRESO',
    tipoReferencia: 'PAGO',
    accountCode: '3.1',
    monto: 2_000_000,
    impactoResultado: 2_000_000,
    resultado: { ingresos: 2_000_000, costoDeVentas: 0, gastosOperativos: 0 },
  },
  {
    tipo: 'INGRESO',
    tipoReferencia: 'PAGO',
    accountCode: '3.2',
    monto: 500_000,
    impactoResultado: 500_000,
    resultado: { ingresos: 500_000, costoDeVentas: 0, gastosOperativos: 0 },
  },
  {
    // El asiento mixto: venta de artículo con su costo en el mismo asiento.
    tipo: 'INGRESO',
    tipoReferencia: 'VENTA_ARTICULO',
    accountCode: '3.4',
    monto: 1_200_000,
    impactoResultado: 400_000,
    resultado: {
      ingresos: 1_200_000,
      costoDeVentas: 800_000,
      gastosOperativos: 0,
    },
  },
  {
    tipo: 'EGRESO',
    tipoReferencia: 'GASTO',
    accountCode: '4.1',
    monto: 900_000,
    impactoResultado: -900_000,
    resultado: { ingresos: 0, costoDeVentas: 0, gastosOperativos: 900_000 },
  },
]

/** El resumen que devuelve el backend para ese mismo día. */
const RESUMEN = {
  interesHoy: 2_000_000,
  moraHoy: 500_000,
  ingresosArticulosHoy: 1_200_000,
  costosVentasHoy: 800_000,
  margenArticulosHoy: 400_000,
  egresosHoy: 900_000,
  utilidadOperativa: 2_000_000,
}

const sumar = (
  cual: 'ingresos' | 'costoDeVentas' | 'gastosOperativos',
  movimientos = MOVIMIENTOS,
) =>
  movimientos.reduce((total, m) => total + componentesDeResultado(m)[cual], 0)

describe('el listado de movimientos concilia con el resumen', () => {
  it('los ingresos del listado suman los del resumen', () => {
    expect(sumar('ingresos')).toBe(
      RESUMEN.interesHoy + RESUMEN.moraHoy + RESUMEN.ingresosArticulosHoy,
    )
  })

  it('el costo de ventas del listado suma el del resumen', () => {
    /*
     * Esta es la que no se podía escribir antes: sumando por `accountCode`, el
     * costo del asiento mixto valía 0 porque la cuenta principal era 3.4, y el
     * listado decía 0 donde el resumen decía 800.000.
     */
    expect(sumar('costoDeVentas')).toBe(RESUMEN.costosVentasHoy)
  })

  it('los gastos operativos del listado suman los del resumen', () => {
    expect(sumar('gastosOperativos')).toBe(RESUMEN.egresosHoy)
  })

  it('el resultado operativo sale igual por los dos caminos', () => {
    const porElListado =
      sumar('ingresos') - sumar('costoDeVentas') - sumar('gastosOperativos')

    expect(porElListado).toBe(RESUMEN.utilidadOperativa)

    // Y el estado de resultados que ve la gente da lo mismo.
    const filas = Object.fromEntries(
      filasDelEstadoDeResultados(RESUMEN).map((f) => [f.clave, f.valor]),
    )
    expect(filas.uaii).toBe(porElListado)
    expect(filas.utilidadBruta).toBe(sumar('ingresos') - sumar('costoDeVentas'))
    expect(elEstadoCuadra(RESUMEN)).toBe(true)
  })

  it('AL REVES: si el costo del asiento mixto se perdiera, la conciliacion fallaria', () => {
    /*
     * El defecto puesto a mano: el movimiento de la venta sin desglose y sin
     * líneas, que es exactamente como llegaba antes. El neto queda donde dice
     * la cuenta principal (3.4), el costo se evapora, y la suma del listado
     * deja de cuadrar con el resumen.
     */
    const comoAntes = MOVIMIENTOS.map((m) =>
      m.tipoReferencia === 'VENTA_ARTICULO'
        ? { ...m, resultado: null, lineas: null }
        : m,
    )

    expect(sumar('costoDeVentas', comoAntes)).toBe(0)
    expect(sumar('costoDeVentas', comoAntes)).not.toBe(RESUMEN.costosVentasHoy)

    /*
     * Y aquí está la razón de que esto durara tanto sin que nadie lo viera, que
     * es más interesante que el defecto: el RESULTADO OPERATIVO sigue cuadrando.
     * El neto del asiento mixto ya trae el costo restado, así que el total no
     * miente. Lo que miente es el desglose: 800.000 menos de ingresos y 800.000
     * menos de costo, que se cancelan en la última línea.
     *
     * O sea que mirar sólo el total nunca habría encontrado esto. Hay que
     * conciliar los componentes.
     */
    const porElListado =
      sumar('ingresos', comoAntes) -
      sumar('costoDeVentas', comoAntes) -
      sumar('gastosOperativos', comoAntes)
    expect(porElListado).toBe(RESUMEN.utilidadOperativa)

    const ingresosQueFaltan =
      RESUMEN.interesHoy +
      RESUMEN.moraHoy +
      RESUMEN.ingresosArticulosHoy -
      sumar('ingresos', comoAntes)
    const costosQueFaltan =
      RESUMEN.costosVentasHoy - sumar('costoDeVentas', comoAntes)

    expect(ingresosQueFaltan).toBe(800_000)
    expect(costosQueFaltan).toBe(800_000)
  })
})

describe('un backend anterior tampoco descuadra el listado', () => {
  /*
   * El despliegue va en dos etapas, backend primero: durante un rato puede
   * haber un frontend nuevo hablando con un backend que todavía no manda el
   * desglose. Mientras el endpoint traiga las líneas del asiento, el
   * componente se puede reconstruir y la conciliación se mantiene.
   */
  const conLineas: MovimientoClasificable = {
    tipo: 'INGRESO',
    tipoReferencia: 'VENTA_ARTICULO',
    accountCode: '3.4',
    monto: 1_200_000,
    impactoResultado: 400_000,
    lineas: [
      { accountCode: '1.1', debitAmount: 1_200_000, creditAmount: 0 },
      { accountCode: '3.4', debitAmount: 0, creditAmount: 1_200_000 },
      { accountCode: '5.1', debitAmount: 800_000, creditAmount: 0 },
      { accountCode: '1.4', debitAmount: 0, creditAmount: 800_000 },
    ],
  }

  it('reconstruye los componentes desde las lineas', () => {
    expect(componentesDeResultado(conLineas)).toEqual({
      ingresos: 1_200_000,
      costoDeVentas: 800_000,
      gastosOperativos: 0,
    })
  })

  it('el neto reconstruido coincide con el que manda el servidor', () => {
    const c = componentesDeResultado(conLineas)
    expect(c.ingresos - c.costoDeVentas - c.gastosOperativos).toBe(
      conLineas.impactoResultado,
    )
  })

  it('sin desglose ni lineas, no inventa un reparto', () => {
    /*
     * Lo que no se puede saber, no se rellena: con un asiento mixto reducido a
     * su neto es imposible separar venta de costo, y escribir un reparto
     * inventado sería peor que no tenerlo. Queda el neto donde la cuenta
     * principal indica.
     */
    const pelado: MovimientoClasificable = {
      tipo: 'INGRESO',
      accountCode: '3.4',
      impactoResultado: 400_000,
    }
    expect(componentesDeResultado(pelado)).toEqual({
      ingresos: 400_000,
      costoDeVentas: 0,
      gastosOperativos: 0,
    })

    const soloCosto: MovimientoClasificable = {
      tipo: 'EGRESO',
      accountCode: '5.1',
      impactoResultado: -350_000,
    }
    expect(componentesDeResultado(soloCosto)).toEqual({
      ingresos: 0,
      costoDeVentas: 350_000,
      gastosOperativos: 0,
    })
  })
})

describe('el asiento mixto se reconoce para poder enseñar las dos cifras', () => {
  it('la venta con costo es mixta; un cobro de interes no', () => {
    expect(esAsientoMixto(MOVIMIENTOS[2])).toBe(true)
    expect(esAsientoMixto(MOVIMIENTOS[0])).toBe(false)
    expect(esAsientoMixto(MOVIMIENTOS[3])).toBe(false)
  })

  it('una reversa de venta tambien es mixta, con los dos signos al reves', () => {
    const reversa: MovimientoClasificable = {
      tipo: 'EGRESO',
      tipoReferencia: 'AJUSTE',
      accountCode: '3.4',
      impactoResultado: -400_000,
      resultado: {
        ingresos: -1_200_000,
        costoDeVentas: -800_000,
        gastosOperativos: 0,
      },
    }
    expect(esAsientoMixto(reversa)).toBe(true)
    const c = componentesDeResultado(reversa)
    expect(c.ingresos - c.costoDeVentas).toBe(-400_000)
  })
})
