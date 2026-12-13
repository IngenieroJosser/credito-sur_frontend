import { fireEvent, render, screen } from '@testing-library/react'
import CompartirRuta from '@/components/dashboards/shared/CompartirRuta'
import { leerFiltrosDeCredito } from '@/hooks/use-filtros-de-credito'

describe('Ruta provisional', () => {
  const texto = '*Ruta provisional*\n1. Ana\n2. Luis'
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  afterEach(() => {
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
