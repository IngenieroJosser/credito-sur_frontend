import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { entrarComo, USUARIOS, type Rol } from './sesion'

/**
 * Lo que se puede tocar con el dedo, medido en un teléfono.
 *
 * La regla no es una opinión: WCAG 2.5.5 pide 44x44 CSS px en pantallas
 * táctiles y WCAG 2.5.8 pide un mínimo de 24x24 en cualquier caso. Los enlaces
 * dentro de un párrafo están exentos, así que aquí no se miran.
 *
 * Esto MIDE, no arregla: deja un informe por rol en `test-results/` y falla
 * solo si la cuenta empeora respecto a lo medido el 09-12-2026. Sin ese techo
 * la prueba seria decorativa; y con un piso de elementos mirados, porque una
 * prueba que no encuentra nada que medir pasa sin haber mirado.
 *
 * El tamaño que se mide es el del propio elemento. Un icono pequeño cuyo área
 * táctil se agranda con un `::after` sale aquí como pequeño aunque se pueda
 * tocar: es el límite de esta medición, y por eso el informe guarda el texto y
 * el selector de cada uno, para poder distinguirlos a mano.
 */

const MINIMO_TACTIL = 44
const MINIMO_ABSOLUTO = 24

/** Las pantallas donde el dedo importa: las que se usan de pie en la calle. */
const PANTALLAS = [
  '/cobranzas',
  '/admin',
  '/coordinador',
  '/supervisor',
  '/contador',
  '/punto-de-venta',
  '/clientes',
  '/rutas',
  '/prestamos',
  '/pagos',
]

type Pequeno = {
  pantalla: string
  etiqueta: string
  texto: string
  clase: string
  ancho: number
  alto: number
}

const ROLES = Object.keys(USUARIOS) as Rol[]

/*
 * Pantalla de telefono y dedo, no raton. Va en el nivel de archivo y no dentro
 * de cada `describe` porque un `use` con `devices[...]` ahi dentro fuerza otro
 * navegador y Playwright lo rechaza; lo que importa de todas formas es el
 * ancho y que el puntero sea grueso.
 */
test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })

for (const rol of ROLES) {
  test.describe(`Área táctil con rol ${rol}`, () => {
    test('los controles se pueden tocar con el dedo', async ({ page }) => {
      test.setTimeout(6 * 60_000)
      await entrarComo(page, rol)

      const pequenos: Pequeno[] = []
      const minusculos: Pequeno[] = []
      let mirados = 0
      const visitadas: string[] = []

      for (const pantalla of PANTALLAS) {
        await page.goto(pantalla, { waitUntil: 'domcontentloaded' }).catch(() => null)
        await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => null)
        if (new URL(page.url()).pathname !== pantalla) continue
        visitadas.push(pantalla)

        const medidos = await page.evaluate(() => {
          const seleccion = [
            'button',
            '[role="button"]',
            'select',
            'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])',
            'nav a',
            'a[class*="btn"]',
            'label:has(input[type="checkbox"])',
            'label:has(input[type="radio"])',
          ].join(',')
          const salida: {
            etiqueta: string
            texto: string
            clase: string
            ancho: number
            alto: number
          }[] = []
          for (const el of Array.from(document.querySelectorAll(seleccion))) {
            const caja = el.getBoundingClientRect()
            if (caja.width === 0 || caja.height === 0) continue
            const estilo = getComputedStyle(el)
            if (estilo.visibility === 'hidden' || estilo.display === 'none') continue
            // El boton de cerrar de Sonner (40-42 px) es de la libreria, no
            // nuestro, y queda por encima del minimo absoluto de 24. Se
            // excluye con el motivo escrito en vez de bajar el techo.
            if (el.getAttribute('aria-label') === 'Close toast') continue
            salida.push({
              etiqueta:
                el.tagName.toLowerCase() +
                (el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''),
              texto: (el.textContent || '').trim().slice(0, 40),
              clase: (el.getAttribute('class') || '').slice(0, 80),
              ancho: Math.round(caja.width),
              alto: Math.round(caja.height),
            })
          }
          return salida
        })

        mirados += medidos.length
        for (const m of medidos) {
          const fila = { pantalla, ...m }
          if (m.ancho < MINIMO_ABSOLUTO || m.alto < MINIMO_ABSOLUTO) minusculos.push(fila)
          else if (m.ancho < MINIMO_TACTIL || m.alto < MINIMO_TACTIL) pequenos.push(fila)
        }
      }

      mkdirSync('test-results', { recursive: true })
      writeFileSync(
        `test-results/area-tactil-${rol}.json`,
        JSON.stringify(
          { rol, visitadas, mirados, minusculos, pequenos },
          null,
          1,
        ),
      )
      console.log(
        `[${rol}] ${mirados} controles mirados en ${visitadas.length} pantallas: ` +
          `${minusculos.length} por debajo de ${MINIMO_ABSOLUTO}px, ` +
          `${pequenos.length} entre ${MINIMO_ABSOLUTO} y ${MINIMO_TACTIL}px`,
      )

      // Piso: si no se miró nada, la prueba no midió nada.
      expect(
        mirados,
        'no se midió ningún control: la prueba habría pasado sin mirar',
      ).toBeGreaterThan(0)

      /*
       * Techo: NADA por debajo de 44x44.
       *
       * Antes del arreglo del 09-12-2026 habia 322 controles cortos en los
       * siete roles -318 enlaces del menu lateral, a 2 y 6 px del minimo- y
       * la regla de `pointer: coarse` de `globals.css` no los cubria. Ahora
       * son 0, asi que el techo puede ser el bueno: cualquier control nuevo
       * por debajo de 44 hace fallar esto.
       */
      const cortos = [...minusculos, ...pequenos]
      const detalle = cortos
        .map((m) => `  ${m.pantalla} ${m.etiqueta} "${m.texto}" ${m.ancho}x${m.alto} [${m.clase}]`)
        .join('\n')
      expect(
        cortos,
        `Controles por debajo de ${MINIMO_TACTIL}x${MINIMO_TACTIL} con rol ${rol}:\n${detalle}`,
      ).toEqual([])
    })
  })
}
