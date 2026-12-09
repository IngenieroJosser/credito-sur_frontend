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

/** El mismo cálculo que `area-tactil-del-cobrador`, aplicado a clases ya resueltas. */
function altoDeclarado(clases: string): number | null {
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
   * ── Lo que esta prueba encontro, y que la centinela de texto no veia ──────
   *
   * Diez botones de la pantalla del cobrador declaran MENOS de 44 px:
   *
   *   HOY / SEM / MES / AÑO      36 px   `RutaKpiSection.tsx:31`
   *   Crear Credito              32 px   `FloatingActionMenu.tsx:133`
   *   Nuevo Cliente              32 px   idem
   *   Registrar abono            32 px   idem
   *   Registrar pago             32 px   idem
   *   Pedir Base                 32 px   idem
   *   Gastos                     32 px   idem
   *
   * Dos de ellos -«Registrar pago» y «Registrar abono»- mueven dinero.
   *
   * La centinela de texto no los ve porque vive en otros archivos:
   * `RutaKpiSection.tsx` y `FloatingActionMenu.tsx` no estan en su lista de
   * zonas, que solo cubre `VistaCobrador.tsx`, `CobradorElements.tsx` y
   * `components/cobranza`. Medir sobre el DOM los encuentra sin tener que
   * acertar la lista de archivos, que es exactamente para lo que se escribio
   * esta prueba.
   *
   * No se agrandan aqui: son componentes compartidos con otras pantallas y
   * cambiarlos mueve el diseño de todas. Se fija la lista, con sus altos, para
   * que un onceavo haga fallar la prueba y arreglar uno obligue a bajarla.
   */
  it('los botones por debajo de 44 px son los diez conocidos, ni uno mas', () => {
    const pequenos = [...document.querySelectorAll('button')]
      .map((boton) => ({
        rotulo: rotulo(boton as HTMLButtonElement),
        alto: altoDeclarado((boton as HTMLButtonElement).className),
      }))
      .filter(({ alto }) => alto !== null && alto < MINIMO)

    expect(pequenos).toEqual([
      { rotulo: 'HOY', alto: 36 },
      { rotulo: 'SEM', alto: 36 },
      { rotulo: 'MES', alto: 36 },
      { rotulo: 'AÑO', alto: 36 },
      { rotulo: 'Crear Crédito', alto: 32 },
      { rotulo: 'Nuevo Cliente', alto: 32 },
      { rotulo: 'Registrar abono', alto: 32 },
      { rotulo: 'Registrar pago', alto: 32 },
      { rotulo: 'Pedir Base', alto: 32 },
      { rotulo: 'Gastos', alto: 32 },
    ])
  })

  it('los cuatro botones de la fila del cliente llegan a 44 px', () => {
    for (const texto of ['Pago', 'Abono', 'Estado', 'Repro.']) {
      const boton = screen.getByText(texto).closest('button') as HTMLButtonElement
      expect(altoDeclarado(boton.className)).toBeGreaterThanOrEqual(MINIMO)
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
      (boton) => altoDeclarado((boton as HTMLButtonElement).className) !== null,
    )
    expect(conAltoCalculable.length).toBeGreaterThanOrEqual(15)
  })
})
