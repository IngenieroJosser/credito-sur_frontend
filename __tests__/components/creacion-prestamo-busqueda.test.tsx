import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const buscarClientes = jest.fn()
const obtenerTodos = jest.fn()
const obtenerPorId = jest.fn()

jest.mock('@/services/clientes-service', () => ({
  clientesService: {
    obtenerTodos: (...a: unknown[]) => obtenerTodos(...a),
    buscarClientes: (...a: unknown[]) => buscarClientes(...a),
    obtenerPorId: (...a: unknown[]) => obtenerPorId(...a),
  },
}))
jest.mock('@/services/prestamos-service', () => ({ prestamosService: {} }))
jest.mock('@/services/autenticacion-service', () => ({ obtenerPerfil: jest.fn() }))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/supervisor/creditos/nuevo',
}))
jest.mock('@/components/providers/NotificationProvider', () => ({
  useNotification: () => ({ showNotification: jest.fn() }),
}))
jest.mock('@/components/clientes/NuevoClienteModal', () => () => null)

import CreacionPrestamoElegante from '@/components/prestamos/CreacionPrestamo'

const cliente = (id: string, nombres: string, apellidos: string, extra: Record<string, unknown> = {}) => ({
  id,
  nombres,
  apellidos,
  dni: `DNI-${id}`,
  telefono: `300${id}`,
  correo: `${id}@correo.com`,
  nivelRiesgo: 'VERDE',
  ...extra,
})

const BASE = [
  cliente('1', 'Ana', 'Ríos'),
  cliente('2', 'Luis', 'Mora'),
]

const escribir = (texto: string) => {
  const campo = screen.getByPlaceholderText(/Buscar por nombre o identificación/)
  fireEvent.change(campo, { target: { value: texto } })
}

beforeEach(() => {
  jest.clearAllMocks()
  obtenerTodos.mockResolvedValue(BASE)
  buscarClientes.mockResolvedValue([])
})

test('al escribir busca en el backend y muestra los resultados remotos', async () => {
  const remoto = cliente('99', 'Zoraida', 'Paz', { telefono: '3009998877' })
  buscarClientes.mockResolvedValue([remoto])
  render(<CreacionPrestamoElegante />)
  await screen.findByText('Ana Ríos')

  escribir('zoraida')
  await waitFor(() => expect(buscarClientes).toHaveBeenCalledWith('zoraida', expect.objectContaining({ limit: 50 })))
  expect(await screen.findByText('Zoraida Paz')).toBeTruthy()
  expect(screen.queryByText('Ana Ríos')).toBeNull()
})

test('un resultado remoto que solo coincide por teléfono no se esconde con el filtro local', async () => {
  // El backend lo encontró por teléfono; el nombre no contiene el texto.
  const remoto = cliente('99', 'Zoraida', 'Paz', { telefono: '3001234567' })
  buscarClientes.mockResolvedValue([remoto])
  render(<CreacionPrestamoElegante />)
  await screen.findByText('Ana Ríos')

  escribir('3001234567')
  await waitFor(() => expect(buscarClientes).toHaveBeenCalled())
  expect(await screen.findByText('Zoraida Paz')).toBeTruthy()
})

test('al vaciar el buscador se restaura la lista inicial', async () => {
  buscarClientes.mockResolvedValue([cliente('99', 'Zoraida', 'Paz')])
  render(<CreacionPrestamoElegante />)
  await screen.findByText('Ana Ríos')

  escribir('zoraida')
  await screen.findByText('Zoraida Paz')

  escribir('')
  await waitFor(() => expect(screen.getByText('Ana Ríos')).toBeTruthy())
  expect(screen.getByText('Luis Mora')).toBeTruthy()
})

test('el cliente elegido sigue visible y seleccionado aunque la búsqueda no lo incluya', async () => {
  buscarClientes.mockResolvedValue([cliente('99', 'Zoraida', 'Paz')])
  render(<CreacionPrestamoElegante />)
  await screen.findByText('Ana Ríos')

  // Elegir a Ana.
  fireEvent.click(screen.getByText('Ana Ríos'))
  // Buscar a otro: Ana sale de los resultados remotos pero debe seguir
  // inyectada para no perder la selección.
  escribir('zoraida')
  await screen.findByText('Zoraida Paz')
  expect(screen.getByText('Ana Ríos')).toBeTruthy()
})

test('con initialClienteId fuera de la primera página se carga aparte y el flujo avanza', async () => {
  const inicial = cliente('77', 'Pedro', 'Sosa')
  obtenerPorId.mockResolvedValue(inicial)
  render(<CreacionPrestamoElegante initialClienteId="77" />)

  await waitFor(() => expect(obtenerPorId).toHaveBeenCalledWith('77'))
  // Con cliente inicial el asistente salta al paso 2; que el cliente se
  // haya resuelto habilita el envío (clienteSeleccionado no es undefined).
  expect(await screen.findByText('Configuración del Crédito')).toBeTruthy()
})
