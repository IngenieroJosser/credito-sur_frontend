import {
  elEstadoCuadra,
  filasDelEstadoDeResultados,
} from './estado-de-resultados'

/**
 * Los costos (5.x) se ven, y el rótulo de los gastos (4.x) no miente.
 *
 * ── Las cifras de aquí son medidas ────────────────────────────────────────
 *
 * Salen de `GET /accounting/resumen` contra la base de pruebas con el juego
 * sintético (80 asientos de gasto de 80.000 y 80 de costo de 350.000):
 *
 *     interesHoy .......... 721.398.480
 *     egresosHoy ..........   6.400.000
 *     costosVentasHoy ..... 28.000.000
 *     margenArticulosHoy .. -28.000.000
 *     utilidadOperativa ... 686.998.480
 *
 * La pantalla enseñaba UNA línea de egresos rotulada «Gastos y costos
 * (4.x / 5.x)» con el valor 6.400.000: prometía 34,4 millones y mostraba 6,4.
 * Los 28 millones de costos no faltaban de la utilidad -entran restando dentro
 * del margen- pero no aparecían en ninguna línea.
 */
describe('el estado de resultados del panel contable', () => {
  /** El resumen real medido contra el API. */
  const medido = {
    interesHoy: 721_398_480,
    moraHoy: 0,
    ingresosArticulosHoy: 0,
    costosVentasHoy: 28_000_000,
    margenArticulosHoy: -28_000_000,
    egresosHoy: 6_400_000,
    utilidadOperativa: 686_998_480,
  }

  const porClave = (resumen: Parameters<typeof filasDelEstadoDeResultados>[0]) =>
    Object.fromEntries(
      filasDelEstadoDeResultados(resumen).map((f) => [f.clave, f]),
    )

  it('el costo de lo vendido tiene su propia linea', () => {
    const filas = porClave(medido)
    expect(filas.costos).toBeDefined()
    expect(filas.costos.valor).toBe(28_000_000)
    expect(filas.costos.signo).toBe('egreso')
  })

  it('el rotulo de gastos dice 4.x y SOLO 4.x', () => {
    /*
     * La comprobación del defecto. Si alguien vuelve a poner «4.x / 5.x»
     * sobre `egresosHoy`, esto cae.
     */
    const filas = porClave(medido)
    expect(filas.gastos.etiqueta).toContain('4.x')
    expect(filas.gastos.etiqueta).not.toContain('5.')
    expect(filas.gastos.valor).toBe(6_400_000)
  })

  it('gastos y costos NO se suman en una sola cifra', () => {
    /*
     * Sumarlos daría la misma utilidad y perdería lo único que hace útil la
     * distinción: saber si el negocio de artículos deja margen.
     */
    const filas = porClave(medido)
    expect(filas.gastos.valor).not.toBe(6_400_000 + 28_000_000)
    expect(filas.costos.valor).not.toBe(6_400_000 + 28_000_000)
  })

  it('con las cifras medidas, el estado CUADRA', () => {
    /*
     * El piso de todo lo demás: las filas que se enseñan tienen que dar la
     * utilidad que manda el servidor. Antes no se podía comprobar porque el
     * costo no estaba en ninguna fila.
     */
    expect(elEstadoCuadra(medido)).toBe(true)
  })

  it('AL REVES: si el margen no llevara el costo, el estado NO cuadraria', () => {
    /*
     * La comprobación al revés, con el defecto puesto a mano: un margen que
     * ignorase el costo deja la utilidad declarada 28 millones por encima de
     * lo que suman las filas, y la pantalla lo avisa en vez de presentarlo
     * como cuadrado.
     */
    expect(elEstadoCuadra({ ...medido, margenArticulosHoy: 0 })).toBe(false)
  })

  it('un dia sin articulos no enseña ceros de costo', () => {
    /*
     * «Costo de lo vendido: $ 0» donde no hubo ventas se lee como «no costó
     * nada», que no es lo mismo que «no hubo». Sin movimiento de artículos, el
     * desglose no aparece.
     */
    const filas = porClave({
      interesHoy: 1_000_000,
      moraHoy: 0,
      ingresosArticulosHoy: 0,
      costosVentasHoy: 0,
      margenArticulosHoy: 0,
      egresosHoy: 200_000,
      utilidadOperativa: 800_000,
    })

    expect(filas.costos).toBeUndefined()
    expect(filas.ventas).toBeUndefined()
    expect(filas.margen).toBeUndefined()
    expect(filas.gastos.valor).toBe(200_000)
  })

  it('con venta y costo, el margen se desglosa y la resta se ve', () => {
    const filas = porClave({
      interesHoy: 0,
      moraHoy: 0,
      ingresosArticulosHoy: 500_000,
      costosVentasHoy: 350_000,
      margenArticulosHoy: 150_000,
      egresosHoy: 50_000,
      utilidadOperativa: 100_000,
    })

    expect(filas.ventas.valor).toBe(500_000)
    expect(filas.costos.valor).toBe(350_000)
    expect(filas.margen.valor).toBe(150_000)
    expect(filas.ventas.detalle).toBe(true)
    expect(filas.costos.detalle).toBe(true)
    // El margen NO es detalle: es la cifra que entra en la suma.
    expect(filas.margen.detalle).toBeUndefined()
  })

  it('el detalle no se suma dos veces', () => {
    /*
     * Si las filas de venta y costo entraran en la suma junto al margen, la
     * utilidad saldría descuadrada por el doble del margen. Por eso van
     * marcadas como detalle.
     */
    expect(
      elEstadoCuadra({
        interesHoy: 0,
        moraHoy: 0,
        ingresosArticulosHoy: 500_000,
        costosVentasHoy: 350_000,
        margenArticulosHoy: 150_000,
        egresosHoy: 50_000,
        utilidadOperativa: 100_000,
      }),
    ).toBe(true)
  })

  it('campos ausentes o no numericos valen cero, no NaN', () => {
    const filas = porClave({})
    expect(filas.gastos.valor).toBe(0)
    expect(filas.uaii.valor).toBe(0)
    expect(
      filasDelEstadoDeResultados({
        interesHoy: Number.NaN,
        egresosHoy: null,
      }).every((f) => Number.isFinite(f.valor)),
    ).toBe(true)
  })

  it('un peso de redondeo no es un descuadre', () => {
    expect(
      elEstadoCuadra({
        interesHoy: 1_000_000,
        moraHoy: 0,
        egresosHoy: 0,
        utilidadOperativa: 1_000_001,
      }),
    ).toBe(true)
    expect(
      elEstadoCuadra({
        interesHoy: 1_000_000,
        moraHoy: 0,
        egresosHoy: 0,
        utilidadOperativa: 1_000_100,
      }),
    ).toBe(false)
  })
})
