import { act, fireEvent, render, screen } from '@testing-library/react'
import Tooltip from '@/components/ui/Tooltip'

/**
 * jsdom no implementa `PointerEvent`: `fireEvent.pointerOver(el, {pointerType})`
 * crea un evento sin la propiedad. Aqui se despacha el evento nativo con
 * `pointerType` definido, que es lo que el navegador real siempre trae.
 */
function dispararPuntero(
  elemento: Element,
  tipo: 'pointerover' | 'pointerout' | 'pointerdown',
  pointerType: 'mouse' | 'touch' | 'pen',
) {
  const evento = new Event(tipo, { bubbles: true })
  Object.defineProperty(evento, 'pointerType', { value: pointerType })
  fireEvent(elemento, evento)
}

/**
 * Lo que tiene que cumplir la ayuda de un control.
 *
 * Se prueba el comportamiento, no el aspecto: que aparezca por los tres
 * caminos que la gente usa de verdad (ratón, teclado y dedo), que se enlace
 * con el control para que un lector de pantalla la lea, y que no estorbe
 * cuando no hay nada que explicar.
 */
describe('Tooltip', () => {
  it('no se muestra hasta que hace falta', () => {
    render(
      <Tooltip texto="Cerrar">
        <button>X</button>
      </Tooltip>,
    )
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('aparece al pasar el raton y se va al salir', () => {
    render(
      <Tooltip texto="Eliminar">
        <button>borrar</button>
      </Tooltip>,
    )
    const boton = screen.getByRole('button')

    dispararPuntero(boton, 'pointerover', 'mouse')
    expect(screen.getByRole('tooltip')).toHaveTextContent('Eliminar')

    dispararPuntero(boton, 'pointerout', 'mouse')
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('aparece al enfocar con el teclado', () => {
    render(
      <Tooltip texto="Ver detalle">
        <button>ojo</button>
      </Tooltip>,
    )
    act(() => screen.getByRole('button').focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent('Ver detalle')
  })

  it('se cierra con Escape', () => {
    render(
      <Tooltip texto="Actualizar">
        <button>refrescar</button>
      </Tooltip>,
    )
    act(() => screen.getByRole('button').focus())
    expect(screen.getByRole('tooltip')).not.toBeNull()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('con el dedo NUNCA sale la ayuda: ni al roce ni al mantener pulsado', () => {
    jest.useFakeTimers()
    const alPulsar = jest.fn()
    try {
      render(
        <Tooltip texto="Llamar">
          <button onClick={alPulsar}>telefono</button>
        </Tooltip>,
      )
      const boton = screen.getByRole('button')

      // El pointerenter del toque llega con pointerType 'touch': no abre.
      dispararPuntero(boton, 'pointerover', 'touch')
      dispararPuntero(boton, 'pointerdown', 'touch')
      fireEvent.touchStart(boton)
      act(() => {
        jest.advanceTimersByTime(2000)
      })
      expect(screen.queryByRole('tooltip')).toBeNull()

      // Y el click del tap ejecuta la acción del botón, sin tragarse.
      fireEvent.click(boton)
      expect(alPulsar).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('tooltip')).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  /**
   * El foco que llega pegado a una pulsación es de compatibilidad del
   * navegador, no de teclado: no debe abrir la ayuda. Pasada la ventana de
   * ~1 s, el foco de Tab sí cuenta como teclado y la abre.
   */
  function probarFocoTrasPulsacion(pointerType: 'mouse' | 'touch', texto: string) {
    jest.useFakeTimers()
    try {
      render(
        <Tooltip texto={texto}>
          <button>x</button>
        </Tooltip>,
      )
      const boton = screen.getByRole('button')

      dispararPuntero(boton, 'pointerdown', pointerType)
      act(() => boton.focus())
      expect(screen.queryByRole('tooltip')).toBeNull()
      act(() => boton.blur())

      act(() => {
        jest.advanceTimersByTime(1200)
      })
      act(() => boton.focus())
      expect(screen.getByRole('tooltip')).toHaveTextContent(texto)
    } finally {
      jest.useRealTimers()
    }
  }

  it('el foco que sigue a un toque no abre la ayuda; el del teclado si', () => {
    probarFocoTrasPulsacion('touch', 'Ver detalle')
  })

  it('el foco que sigue a un clic de mouse tampoco abre la ayuda', () => {
    // El modal que se abre con un click le mueve el foco a su primera X:
    // ese foco es programatico, no de teclado, y no debe mostrar «Cerrar».
    probarFocoTrasPulsacion('mouse', 'Cerrar')
  })

  it('en un aparato de dedo el pointerenter no abre aunque diga mouse', () => {
    // El modo «sitio de escritorio» del navegador reporta el toque como
    // pointerType 'mouse': en un dispositivo con puntero grueso no hay hover
    // de verdad y la ayuda solo puede salir por teclado.
    const original = window.matchMedia
    window.matchMedia = jest.fn().mockImplementation((consulta: string) => ({
      matches: consulta === '(pointer: coarse)',
      media: consulta,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))
    try {
      render(
        <Tooltip texto="Cerrar">
          <button>x</button>
        </Tooltip>,
      )
      const boton = screen.getByRole('button')

      dispararPuntero(boton, 'pointerover', 'mouse')
      expect(screen.queryByRole('tooltip')).toBeNull()

      // El teclado sigue funcionando: el Tab no es un puntero.
      act(() => boton.focus())
      expect(screen.getByRole('tooltip')).toHaveTextContent('Cerrar')
    } finally {
      window.matchMedia = original
    }
  })

  it('oculta la ayuda al pulsar un control que ya tenía el puntero encima', () => {
    render(<Tooltip texto="Ver detalle"><button>Ver</button></Tooltip>)
    const boton = screen.getByRole('button')
    dispararPuntero(boton, 'pointerover', 'mouse')
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    dispararPuntero(boton, 'pointerdown', 'mouse')
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('queda enlazado con el control para el lector de pantalla', () => {
    render(
      <Tooltip texto="Guardar">
        <button aria-label="Guardar cambios">disco</button>
      </Tooltip>,
    )
    const boton = screen.getByRole('button')
    expect(boton).not.toHaveAttribute('aria-describedby')

    act(() => boton.focus())
    const tooltip = screen.getByRole('tooltip')
    expect(boton.getAttribute('aria-describedby')).toBe(tooltip.id)
  })

  it('sin texto deja el control intacto y no envuelve nada', () => {
    render(
      <Tooltip texto="">
        <button>solo</button>
      </Tooltip>,
    )
    fireEvent.pointerOver(screen.getByRole('button'), { pointerType: 'mouse' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('no se lleva por delante el onClick del control', () => {
    const alPulsar = jest.fn()
    render(
      <Tooltip texto="Confirmar">
        <button onClick={alPulsar}>ok</button>
      </Tooltip>,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(alPulsar).toHaveBeenCalledTimes(1)
  })

  it('no se lleva por delante un onPointerEnter propio del control', () => {
    const alEntrar = jest.fn()
    render(
      <Tooltip texto="Confirmar">
        <button onPointerEnter={alEntrar}>ok</button>
      </Tooltip>,
    )
    dispararPuntero(screen.getByRole('button'), 'pointerover', 'mouse')
    expect(alEntrar).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('tooltip')).not.toBeNull()
  })
})
