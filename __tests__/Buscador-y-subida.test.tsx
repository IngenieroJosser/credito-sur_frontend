import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import type { AxiosProgressEvent } from 'axios'
import Buscador from '@/components/ui/Buscador'
import { ProgresoSubida } from '@/components/ui/ProgresoSubida'

function Ejemplo() {
  const [valor, cambiar] = useState('')
  return <Buscador etiqueta="Buscar cliente" valor={valor} cambiar={cambiar}
    opciones={['Encarnación Prado', 'Prado', 'Encarnación Prado', null]} />
}

test('resalta sin perder tildes, selecciona con teclado y permite borrar sin perder foco', () => {
  render(<Ejemplo />)
  const campo = screen.getByRole('combobox') as HTMLInputElement
  campo.focus()
  fireEvent.change(campo, { target: { value: 'prad encarnacion' } })
  const opcion = screen.getByRole('option')
  expect(opcion.textContent).toBe('Encarnación Prado')
  expect(Array.from(opcion.querySelectorAll('mark'), m => m.textContent).join('')).toBe('EncarnaciónPrad')
  fireEvent.keyDown(campo, { key: 'ArrowDown' })
  fireEvent.keyDown(campo, { key: 'Enter' })
  expect(campo.value).toBe('Encarnación Prado')
  expect(screen.queryByRole('option')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Borrar búsqueda' }))
  expect(campo.value).toBe('')
  expect(document.activeElement).toBe(campo)
})

test('no inventa tiempos y diferencia la transferencia del procesamiento en el servidor', () => {
  const mostrar = (evento: AxiosProgressEvent | null) =>
    <ProgresoSubida evento={evento} procesando="Validando contenido" />
  const { rerender } = render(mostrar(null))
  expect(screen.getByRole('progressbar').hasAttribute('aria-valuenow')).toBe(false)
  expect(screen.queryByText(/aprox/)).toBeNull()
  rerender(mostrar({ loaded: 45, total: 100, progress: 0.45, estimated: 2.1, bytes: 45, lengthComputable: true }))
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('45')
  expect(screen.getByText(/3 s aprox/)).toBeTruthy()
  rerender(mostrar({ loaded: 100, total: 100, progress: 1, bytes: 55, lengthComputable: true }))
  expect(screen.getByText('Validando contenido')).toBeTruthy()
  expect(screen.getByRole('progressbar').hasAttribute('aria-valuenow')).toBe(false)
})
