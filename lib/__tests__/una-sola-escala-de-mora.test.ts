import * as fs from 'fs'
import * as path from 'path'

/**
 * Los umbrales de mora están en un solo archivo por escala.
 *
 * ── Lo que había, contado ─────────────────────────────────────────────────
 *
 * Los mismos cuatro cortes de la MORA OPERATIVA —1, 3, 5, 8— escritos a mano
 * en cuatro sitios:
 *
 *   1. el SQL de las estadísticas, en el backend;
 *   2. `calcularNivelMora`, dentro de `ClientesFeature`;
 *   3. el filtro del listado, que se aplicaba en el navegador;
 *   4. el respaldo local de las tarjetas, con `d >= 1 && d <= 4` y `>= 5`.
 *
 * Y la tabla de la PRIORIDAD DE COBRANZA —días con cuotas— dos veces: en
 * `rutas/riesgo-obligacion.ts` y otra vez dentro de `CuentasMoraFeature`,
 * diferentes en la última fila.
 *
 * Por eso la pregunta «¿el alto riesgo empieza a los cinco días o a los
 * ocho?» no tenía respuesta: las dos cifras estaban en el código, eran de
 * escalas distintas, y nada lo decía.
 *
 * ── Lo que esta centinela ve, y lo que NO ve ─────────────────────────────
 *
 * Ve una comparación entre una variable cuyo nombre habla de mora y un
 * literal numérico. Esa es la forma que tenían tres de las cuatro copias.
 *
 * NO ve la cuarta: `const d = getDias(c); d >= 1 && d <= 4`, porque la
 * variable se llama `d` y vigilar cualquier letra daría ruido en todo el
 * repositorio. Esa copia se quitó a mano y lo que impide que vuelva es que
 * las tarjetas ahora llaman a `bandaDeMora`; esto cubre el resto.
 *
 * Tampoco ve días que NO son de mora —los que faltan para vencer, los de una
 * prórroga, los que lleva pendiente un cierre de ruta—, que son otra cosa y
 * tienen sus propios números.
 */

const RAIZ = path.join(__dirname, '..', '..')

/**
 * Los dueños legítimos de una escala de días, uno por concepto.
 *
 * Son dos escalas distintas y no se pueden unificar: la mora operativa son
 * solo días, y la prioridad de cobranza combina días con número de cuotas.
 */
const DUENOS = [
  path.join('lib', 'clasificacion-de-mora.ts'),
  path.join('lib', 'rutas', 'riesgo-obligacion.ts'),
]

/** Comparar una variable que habla de mora contra un número. */
const COMPARA_MORA_CON_NUMERO =
  /\b(\w*(?:[dD]iasMora|mora|Mora)\w*|getDias\([^)]*\)|dias)\s*(?:>=|>|<=|<|===|!==)\s*(\d+)/

/**
 * Nombres de días que NO son de mora.
 *
 * `diasRestantesGracia` son los que FALTAN para vencer; `diasPendiente` los
 * que lleva un cierre de ruta sin consolidar; `diasProrroga` los concedidos.
 * Comparar esos con un número es correcto y no tiene nada que ver con las
 * bandas.
 */
const NO_SON_MORA = /restante|pendiente|prorroga|prórroga|hasta|gracia|plazo/i

/**
 * Los números que NO son umbrales de banda.
 *
 * `0` separa «al día» de «en mora» y aparece legítimamente por todas partes;
 * `30` es el corte de «cuenta vencida» del listado, que es otra cosa; `1`
 * aparece en paginaciones y en plurales.
 */
const NO_SON_UMBRALES = new Set(['0', '1', '30', '100', '200'])

/** Los umbrales que de verdad distinguen bandas. */
const UMBRALES_VIGILADOS = new Set(['3', '4', '5', '8', '15'])

function fuentes(): string[] {
  const salida: string[] = []
  const recorrer = (dir: string) => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entrada.name === 'node_modules' || entrada.name === '.next') continue
      const completo = path.join(dir, entrada.name)
      if (entrada.isDirectory()) {
        recorrer(completo)
        continue
      }
      if (!/\.tsx?$/.test(entrada.name)) continue
      if (entrada.name.includes('.test.') || entrada.name.includes('.spec.')) {
        continue
      }
      salida.push(completo)
    }
  }
  for (const base of ['app', 'components', 'lib']) {
    const dir = path.join(RAIZ, base)
    if (fs.existsSync(dir)) recorrer(dir)
  }
  return salida
}

/** Sin comentarios: una tabla citada en una explicación no es una copia. */
function sinComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

describe('una sola escala de mora en el frontend', () => {
  const archivos = fuentes()

  it('la centinela esta mirando el codigo de verdad', () => {
    expect(archivos.length).toBeGreaterThan(100)

    /*
     * El patrón encuentra las formas reales que tenían las copias. Están
     * escritas aquí tal como estaban en el código, no inventadas: si alguien
     * cambia la expresión y deja de encajar, esta comprobación cae antes de
     * que las de abajo empiecen a dar cero sin mirar nada.
     */
    const formasQueSiVe = [
      "if (dias >= 8) return 'critico'",
      'base.filter((c) => getDias(c) >= 5)',
      "if (cuenta.diasMora >= 8) return 'ROJO'",
      "if (dias >= 15 || cuotas >= 5) return 'LISTA_NEGRA'",
    ]
    for (const forma of formasQueSiVe) {
      expect(COMPARA_MORA_CON_NUMERO.test(forma)).toBe(true)
    }

    // Y lo que NO tiene que señalar.
    expect(NO_SON_MORA.test('diasRestantesGracia')).toBe(true)
    expect(NO_SON_MORA.test('diasPendiente')).toBe(true)
    expect(NO_SON_MORA.test('diasMora')).toBe(false)

    // Los dueños existen: si se renombraran, todo saldría como culpable.
    for (const dueno of DUENOS) {
      expect(fs.existsSync(path.join(RAIZ, dueno))).toBe(true);
    }
  })

  it('solo los duenos comparan dias de mora con los umbrales', () => {
    const culpables: string[] = []

    for (const archivo of archivos) {
      const relativo = path.relative(RAIZ, archivo)
      if (DUENOS.includes(relativo)) continue

      const codigo = sinComentarios(fs.readFileSync(archivo, 'utf8'))
      for (const linea of codigo.split('\n')) {
        const hallado = linea.match(COMPARA_MORA_CON_NUMERO)
        if (!hallado) continue
        if (NO_SON_MORA.test(linea)) continue
        const numero = hallado[2]
        if (NO_SON_UMBRALES.has(numero)) continue
        if (!UMBRALES_VIGILADOS.has(numero)) continue
        culpables.push(
          `${relativo.split(path.sep).join('/')}: ${linea.trim().slice(0, 90)}`,
        )
      }
    }

    expect(culpables).toEqual([])
  })

  it('«calcularNivelMora» no declara su propia tabla', () => {
    /*
     * El nombre que tenían dos de las copias. Vigilarlo por nombre cuesta
     * nada y cubre el caso de que alguien la reescriba con otros números.
     * Declararla está permitido si se limita a traducir la escala compartida
     * —eso hace `CuentasMoraFeature` ahora—, así que lo que se mira es que no
     * traiga comparaciones propias.
     */
    const culpables: string[] = []

    for (const archivo of archivos) {
      const relativo = path.relative(RAIZ, archivo)
      if (DUENOS.includes(relativo)) continue
      const codigo = sinComentarios(fs.readFileSync(archivo, 'utf8'))

      const declara = codigo.match(
        /(?:function|const|let)\s+calcularNivelMora\b[\s\S]{0,700}/,
      )
      if (!declara) continue
      if (COMPARA_MORA_CON_NUMERO.test(declara[0])) {
        culpables.push(relativo.split(path.sep).join('/'))
      }
    }

    expect(culpables).toEqual([])
  })
})
