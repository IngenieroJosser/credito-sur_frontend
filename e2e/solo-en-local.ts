/**
 * Las pruebas de extremo a extremo NO pueden apuntar a produccion.
 *
 * ── Por que esto existe ───────────────────────────────────────────────────
 *
 * Estas pruebas hablan con la API de verdad, no con dobles, y varias
 * REGISTRAN DINERO: pagos, cierres de ruta, recolecciones. Hasta ahora nada
 * comprobaba contra que servidor. Dos variables de entorno bastaban para
 * apuntarlas a produccion:
 *
 *     E2E_BASE_URL          la app que se abre en el navegador
 *     NEXT_PUBLIC_BASE_URL  la API a la que esa app le habla
 *
 * La segunda es la peligrosa, y la menos visible: la app puede estar en
 * `localhost:3000` y hablarle a Render. Un `npm run e2e` con el `.env.local`
 * equivocado -que es exactamente el error que ya pasó una vez, con el
 * frontend cayendo a Render con 401- habria escrito pagos en la base de la
 * financiera.
 *
 * Asi que se comprueba al CARGAR la configuracion, no dentro de una prueba:
 * asi tampoco arranca con `--list`, ni con una sola prueba, ni desde el panel.
 *
 * ── Que se considera local ────────────────────────────────────────────────
 *
 * `localhost`, `127.0.0.1`, `[::1]` y `0.0.0.0`. Nada mas. Un tunel
 * (`ngrok`, `trycloudflare`) o una IP de la red de la oficina NO son local:
 * desde ahi se llega a la base de verdad.
 *
 * Si alguna vez hace falta correrlas contra un entorno remoto de pruebas,
 * `E2E_PERMITO_REMOTO=si-y-no-es-produccion` lo permite. Es largo a proposito:
 * nadie lo escribe por costumbre, y queda en el historial del comando.
 *
 * ── Y por que se leen los archivos `.env`, y no solo `process.env` ────────
 *
 * Porque el caso peligroso de verdad no pasa por la linea de comandos: pasa
 * por `.env.local`, que es donde vive `NEXT_PUBLIC_BASE_URL` y que esta
 * fuera de git. Ese archivo lo lee NEXT, en el proceso hijo que Playwright
 * levanta: la configuracion de Playwright nunca ve esas variables. Una guarda
 * que solo mirara `process.env` habria dejado pasar exactamente el error que
 * ya ocurrio una vez -el `.env.local` apuntando a Render-, que es el unico
 * que importa.
 */

import * as fs from 'fs'
import * as path from 'path'

const PERMISO = 'si-y-no-es-produccion'

/** Los archivos que Next lee, del que mas manda al que menos. */
const ARCHIVOS_ENV = ['.env.local', '.env.development.local', '.env.development', '.env']

/**
 * El valor efectivo de una variable: primero el entorno del proceso, luego los
 * archivos en el orden en que Next los aplica. Devuelve tambien DE DONDE sale,
 * porque un mensaje que no dice el archivo no sirve para arreglarlo.
 */
function valorEfectivo(clave: string, raiz: string): { valor: string; donde: string } | null {
  const delProceso = process.env[clave]
  if (delProceso) return { valor: delProceso, donde: 'el entorno' }

  for (const archivo of ARCHIVOS_ENV) {
    const completo = path.join(raiz, archivo)
    if (!fs.existsSync(completo)) continue
    for (const linea of fs.readFileSync(completo, 'utf8').split(String.fromCharCode(10))) {
      const limpia = linea.trim()
      if (!limpia || limpia.startsWith('#')) continue
      const corte = limpia.indexOf('=')
      if (corte < 1) continue
      if (limpia.slice(0, corte).trim() !== clave) continue
      const valor = limpia
        .slice(corte + 1)
        .trim()
        .replace(/^["']|["']$/g, '')
      if (valor) return { valor, donde: archivo }
    }
  }
  return null
}

const ANFITRIONES_LOCALES = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'])

function esLocal(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return ANFITRIONES_LOCALES.has(hostname)
  } catch {
    // Una URL que no se puede leer no se puede declarar segura.
    return false
  }
}

/** Las variables con las que el navegador decide a que API le habla. */
const CLAVES_DE_API = [
  'NEXT_PUBLIC_BASE_URL',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_BACKEND_URL',
  'NEXT_PUBLIC_LOCAL_URL',
]

/** Comprueba la app y la API. Lanza con el motivo si alguna no es local. */
export function exigirQueTodoSeaLocal(baseDeLaApp: string, raiz: string = process.cwd()): void {
  if (process.env.E2E_PERMITO_REMOTO === PERMISO) return

  const fuera: string[] = []

  if (!esLocal(baseDeLaApp)) {
    fuera.push(`  - la app (E2E_BASE_URL / E2E_PUERTO): ${baseDeLaApp}`)
  }

  for (const clave of CLAVES_DE_API) {
    const encontrado = valorEfectivo(clave, raiz)
    if (!encontrado || esLocal(encontrado.valor)) continue
    fuera.push(`  - la API (${clave}, en ${encontrado.donde}): ${encontrado.valor}`)
  }

  if (!fuera.length) return

  throw new Error(
    [
      '',
      'Las pruebas E2E no arrancan: hay URLs que no son locales.',
      '',
      ...fuera,
      '',
      'Estas pruebas registran pagos, cierran rutas y recolectan dinero',
      'contra la API de verdad. Apuntadas a produccion escribirian en la',
      'base de la financiera.',
      '',
      'Levanta el backend en local (puerto 3001) y pon NEXT_PUBLIC_BASE_URL',
      'ahi en .env.local. Si de verdad necesitas un entorno remoto de',
      `pruebas: E2E_PERMITO_REMOTO=${PERMISO}`,
      '',
    ].join('\n'),
  )
}
