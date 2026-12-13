import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import CompartirRuta from '@/components/dashboards/shared/CompartirRuta'
import { leerFiltrosDeCredito } from '@/hooks/use-filtros-de-credito'

describe('Ruta provisional', () => {
  const texto = '*Ruta provisional*\n1. Ana\n2. Luis'
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const share = Object.getOwnPropertyDescriptor(navigator, 'share')
  afterEach(() => {
    if (share) Object.defineProperty(navigator, 'share', share)
    else Reflect.deleteProperty(navigator, 'share')
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('copia sin cambiar el orden y no anuncia éxito después de editar', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const { rerender } = render(<CompartirRuta texto={texto} />)
    fireEvent.click(screen.getByRole('button', { name: 'Copiar ruta' }))
    expect(await screen.findByText('Copiada')).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(texto)
    rerender(<CompartirRuta texto="Otra ruta" />)
    expect(screen.queryByText('Copiada')).toBeNull()
  })

  it('bloquea el segundo toque y no anuncia una copia si se reordenó durante el envío', async () => {
    let completar!: () => void
    const writeText = jest.fn(() => new Promise<void>(resolve => { completar = resolve }))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    Object.defineProperty(navigator, 'share', { configurable: true, value: jest.fn() })
    const { rerender } = render(<CompartirRuta texto={texto} />)
    const copiar = screen.getByRole('button', { name: 'Copiar ruta' })
    fireEvent.click(copiar)
    fireEvent.click(copiar)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Compartir' })).toHaveProperty('disabled', true)
    rerender(<CompartirRuta texto="Otro orden" />)
    completar()
    await waitFor(() => expect(copiar).toHaveProperty('disabled', false))
    expect(screen.queryByText('Copiada')).toBeNull()
  })

  it('si falta permiso permite copiar manualmente y no muestra un éxito falso', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
    render(<CompartirRuta texto={texto} />)
    fireEvent.click(screen.getByRole('button', { name: 'Copiar ruta' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('textbox')).toHaveProperty('value', texto)
    expect(screen.queryByText('Copiada')).toBeNull()
  })
})

it('restaura la selección de créditos sin aceptar estados, rutas ni páginas inválidas', () => {
  expect(leerFiltrosDeCredito(new URLSearchParams('estado=EN_MORA&frecuencia=SEMANAL&ruta=sin-ruta&pagina=3')))
    .toEqual({ estado: 'EN_MORA', frecuencia: 'SEMANAL', ruta: 'sin-ruta', pagina: 3 })
  expect(leerFiltrosDeCredito(new URLSearchParams('estado=X&frecuencia=A&ruta=invalida&pagina=-9')))
    .toEqual({ estado: 'todos', frecuencia: 'todos', ruta: 'todas', pagina: 1 })
})
