import * as fs from 'fs'
import * as path from 'path'

/**
 * Un refresco automático no puede reescribir los filtros del usuario.
 *
 * ── Lo que pasaba ─────────────────────────────────────────────────────────
 *
 * `useRealtimeData` llama a su callback CON el payload del evento, y
 * `usePageFocusRefresh` lo llama SIN argumentos. En el listado de clientes se
 * le pasaba `refetch`, cuyo primer parámetro son los filtros remotos, así que:
 *
 *  - al volver a la pestaña, la lista se recargaba sin filtro mientras los
 *    chips seguían marcados: la pantalla decía «Crítico» y enseñaba todo;
 *  - un evento del socket entraba como `{search, ruta, nivelRiesgo}`, o sea
 *    que el socket podía reescribir el filtro de la persona.
 *
 * Lo primero que falló por eso fue el build —TypeScript rechazaba el tipo—,
 * pero el daño real era la pantalla mintiendo sobre lo que mostraba.
 *
 * ── Qué vigila ───────────────────────────────────────────────────────────
 *
 * Que ningún callback pasado a esos dos hooks declare un primer parámetro que
 * no sea el payload del evento. Un callback que espera el payload está bien
 * —para eso se lo pasan—; uno que espera otra cosa recibirá el payload en su
 * lugar.
 *
 * ── Los límites, dichos ──────────────────────────────────────────────────
 *
 * Solo ve callbacks pasados POR NOMBRE, no funciones escritas en línea. Y
 * quita comentarios antes de buscar: la primera versión de esta misma medida
 * señaló tres falsos positivos que eran texto de comentarios describiendo el
 * defecto ya corregido.
 */

const RAIZ = path.join(__dirname, '..', '..')

/** Los dos hooks que llaman a su callback por su cuenta. */
const HOOKS = /(?:useRealtimeData\([^)]*?\],\s*|usePageFocusRefresh\()([A-Za-z_][\w.]*)\s*[,)]/g

/**
 * Nombres de parámetro que SÍ son el payload del evento.
 *
 * Un callback que lo declara está diciendo que lo espera, y eso es correcto.
 */
const ES_EL_PAYLOAD = /^(?:_|payload|evento|event|datos|data)\b/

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
  for (const base of ['app', 'components', 'hooks']) {
    const dir = path.join(RAIZ, base)
    if (fs.existsSync(dir)) recorrer(dir)
  }
  return salida
}

/** Sin comentarios: un defecto citado en una explicación no es un defecto. */
function sinComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** El primer parámetro declarado de una función, si se encuentra. */
function primerParametro(codigo: string, nombre: string): string | null {
  const corto = nombre.split('.').pop() as string
  const decl = codigo.match(
    new RegExp(
      '(?:const|function)\\s+' +
        corto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
        '\\s*(?:=\\s*(?:useCallback\\()?\\s*)?(?:async\\s*)?\\(([^)]*)\\)',
    ),
  )
  if (!decl) return null
  const params = decl[1].trim()
  return params.length > 0 ? params : null
}

describe('los refrescos automaticos no borran el filtro', () => {
  const archivos = fuentes()

  it('la centinela esta mirando el codigo de verdad', () => {
    expect(archivos.length).toBeGreaterThan(100)

    let encontrados = 0
    for (const archivo of archivos) {
      const codigo = sinComentarios(fs.readFileSync(archivo, 'utf8'))
      encontrados += [...codigo.matchAll(HOOKS)].length
    }

    /*
     * El piso. En la medición que originó esta prueba había 42 callbacks de
     * refresco; si la expresión dejara de encajar, la comprobación de abajo
     * recorrería una lista vacía y pasaría sin mirar nada.
     */
    expect(encontrados).toBeGreaterThan(20)
  })

  it('ningun callback de refresco espera algo que no sea el payload', () => {
    const culpables: string[] = []

    for (const archivo of archivos) {
      const relativo = path.relative(RAIZ, archivo).split(path.sep).join('/')
      const codigo = sinComentarios(fs.readFileSync(archivo, 'utf8'))

      for (const hallado of codigo.matchAll(HOOKS)) {
        const nombre = hallado[1]
        const params = primerParametro(codigo, nombre)
        if (!params) continue
        if (ES_EL_PAYLOAD.test(params)) continue
        culpables.push(`${relativo}: ${nombre}(${params.slice(0, 60)})`)
      }
    }

    expect(culpables).toEqual([])
  })
})
