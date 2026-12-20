import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { SelectorConBusqueda } from '@/components/ui/SelectorConBusqueda'

const OPCIONES = [
  { value: 'c1', label: 'Juan Pérez', detalle: '1020304050 · 3001234567' },
  { value: 'c2', label: 'María Gómez', detalle: '1099887766 · 3017654321' },
]

function Ejemplo({ alEscribir }: { alEscribir?: (t: string) => void }) {
  const [valor, setValor] = useState('')
  return (
    <SelectorConBusqueda
      value={valor}
      onChange={setValor}
      etiqueta="Cliente"
      opciones={OPCIONES}
      alEscribir={alEscribir}
    />
  )
}

test('sin búsqueda remota filtra localmente por etiqueta y detalle', () => {
  render(<Ejemplo />)
  const campo = screen.getByRole('combobox') as HTMLInputElement
  fireEvent.focus(campo)
  fireEvent.change(campo, { target: { value: '1020304050' } })
  const opciones = screen.getAllByRole('option')
  expect(opciones).toHaveLength(1)
  expect(opciones[0].textContent).toContain('Juan Pérez')
})

test('con alEscribir no refiltra: el servidor ya buscó y la etiqueta no coincide', () => {
  const alEscribir = jest.fn()
  render(<Ejemplo alEscribir={alEscribir} />)
  const campo = screen.getByRole('combobox') as HTMLInputElement
  fireEvent.focus(campo)
  // El servidor devolvió a Juan porque su DNI coincide; la etiqueta no.
  fireEvent.change(campo, { target: { value: '1020304050' } })
  expect(alEscribir).toHaveBeenCalledWith('1020304050')
  const opciones = screen.getAllByRole('option')
  expect(opciones.map((o) => o.textContent)).toEqual(
    expect.arrayContaining([expect.stringContaining('Juan Pérez'), expect.stringContaining('María Gómez')]),
  )
})

test('al elegir se avisa con cadena vacía para restaurar la lista base', () => {
  const alEscribir = jest.fn()
  render(<Ejemplo alEscribir={alEscribir} />)
  const campo = screen.getByRole('combobox') as HTMLInputElement
  fireEvent.focus(campo)
  fireEvent.change(campo, { target: { value: 'maria' } })
  const opcion = screen.getByRole('option', { name: /María Gómez/ })
  fireEvent.mouseDown(opcion)
  fireEvent.click(opcion)
  expect(campo.value).toBe('María Gómez')
  expect(alEscribir).toHaveBeenLastCalledWith('')
})
