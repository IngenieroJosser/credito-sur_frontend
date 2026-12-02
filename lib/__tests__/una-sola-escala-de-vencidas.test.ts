import * as fs from 'fs'
import * as path from 'path'

/**
 * La escala de cuentas vencidas vive en un solo sitio.
 *
 * ── Lo que pasaba, medido ─────────────────────────────────────────────────
 *
 * La pantalla de cuentas vencidas está bifurcada por rol y las dos copias
 * tenían una función llamada igual, `severidadVencida`, con umbrales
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
 * Veinte días vencida era «Crítico» para el administrador y «Reciente» para
 * el supervisor, que es quien sale a cobrar. Y como la etiqueta es además el
 * valor del filtro, los chips de cada pantalla ofrecían listas distintas.
 *
 * ── Por qué una centinela y no solo el arreglo ────────────────────────────
 *
 * Porque este proyecto ya ha pagado varias veces el mismo precio: ocho
 * pantallas bifurcadas por rol, con copias reales que divergen. Mover el
 * código a un sitio compartido no impide que mañana alguien escriba otra
 * copia local en la tercera pantalla; esto sí.
 *
 * ── El límite, dicho ─────────────────────────────────────────────────────
 *
 * Solo ve declaraciones escritas con ese nombre. Una escala equivalente
 * escrita con otro nombre, o con los umbrales metidos a mano en el JSX, no
 * aparece aquí.
 */

const RAIZ = path.join(__dirname, '..', '..')

/** El único archivo que puede definir la escala. */
const EL_COMPARTIDO = path.join('lib', 'severidad-cuenta-vencida.ts')

/** Declarar la función, no llamarla: `function x(`, `const x = `, `x = (`. */
const DECLARA = (nombre: string) =>
  new RegExp(
    `(?:function\\s+${nombre}\\s*\\(|(?:const|let|var)\\s+${nombre}\\s*[:=])`,
  )

const VIGILADAS = ['severidadVencida', 'diasVencidosDesde']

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

/** Quitar comentarios: un ejemplo citado en una explicación no es una copia. */
function sinComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

describe('una sola escala de cuentas vencidas', () => {
  const archivos = fuentes()

  it('la centinela esta mirando el codigo de verdad', () => {
    /*
     * Dos pisos. Si la recorrida no encontrara archivos, o si el patrón
     * dejara de encajar con la declaración del archivo compartido, lo de
     * abajo pasaría sin haber mirado nada.
     */
    expect(archivos.length).toBeGreaterThan(100)

    const compartido = archivos.find((a) => a.endsWith(EL_COMPARTIDO))
    expect(compartido).toBeDefined()
    const fuente = fs.readFileSync(compartido!, 'utf8')
    for (const nombre of VIGILADAS) {
      expect(DECLARA(nombre).test(fuente)).toBe(true)
    }
  })

  it.each(VIGILADAS)('solo el modulo compartido declara %s', (nombre) => {
    const culpables: string[] = []

    for (const archivo of archivos) {
      const relativo = path.relative(RAIZ, archivo)
      if (relativo === EL_COMPARTIDO) continue

      const codigo = sinComentarios(fs.readFileSync(archivo, 'utf8'))
      if (DECLARA(nombre).test(codigo)) {
        culpables.push(relativo.split(path.sep).join('/'))
      }
    }

    expect(culpables).toEqual([])
  })

  it('«Reciente» no vuelve a aparecer como etiqueta de severidad', () => {
    /*
     * Era la etiqueta que solo existía en la pantalla del supervisor, y la
     * que tapaba un mes entero de atraso bajo una palabra tranquila.
     */
    const culpables: string[] = []

    for (const archivo of archivos) {
      const relativo = path.relative(RAIZ, archivo).split(path.sep).join('/')
      if (!relativo.includes('cuentas-vencidas')) continue

      const codigo = sinComentarios(fs.readFileSync(archivo, 'utf8'))
      if (/label:\s*'Reciente'|"Reciente"|>Reciente</.test(codigo)) {
        culpables.push(relativo)
      }
    }

    expect(culpables).toEqual([])
  })
})
