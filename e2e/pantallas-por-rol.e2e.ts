import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { PANTALLAS_ESTATICAS } from './pantallas.generado'
import {
  entrarComo,
  marcaDeError,
  textoSospechoso,
  USUARIOS,
  vigilar,
  type Hallazgo,
  type Rol,
} from './sesion'

/**
 * Las 112 pantallas del sistema, visitadas con cada uno de los siete roles.
 *
 * Qué comprueba cada visita, y por qué cada cosa:
 *
 *  - Que el servidor NO devuelva 5xx. Una pantalla que no compila da 500, y el síntoma en
 *    el navegador —un título vacío— no se parece en nada a la causa. Pasó de verdad: un
 *    byte no UTF-8 en `lib/rutas-core.ts` tumbaba la app entera.
 *  - Que no salga la pantalla de error de Next.
 *  - Que no haya excepciones sin capturar ni errores de consola. En esta app un
 *    "undefined is not a function" es el síntoma de leer un campo con el nombre que el
 *    endpoint no manda.
 *  - Que no se pinte `NaN`, `undefined` ni `[object Object]`. Es el error más repetido del
 *    sistema: la pantalla lee el campo del OTRO endpoint y un `|| 0` lo absorbe… o no.
 *
 * Lo que NO comprueba, y se dice para no prometer de más: que cada pantalla muestre la
 * cifra correcta. Eso pide saber qué espera cada una, y va en pruebas de su propio flujo.
 * Esto es la red que atrapa que algo se rompió al entrar.
 *
 * Una pantalla a la que el rol no tiene acceso se considera CORRECTA si redirige o avisa:
 * lo que se exige es que no reviente. El informe dice cuál hizo cada cosa.
 */

const ROLES = Object.keys(USUARIOS) as Rol[]

/** Pantallas que se saltan, con el motivo escrito. */
const EXCLUIDAS = new Map<string, string>([
  ['/test', 'pantalla de pruebas del propio desarrollo, no es del sistema'],
  ['/logout', 'cierra la sesión y deja al resto del recorrido sin ella'],
])

for (const rol of ROLES) {
  test.describe(`Pantallas con rol ${rol}`, () => {
    test(`las ${PANTALLAS_ESTATICAS.length} pantallas cargan sin romperse`, async ({
      page,
    }) => {
      test.setTimeout(20 * 60_000)

      await entrarComo(page, rol)

      const hallazgos: Hallazgo[] = []
      const recorrido = vigilar(page, 'global')
      let limitados = 0
      const limitadosPorEndpoint = new Map<string, number>()
      const indicios: string[] = []
      /*
       * Cuántas peticiones hace cada pantalla, por endpoint.
       *
       * Hace falta para poder hablar de peticiones redundantes con cifras: el
       * recuento de 429 dice que el limitador cortó, no CUÁNTAS veces se pidió
       * lo mismo. Se agrupa por «método + ruta», con los ids sustituidos por
       * `:id`, porque lo que interesa es el endpoint, no el registro.
       */
      const peticionesPorEndpoint = new Map<string, number>()
      const peticionesPorPantalla = new Map<string, number>()
      let pantallaEnCurso = '(login)'
      const PATRON_ID =
        /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi
      page.on('request', (r) => {
        const url = new URL(r.url())
        if (!url.pathname.includes('/api-credisur/')) return
        const endpoint = `${r.method()} ${url.pathname.replace(PATRON_ID, '/:id')}`
        peticionesPorEndpoint.set(endpoint, (peticionesPorEndpoint.get(endpoint) ?? 0) + 1)
        peticionesPorPantalla.set(
          pantallaEnCurso,
          (peticionesPorPantalla.get(pantallaEnCurso) ?? 0) + 1,
        )
      })
      page.on('response', (r) => {
        if (r.status() !== 429) return

        limitados += 1
        const url = new URL(r.url())
        const endpoint = `${r.request().method()} ${url.pathname}`
        limitadosPorEndpoint.set(endpoint, (limitadosPorEndpoint.get(endpoint) ?? 0) + 1)
      })
      const resumen: Array<{ pantalla: string; estado: string }> = []

      for (const pantalla of PANTALLAS_ESTATICAS) {
        if (EXCLUIDAS.has(pantalla)) continue

        const antes = recorrido.length
        pantallaEnCurso = pantalla
        let codigo = 0
        try {
          const respuesta = await page.goto(pantalla, {
            waitUntil: 'domcontentloaded',
          })
          codigo = respuesta?.status() ?? 0
        } catch (error) {
          hallazgos.push({
            pantalla,
            tipo: 'navegacion',
            detalle: String((error as Error).message).slice(0, 200),
          })
          continue
        }

        // Da tiempo a que el primer render pida sus datos y pinte.
        await page.waitForTimeout(600)

        if (codigo >= 500) {
          hallazgos.push({ pantalla, tipo: `http ${codigo}`, detalle: 'el servidor falló' })
        }

        // El portal de Next se monta en desarrollo para su propio indicador, asi que por si
        // solo no es un fallo: se anota como indicio y no tumba la prueba.
        const marca = await marcaDeError(page)
        if (marca && !marca.includes('solo indicio')) {
          hallazgos.push({ pantalla, tipo: 'pantalla de error', detalle: marca })
        } else if (marca) {
          indicios.push(`${pantalla}: ${marca}`)
        }

        for (const problema of await textoSospechoso(page)) {
          hallazgos.push({ pantalla, tipo: 'texto', detalle: problema })
        }

        // Los errores que la vigilancia global capturó durante ESTA pantalla.
        for (const h of recorrido.slice(antes)) {
          hallazgos.push({ ...h, pantalla })
        }

        const url = new URL(page.url())
        resumen.push({
          pantalla,
          estado:
            url.pathname === pantalla
              ? 'cargó'
              : `redirigió a ${url.pathname}`,
        })
      }

      // El informe sale siempre, pase o falle: es lo que deja ver qué pantallas
      // redirigen por permisos y cuáles se atendieron de verdad.
      const cargaron = resumen.filter((r) => r.estado === 'cargó').length
      const totalPeticiones = [...peticionesPorEndpoint.values()].reduce((a, b) => a + b, 0)
      console.log(
        `[${rol}] ${cargaron} pantallas cargaron, ${resumen.length - cargaron} redirigieron, ` +
          `${totalPeticiones} peticiones al API, ${limitados} respuestas 429`,
      )
      const masPedidos = [...peticionesPorEndpoint.entries()]
        .map(([endpoint, cantidad]) => ({ endpoint, cantidad }))
        .sort((a, b) => b.cantidad - a.cantidad || a.endpoint.localeCompare(b.endpoint))
      for (const pedido of masPedidos.slice(0, 12)) {
        console.log(`  # ${pedido.endpoint}: ${pedido.cantidad} peticiones`)
      }
      const endpointsLimitados = [...limitadosPorEndpoint.entries()]
        .map(([endpoint, cantidad]) => ({ endpoint, cantidad }))
        .sort((a, b) => b.cantidad - a.cantidad || a.endpoint.localeCompare(b.endpoint))
      for (const limitado of endpointsLimitados) {
        console.log(`  ! ${limitado.endpoint}: ${limitado.cantidad} respuestas 429`)
      }
      for (const r of resumen.filter((x) => x.estado !== 'cargó')) {
        console.log(`  · ${r.pantalla} → ${r.estado}`)
      }

      // El detalle completo va a un archivo: en consola solo cabe el resumen, y el
      // informe entero es lo que sirve para arreglar.
      mkdirSync('test-results', { recursive: true })
      writeFileSync(
        `test-results/hallazgos-${rol}.json`,
        JSON.stringify(
          {
            rol,
            resumen,
            hallazgos,
            indicios,
            endpointsLimitados,
            totalPeticiones,
            peticionesPorEndpoint: masPedidos,
            peticionesPorPantalla: [...peticionesPorPantalla.entries()]
              .map(([pantalla, cantidad]) => ({ pantalla, cantidad }))
              .sort((a, b) => b.cantidad - a.cantidad),
          },
          null,
          1,
        ),
      )

      const texto = hallazgos
        .map((h) => `  ${h.pantalla} [${h.tipo}] ${h.detalle}`)
        .join('\n')
      expect(hallazgos, `Problemas con rol ${rol}:\n${texto}`).toEqual([])
    })
  })
}
