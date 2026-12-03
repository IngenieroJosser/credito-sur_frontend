/**
 * Las pruebas de extremo a extremo NO pueden apuntar a produccion.
 *
 * -- Por que esto existe ---------------------------------------------------
 *
 * Estas pruebas hablan con la API de verdad, no con dobles, y varias
 * REGISTRAN DINERO: pagos, cierres de ruta, recolecciones. Dos variables de
 * entorno bastaban para apuntarlas a produccion:
 *
 *     E2E_BASE_URL          la app que se abre en el navegador
 *     NEXT_PUBLIC_BASE_URL  la API a la que esa app le habla
 *
 * La segunda es la peligrosa, y la menos visible: la app puede estar en
 * `localhost:3000` y hablarle a Render. Un `npm run e2e` con el `.env.local`
 * equivocado -que es exactamente el error que ya paso una vez, con el
 * frontend cayendo a Render con 401- habria escrito pagos en la base de la
 * financiera.
 *
 * Se comprueba al CARGAR la configuracion de Playwright, no dentro de una
 * prueba: asi tampoco arranca con `--list`, ni con una sola prueba, ni desde
 * el panel.
 *
 * -- Una sola regla de hosts, la de `lib/backend-de-pruebas.ts` -------------
 *
 * Este archivo NO decide que es local. Eso ya lo decidia
 * `sePuedeProbarContra`, que existia antes con su razon escrita: la LAN de la
 * oficina cuenta como entorno legitimo, porque el servidor de contingencia
 * vive ahi. Cuando escribi este archivo meti un segundo criterio que prohibia
 * la LAN, y dos criterios sobre la misma suite es peor que uno imperfecto: el
 * mensaje que lee quien lanza las pruebas depende de cual de los dos salte
 * primero.
 *
 * Lo que este archivo si aporta, y por eso sigue existiendo, son tres cosas
 * que la otra guarda no cubria:
 *
 *   1. comprueba tambien la URL de la APP, no solo la de la API;
 *   2. vigila las CUATRO variables con que el navegador elige backend;
 *   3. corta al cargar la configuracion, antes de que exista un runner.
 *
 * La escapatoria es la que ya estaba documentada y probada:
 * la lista explicita y la comprobacion del entorno.
 *
 * -- Y por que se leen los archivos `.env`, y no solo `process.env` ---------
 *
 * Porque el caso peligroso de verdad no pasa por la linea de comandos: pasa
 * por `.env.local`, que es donde vive `NEXT_PUBLIC_BASE_URL` y que esta fuera
 * de git. Ese archivo lo lee NEXT, en el proceso hijo que Playwright levanta,
 * asi que la configuracion de Playwright nunca ve esas variables. El lector
 * esta en `lib/backend-de-pruebas.ts` (`valorEfectivo`) para que las dos
 * guardas miren exactamente lo mismo.
 */

import { MODOS_NEXT_E2E, sePuedeProbarContra, valorEfectivo } from '../lib/backend-de-pruebas'

/** Las variables con las que el navegador decide a que API le habla. */
export const CLAVES_DE_API = [
  'NEXT_PUBLIC_BASE_URL',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_BACKEND_URL',
  'NEXT_PUBLIC_LOCAL_URL',
]

/** Comprueba la app y la API. Lanza con el motivo si alguna no es local. */
export function exigirQueTodoSeaLocal(baseDeLaApp: string, raiz: string = process.cwd()): void {
  const fuera: string[] = []

  if (!sePuedeProbarContra(baseDeLaApp).permitido) {
    fuera.push(`  - la app (E2E_BASE_URL / E2E_PUERTO): ${baseDeLaApp}`)
  }

  for (const clave of CLAVES_DE_API) {
    for (const modo of MODOS_NEXT_E2E) {
      const encontrado = valorEfectivo(clave, raiz, modo)
      if (!encontrado || sePuedeProbarContra(encontrado.valor).permitido) continue
      const linea = `  - la API (${clave}, en ${encontrado.donde}): ${encontrado.valor}`
      if (!fuera.includes(linea)) fuera.push(linea)
    }
  }

  if (!fuera.length) return

  throw new Error(
    [
      '',
      'Las pruebas E2E no arrancan: hay URLs que no estan autorizadas.',
      '',
      ...fuera,
      '',
      'Estas pruebas registran pagos, cierran rutas y recolectan dinero',
      'contra la API de verdad. Apuntadas a produccion escribirian en la',
      'base de la financiera.',
      '',
      'Levanta el backend en local (puerto 3001) y pon NEXT_PUBLIC_BASE_URL',
      'ahi en .env.local. Un servidor de pruebas propio se añade a mano en',
      'E2E_DESTINOS_AUTORIZADOS, y ademas tiene que arrancar con',
      'CREDISUR_ENTORNO=pruebas para que /health lo confirme.',
      '',
    ].join(String.fromCharCode(10)),
  )
}
