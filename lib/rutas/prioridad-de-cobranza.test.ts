import { nivelDePrioridadDeCobranza } from './riesgo-obligacion'

/**
 * La prioridad de cobranza: una tabla, y la diferencia con nombre.
 *
 * ── Lo que había ──────────────────────────────────────────────────────────
 *
 * Esta tabla estaba en `riesgo-obligacion.ts` y OTRA VEZ dentro de
 * `CuentasMoraFeature`, y las dos copias diferían en la última fila:
 *
 *     días / cuotas      riesgo-obligacion     CuentasMoraFeature
 *     ────────────────────────────────────────────────────────────
 *     ≥ 15  o  ≥ 5       LISTA_NEGRA           LISTA_NEGRA
 *     ≥  8  o  ≥ 3       ROJO                  ROJO
 *     ≥  4  o  ≥ 2       PRECAUCION            PRECAUCION
 *     ≥  1  o  ≥ 1       LEVE                  ROJO
 *
 * Con las etiquetas de esa pantalla —donde `ROJO` se lee «Moderado»— su
 * versión decía que cualquier mora es al menos moderada, y su comentario lo
 * decía explícitamente. No era un descuido: era una política distinta
 * escondida en una copia.
 *
 * ── La regla del negocio, y la opción que se conserva ───────────────────
 *
 * Un día de atraso es MORA LEVE y genera seguimiento desde el primer día.
 * Esa es la fila que usan todas las pantallas.
 *
 * `escalarMoraMinima` sigue existiendo, sin que nadie la pida hoy, para
 * cuando haya una política operativa deliberada que quiera otra cosa en una
 * vista concreta. Lo que no vuelve es que esa política esté implícita en una
 * copia de la tabla.
 *
 * Activarla tiene una consecuencia que hay que comprobar antes, y es la razón
 * de que `CuentasMoraFeature` dejara de pedirla: esa pantalla pinta cinco
 * chips de filtro, uno por nivel, y `LEVE` es uno de ellos. Con la escalada,
 * la pantalla no puede devolver `LEVE` nunca: su chip cuenta siempre 0 y
 * pulsarlo muestra una lista vacía, indistinguible de «no hay cuentas leves».
 * Es el mismo defecto que el chip «Reciente» de la pantalla de cuentas
 * vencidas.
 *
 * ── Qué NO es esta escala ────────────────────────────────────────────────
 *
 * No es la mora operativa —esa son solo días y vive en
 * `lib/clasificacion-de-mora.ts`— ni el riesgo crediticio del cliente, que
 * sale del puntaje. Esta combina los días CON el número de cuotas impagas.
 */
describe('la prioridad de cobranza', () => {
  it('reproduce la tabla de dias', () => {
    const esperado: Array<[number, string | null]> = [
      [0, null],
      [1, 'LEVE'],
      [3, 'LEVE'],
      [4, 'PRECAUCION'],
      [7, 'PRECAUCION'],
      [8, 'ROJO'],
      [14, 'ROJO'],
      [15, 'LISTA_NEGRA'],
      [400, 'LISTA_NEGRA'],
    ]
    for (const [dias, nivel] of esperado) {
      expect(nivelDePrioridadDeCobranza(dias, 0)).toBe(nivel)
    }
  })

  it('las cuotas pesan por su cuenta, no solo los dias', () => {
    /*
     * Esto es lo que distingue esta escala de la mora operativa. Tres cuotas
     * de un día atrasadas son más urgentes que una de tres, aunque los días
     * de mora sean los mismos o menos.
     */
    expect(nivelDePrioridadDeCobranza(1, 3)).toBe('ROJO')
    expect(nivelDePrioridadDeCobranza(1, 0)).toBe('LEVE')
    expect(nivelDePrioridadDeCobranza(0, 5)).toBe('LISTA_NEGRA')
    expect(nivelDePrioridadDeCobranza(0, 2)).toBe('PRECAUCION')
  })

  it('manda el criterio mas severo de los dos', () => {
    // 4 días daría PRECAUCION; 5 cuotas da LISTA_NEGRA. Gana el peor.
    expect(nivelDePrioridadDeCobranza(4, 5)).toBe('LISTA_NEGRA')
    // Y al contrario.
    expect(nivelDePrioridadDeCobranza(20, 1)).toBe('LISTA_NEGRA')
  })

  it('sin mora no devuelve un nivel, devuelve null', () => {
    /*
     * `null`, no `'LEVE'` ni `'VERDE'`. Quien llama decide cómo se llama «no
     * hay nada que cobrar» en su pantalla: en cuentas en mora es «Mínimo».
     */
    expect(nivelDePrioridadDeCobranza(0, 0)).toBeNull()
    expect(nivelDePrioridadDeCobranza(null, null)).toBeNull()
    expect(nivelDePrioridadDeCobranza(undefined, undefined)).toBeNull()
    expect(nivelDePrioridadDeCobranza(-3, 0)).toBeNull()
  })

  it('la fila que estaba escondida: un dia con una cuota es LEVE', () => {
    /*
     * La única fila en la que las dos copias no coincidían. Se resolvió a
     * favor de `LEVE` porque la otra opción dejaba el chip `LEVE` de
     * `CuentasMoraFeature` sin poder contar nada nunca.
     */
    expect(nivelDePrioridadDeCobranza(1, 1)).toBe('LEVE')
    expect(nivelDePrioridadDeCobranza(1, 0)).toBe('LEVE')
    expect(nivelDePrioridadDeCobranza(0, 1)).toBe('LEVE')

    // Y no inventa un nivel donde no había mora.
    expect(nivelDePrioridadDeCobranza(0, 0)).toBeNull()
  })

  it('la opcion `escalarMoraMinima` sigue disponible y hace lo que dice', () => {
    /*
     * Se conserva por instrucción expresa, para una política operativa
     * deliberada en una vista concreta. Hoy nadie la pide.
     */
    expect(nivelDePrioridadDeCobranza(1, 1)).toBe('LEVE')
    expect(
      nivelDePrioridadDeCobranza(1, 1, { escalarMoraMinima: true }),
    ).toBe('ROJO')

    // Y SOLO afecta a esa fila: el resto de la tabla es idéntico.
    for (const [dias, cuotas] of [
      [4, 0],
      [8, 0],
      [15, 0],
      [0, 2],
      [0, 3],
      [0, 5],
    ] as Array<[number, number]>) {
      expect(nivelDePrioridadDeCobranza(dias, cuotas)).toBe(
        nivelDePrioridadDeCobranza(dias, cuotas, { escalarMoraMinima: true }),
      )
    }

    // Y no inventa un nivel donde no había mora.
    expect(
      nivelDePrioridadDeCobranza(0, 0, { escalarMoraMinima: true }),
    ).toBeNull()
  })

  it('activarla hace INALCANZABLE el nivel LEVE: hay que quitarlo de los chips', () => {
    /*
     * La consecuencia que hay que comprobar antes de activarla en una
     * pantalla. Si `LEVE` sigue en su lista de chips, ese chip cuenta siempre
     * 0 y pulsarlo muestra una lista vacía.
     *
     * Esta prueba no prohíbe la opción: documenta su precio, para que quien
     * la active sepa qué tiene que quitar.
     */
    const alcanzados = new Set<string | null>()
    for (let dias = 0; dias <= 40; dias += 1) {
      for (let cuotas = 0; cuotas <= 6; cuotas += 1) {
        alcanzados.add(
          nivelDePrioridadDeCobranza(dias, cuotas, {
            escalarMoraMinima: true,
          }),
        )
      }
    }

    expect(alcanzados.has('LEVE')).toBe(false)
  })

  it('los CUATRO niveles son alcanzables', () => {
    /*
     * El piso de la decisión anterior, y lo que la hace comprobable: cada
     * nivel que una pantalla ofrece como chip de filtro tiene que poder
     * salir de esta tabla. Si uno no saliera, su chip contaría siempre 0 y
     * pulsarlo mostraría una lista vacía, que se lee como «no hay cuentas
     * así» siendo indistinguible de la verdad.
     *
     * Es el defecto que tenía el chip «Reciente» de la pantalla de cuentas
     * vencidas, y el que habría tenido `LEVE` escalando la mora mínima.
     */
    const alcanzados = new Set<string | null>()
    for (let dias = 0; dias <= 40; dias += 1) {
      for (let cuotas = 0; cuotas <= 6; cuotas += 1) {
        alcanzados.add(nivelDePrioridadDeCobranza(dias, cuotas))
      }
    }

    for (const nivel of ['LEVE', 'PRECAUCION', 'ROJO', 'LISTA_NEGRA']) {
      expect(alcanzados.has(nivel)).toBe(true)
    }
    // Y el «sin mora», que las pantallas traducen a su propio nombre.
    expect(alcanzados.has(null)).toBe(true)
  })

  it('la escala es monotona en dias y en cuotas', () => {
    /*
     * El piso de la medición. Una tabla de umbrales escrita a mano se puede
     * desordenar sin que ninguna comprobación puntual lo note; esto recorre
     * las dos dimensiones y exige que la gravedad nunca baje.
     */
    const orden = ['LEVE', 'PRECAUCION', 'ROJO', 'LISTA_NEGRA']
    const peso = (n: string | null) => (n === null ? -1 : orden.indexOf(n))

    let anterior = -1
    for (let dias = 0; dias <= 40; dias += 1) {
      const actual = peso(nivelDePrioridadDeCobranza(dias, 0))
      expect(actual).toBeGreaterThanOrEqual(anterior)
      anterior = actual
    }
    expect(anterior).toBe(orden.length - 1)

    anterior = -1
    for (let cuotas = 0; cuotas <= 10; cuotas += 1) {
      const actual = peso(nivelDePrioridadDeCobranza(0, cuotas))
      expect(actual).toBeGreaterThanOrEqual(anterior)
      anterior = actual
    }
    expect(anterior).toBe(orden.length - 1)
  })
})
