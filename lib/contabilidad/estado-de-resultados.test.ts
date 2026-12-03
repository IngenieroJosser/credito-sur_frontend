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

  it('AL REVES: si el costo se cayera de su fila, el estado NO cuadraria', () => {
    /*
     * La comprobación al revés, con el defecto puesto a mano.
     *
     * OJO AL CAMBIO: antes el defecto se metía poniendo `margenArticulosHoy`
     * en 0, porque el costo entraba en la suma ESCONDIDO dentro del margen.
     * Con la escalera, el costo entra por su propia fila y el margen es
     * detalle informativo, así que tocar el margen ya no descuadra nada —y si
     * esta prueba se hubiera dejado como estaba, habría seguido «pasando» sin
     * ejercer ningún defecto, que es la peor clase de prueba verde—.
     *
     * El defecto equivalente en la forma nueva es que el costo de ventas
     * desaparezca de su línea mientras la utilidad declarada sí lo descuenta:
     * 28 millones de diferencia, y la pantalla lo avisa.
     */
    expect(elEstadoCuadra({ ...medido, costosVentasHoy: 0 })).toBe(false)

    // Y al derecho, para que no pase por no mirar: con el costo en su sitio sí.
    expect(elEstadoCuadra(medido)).toBe(true)
  })

  it('un dia sin articulos no enseña el desglose, pero si la escalera', () => {
    /*
     * Matiz que cambió, y conviene entenderlo porque las dos cosas parecen la
     * misma.
     *
     * Lo que sigue oculto es el DESGLOSE de artículos —venta y margen—, porque
     * dos ceros y una resta donde no hubo negocio no informan de nada.
     *
     * Lo que ahora se muestra siempre son los renglones de la ESCALERA, costo
     * de ventas incluido. Y aquí el cero no miente: no hubo ventas, así que no
     * hubo costo. Eso es un hecho medido, no un dato que falta —que es el caso
     * contra el que va la regla de no escribir ceros donde no se sabe—. Un
     * estado de resultados sin su línea de costo de ventas obliga a adivinar si
     * es que no hubo o es que no se calculó.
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

    expect(filas.ventas).toBeUndefined()
    expect(filas.margen).toBeUndefined()
    // La escalera sí está entera, y la utilidad bruta es el ingreso completo.
    expect(filas.costos.valor).toBe(0)
    expect(filas.ingresos.valor).toBe(1_000_000)
    expect(filas.utilidadBruta.valor).toBe(1_000_000)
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

    /*
     * Los papeles se cambiaron, y es el punto del rediseño: el COSTO pasa a
     * ser renglón de primer nivel -entra en la suma- y el MARGEN pasa a
     * detalle informativo. Antes era al contrario, y por eso se podía leer el
     * estado entero sin ver nunca la palabra «costo».
     */
    expect(filas.costos.detalle).toBeUndefined()
    expect(filas.margen.detalle).toBe(true)
    expect(filas.ventas.detalle).toBe(true)

    // Y la escalera: ingresos − costo = utilidad bruta.
    expect(filas.ingresos.valor).toBe(500_000)
    expect(filas.utilidadBruta.valor).toBe(150_000)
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

/**
 * La escalera que pidió el negocio, y que se pueda conciliar leyéndola.
 *
 * Decisión del 2026-12-03: el costo de artículos vendidos se presenta como
 * COSTO DE VENTAS, separado de ingresos y de gastos operativos, y el estado
 * tiene que permitir identificar y conciliar los cinco renglones. Antes el
 * costo sólo existía dentro del margen, así que el estado se podía leer entero
 * sin ver nunca cuánto costó lo vendido.
 */
describe('la escalera: ingresos, costo, utilidad bruta, gastos, resultado', () => {
  const conArticulos = {
    interesHoy: 2_000_000,
    moraHoy: 500_000,
    ingresosArticulosHoy: 1_200_000,
    costosVentasHoy: 800_000,
    margenArticulosHoy: 400_000,
    egresosHoy: 900_000,
    // 2.000.000 + 500.000 + 1.200.000 − 800.000 − 900.000
    utilidadOperativa: 2_000_000,
  }

  const filas = () => filasDelEstadoDeResultados(conArticulos)
  const deNivel = () => filas().filter((f) => !f.detalle)

  it('los cinco renglones estan, en orden de lectura', () => {
    expect(deNivel().map((f) => f.clave)).toEqual([
      'ingresos',
      'costos',
      'utilidadBruta',
      'gastos',
      'uaii',
    ])
  })

  it('se puede conciliar con una resta, sin saber de contabilidad', () => {
    const por = Object.fromEntries(filas().map((f) => [f.clave, f.valor]))

    expect(por.ingresos - por.costos).toBe(por.utilidadBruta)
    expect(por.utilidadBruta - por.gastos).toBe(por.uaii)
    // Y el resultado operativo es el que manda el servidor, no uno recalculado.
    expect(por.uaii).toBe(conArticulos.utilidadOperativa)
  })

  it('los ingresos llevan sus componentes como detalle, sin contarlos dos veces', () => {
    const por = Object.fromEntries(filas().map((f) => [f.clave, f]))

    expect(por.ingresos.valor).toBe(3_700_000)
    expect(por.interes.detalle).toBe(true)
    expect(por.mora.detalle).toBe(true)
    expect(por.ventas.detalle).toBe(true)
    expect(
      por.interes.valor + por.mora.valor + por.ventas.valor,
    ).toBe(por.ingresos.valor)

    // Y el cuadre no se rompe por tener los componentes a la vista.
    expect(elEstadoCuadra(conArticulos)).toBe(true)
  })

  it('un aporte externo no se presenta como ganancia del negocio', () => {
    /*
     * `otrosIngresosHoy` son aportes e inyecciones de capital. El servidor ya
     * los deja fuera de `utilidadOperativa`; si la escalera los sumara, el
     * estado descuadraría y, peor, presentaría como ingreso operativo un
     * dinero que alguien puso. Medido: añadirlo no cambia ni una fila.
     */
    const antes = filas()
    const despues = filasDelEstadoDeResultados({
      ...conArticulos,
      ...{ otrosIngresosHoy: 50_000_000 },
    } as Parameters<typeof filasDelEstadoDeResultados>[0])

    expect(despues).toEqual(antes)
    expect(elEstadoCuadra(conArticulos)).toBe(true)
  })

  it('con las cifras medidas, la utilidad bruta enseña el golpe del costo', () => {
    /*
     * Lo que el negocio no podía ver antes: con 721,4 millones de ingresos y
     * 28 de costo, la utilidad bruta es 693,4. Esa línea no existía.
     */
    const por = Object.fromEntries(
      filasDelEstadoDeResultados({
        interesHoy: 721_398_480,
        moraHoy: 0,
        ingresosArticulosHoy: 0,
        costosVentasHoy: 28_000_000,
        margenArticulosHoy: -28_000_000,
        egresosHoy: 6_400_000,
        utilidadOperativa: 686_998_480,
      }).map((f) => [f.clave, f.valor]),
    )

    expect(por.ingresos).toBe(721_398_480)
    expect(por.costos).toBe(28_000_000)
    expect(por.utilidadBruta).toBe(693_398_480)
    expect(por.utilidadBruta - por.gastos).toBe(686_998_480)
  })
})
