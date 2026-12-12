import { screen, waitFor } from '@testing-library/react'
import {
  jornadaActivada,
  jornadaConObligaciones,
  limpiar,
  montar,
  obligacion,
  sesionDeCobrador,
} from './arnes'

/**
 * El área táctil, comprobada sobre lo que se RENDERIZA.
 *
 * ── Por qué existe, además de la centinela de texto ─────────────────────────
 *
 * `__tests__/area-tactil-del-cobrador.test.ts` busca `<button` en el CÓDIGO de
 * la pantalla y calcula el alto de sus clases. Es útil y se queda, pero tiene
 * dos huecos que el propio archivo documenta: no ve un alto que venga de una
 * variable o de un `cn()` con condiciones, y deja de ver un botón en cuanto el
 * marcado se muda de archivo —que es justo lo que pasa al reorganizar—.
 *
 * Esta prueba mide lo mismo sobre el DOM que el cobrador recibe: recorre los
 * botones que de verdad hay en pantalla, con las clases ya resueltas, y vengan
 * del archivo que vengan. Es la versión de comportamiento de la misma garantía.
 *
 * ── El límite, igual que en la otra ─────────────────────────────────────────
 *
 * jsdom no hace diseño: no hay alto de verdad que medir. Lo que se comprueba es
 * el alto DECLARADO, con el mismo cálculo de la centinela de texto. Un alto que
 * saliera de una hoja de estilos externa no se vería aquí tampoco.
 */

/** Tailwind: cada unidad son 4 px. */
const PASO = 4
const MINIMO = 44

/**
 * El alto declarado de un boton, con las clases ya resueltas.
 *
 * ── Tres cosas que el calculo de la centinela de texto no tenia ────────────
 *
 * 1. **El area extendida con `::after`.** La guia de Chrome para no agrandar un
 *    control pequeño es extender su zona sensible con un pseudoelemento. Un
 *    `after:h-11` es area tactil de 44 px aunque el boton se vea de 32.
 * 2. **El hijo de alto fijo.** Un boton con `py-1.5` que contiene un circulo
 *    `h-11` mide 44 + 6 + 6 = 56 px, no 32: su contenido no es texto. Estimar
 *    el contenido por el tamaño de la fuente da un numero que no existe.
 * 3. **`min-h` gana siempre**, venga en pixeles o en unidades.
 *
 * El punto 2 es el que hizo falta medir: de los «diez botones por debajo de
 * 44 px» que esta prueba fijaba, SEIS -los del menu de acciones- eran un falso
 * positivo del calculo, no un defecto del producto. Ver el comentario de la
 * prueba del inventario.
 */
function altoDeclarado(clases: string): number | null {
  /* 1. Area extendida a mano con un pseudoelemento. */
  const extendida = /after:h-\[(\d+)px\]/.exec(clases)
  if (extendida) return Math.max(Number(extendida[1]), altoPropio(clases) ?? 0)
  if (/after:h-11(?![\w-])/.test(clases)) return Math.max(MINIMO, altoPropio(clases) ?? 0)

  return altoPropio(clases)
}

/**
 * Las clases que se aplican SIEMPRE.
 *
 * Una clase con variante -`after:h-11`, `sm:py-3`, `hover:h-12`- no describe el
 * alto normal del boton, y colarlas aqui fue un error medido: `after:h-11`
 * encajaba en la expresion de `h-11` y hacia que un boton de 32 px se
 * declarara de 44.
 */
function clasesSinVariante(clases: unknown): string {
  /*
   * `className` no siempre es una cadena: en un `<svg>` es un
   * `SVGAnimatedString`, y los iconos de los botones son SVG. Se leyo el
   * atributo, que si lo es siempre.
   */
  return String(typeof clases === 'string' ? clases : '')
    .split(/\s+/)
    .filter((clase) => !clase.includes(':'))
    .join(' ')
}

/** El alto que declaran las clases del propio boton, sin contar sus hijos. */
function altoPropio(todas: string): number | null {
  const clases = clasesSinVariante(todas)
  const unidades = (valor: string) => Number(valor) * PASO

  const enPixeles = /min-h-\[(\d+)px\]/.exec(clases)
  if (enPixeles) return Number(enPixeles[1])
  if (/(?<![\w-])min-h-11(?![\w-])/.test(clases)) return MINIMO

  const altoEnPixeles = /(?<![\w-])h-\[(\d+)px\]/.exec(clases)
  if (altoEnPixeles) return Number(altoEnPixeles[1])
  const explicito = /(?<![\w-])h-(\d+(?:\.\d+)?)(?![\w-])/.exec(clases)
  if (explicito) return unidades(explicito[1])

  const vertical =
    /(?<![\w-])py-(\d+(?:\.\d+)?)(?![\w-])/.exec(clases) ??
    /(?<![\w-])p-(\d+(?:\.\d+)?)(?![\w-])/.exec(clases)
  if (!vertical) return null

  const texto = /text-\[(\d+)px\]/.exec(clases)
  const contenido = texto ? Number(texto[1]) + 5 : 20
  return unidades(vertical[1]) * 2 + contenido
}

/**
 * El alto fijo mas alto que declara algun descendiente del boton.
 *
 * Un boton en `flex items-center` no puede ser mas bajo que su hijo mas alto,
 * asi que el contenido no se estima por el texto cuando hay un alto fijo
 * dentro.
 */
function altoDelContenidoFijo(boton: HTMLElement): number {
  let mayor = 0
  for (const hijo of boton.querySelectorAll<HTMLElement>('*')) {
    const clases = clasesSinVariante(hijo.getAttribute('class'))
    const enPixeles = /(?<![\w-])h-\[(\d+)px\]/.exec(clases)
    const enUnidades = /(?<![\w-])h-(\d+(?:\.\d+)?)(?![\w-])/.exec(clases)
    const alto = enPixeles
      ? Number(enPixeles[1])
      : enUnidades
        ? Number(enUnidades[1]) * PASO
        : 0
    if (alto > mayor) mayor = alto
  }
  return mayor
}

/** El alto real del boton: el suyo, o el de su contenido fijo mas el relleno. */
function altoEfectivo(boton: HTMLElement): number | null {
  const clases = clasesSinVariante(boton.className || '')
  const propio = altoDeclarado(boton.className || '')
  const contenido = altoDelContenidoFijo(boton)
  if (contenido === 0) return propio

  const vertical =
    /(?<![\w-])py-(\d+(?:\.\d+)?)(?![\w-])/.exec(clases) ??
    /(?<![\w-])p-(\d+(?:\.\d+)?)(?![\w-])/.exec(clases)
  const relleno = vertical ? Number(vertical[1]) * PASO * 2 : 0
  return Math.max(propio ?? 0, contenido + relleno)
}

function rotulo(boton: HTMLButtonElement) {
  return (boton.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30) || '(sin rótulo)'
}

describe('VistaCobrador: el área táctil de lo que se renderiza', () => {
  beforeEach(async () => {
    limpiar()
    sesionDeCobrador()
    jornadaConObligaciones([obligacion()])
    jornadaActivada()
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Completar jornada')).toBeInTheDocument())
  })

  /**
   * ── Lo que esta prueba fijaba, y lo que se midio al ir a arreglarlo ───────
   *
   * El inventario anterior eran DIEZ botones por debajo de 44 px:
   *
   *   HOY / SEM / MES / AÑO      36 px   `RutaKpiSection.tsx`
   *   Crear Credito              32 px   `FloatingActionMenu.tsx`
   *   Nuevo Cliente              32 px   idem
   *   Registrar abono            32 px   idem
   *   Registrar pago             32 px   idem
   *   Pedir Base                 32 px   idem
   *   Gastos                     32 px   idem
   *
   * **Seis eran un falso positivo del calculo.** Los del menu de acciones son
   * `flex items-center` con `py-1.5` y dentro llevan un circulo de icono
   * `h-11 w-11`: un contenedor flex no puede ser mas bajo que su hijo, asi que
   * miden 44 + 6 + 6 = **56 px**, no 32. El calculo estimaba el contenido por
   * el tamaño de la fuente y ahi no hay texto que estimar. Agrandarlos habria
   * sido cambiar el diseño de un componente compartido para arreglar un
   * numero que solo existia en esta prueba.
   *
   * Los CUATRO del selector de periodo si lo eran: `py-2` + `text-xs` son
   * 32 px de verdad. Se arreglaron extendiendo el area con un `::after` de
   * 44 px -la receta de la guia de Chrome para no agrandar lo que se ve-,
   * porque `RutaKpiSection` lo montan cuatro pantallas y crecer de verdad
   * movia el diseño de todas.
   *
   * Queda el inventario en CERO. Un boton nuevo por debajo de 44 hace fallar
   * esta prueba.
   */
  it('no queda ningun boton por debajo de 44 px de area tactil', () => {
    const pequenos = [...document.querySelectorAll('button')]
      .map((boton) => ({
        rotulo: rotulo(boton as HTMLButtonElement),
        alto: altoEfectivo(boton as HTMLElement),
      }))
      .filter(({ alto }) => alto !== null && alto < MINIMO)

    expect(pequenos).toEqual([])
  })

  /**
   * Los seis del menu de acciones, con su alto real.
   *
   * Se fija aparte porque es el numero que se midio: si alguien les quitara el
   * circulo de icono o les cambiara el relleno, dejarian de llegar a 44 y la
   * prueba de arriba lo diria sin explicar por que. Esta lo explica.
   */
  it('los seis del menu de acciones llegan a 44 px por su contenido, no por su relleno', () => {
    const acciones = [...document.querySelectorAll<HTMLElement>('button[data-fab-action]')]
    expect(acciones).toHaveLength(6)
    for (const accion of acciones) {
      expect(altoDelContenidoFijo(accion)).toBe(MINIMO)
      expect(altoEfectivo(accion)).toBeGreaterThanOrEqual(MINIMO)
    }
  })

  /** Los cuatro del selector de periodo, con el area extendida. */
  it('los cuatro del selector de periodo tienen el area extendida a 44 px', () => {
    for (const texto of ['HOY', 'SEM', 'MES', 'AÑO']) {
      const boton = screen.getByText(texto).closest('button') as HTMLButtonElement
      expect(boton.className).toMatch(/after:h-11/)
      expect(altoEfectivo(boton)).toBeGreaterThanOrEqual(MINIMO)
      // Lo que se VE no crece: sigue siendo el boton de 32 px de antes.
      expect(altoPropio(boton.className)).toBeLessThan(MINIMO)
    }
  })

  it('los cuatro botones de la fila del cliente llegan a 44 px', () => {
    for (const texto of ['Pago', 'Abono', 'Estado', 'Repro.']) {
      const boton = screen.getByText(texto).closest('button') as HTMLButtonElement
      expect(altoEfectivo(boton)).toBeGreaterThanOrEqual(MINIMO)
    }
  })

  it('«Pago» y «Abono» no quedan pegados: entre los dos hay separación', () => {
    const pago = screen.getByText('Pago').closest('button') as HTMLButtonElement
    const contenedor = pago.parentElement as HTMLElement
    // La fila de acciones separa sus botones con `gap`; sin eso, dos botones de
    // 44 px que hacen cosas distintas se tocan y el dedo acierta al de al lado.
    expect(contenedor.className).toMatch(/gap-\d/)
  })

  /**
   * Piso medido: si la pantalla dejara de pintar botones -por un fallo de carga
   * o porque la prueba se queda mirando otra cosa-, las dos de arriba pasarían
   * sin haber comprobado nada.
   */
  it('se comprobaron botones de verdad, no una pantalla vacía', () => {
    const botones = [...document.querySelectorAll('button')]
    expect(botones.length).toBeGreaterThanOrEqual(20)
    const conAltoCalculable = botones.filter(
      (boton) => altoEfectivo(boton as HTMLElement) !== null,
    )
    expect(conAltoCalculable.length).toBeGreaterThanOrEqual(15)
  })
})
