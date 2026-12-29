import { fireEvent, render, screen } from '@testing-library/react'
import Usuarios from '@/app/admin/users/page'
import { EstadoUsuario, RolUsuario } from '@/types/enums'

const mockActor = { rol: RolUsuario.SUPER_ADMINISTRADOR }
const mockCan = jest.fn()
const mockObtenerTodos = jest.fn()
const mockObtenerActividad = jest.fn()

jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mockActor, loading: false }) }))
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ can: mockCan, canForPath: () => false }),
}))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
jest.mock('@/components/providers/NotificationProvider', () => ({
  useNotification: () => ({ showNotification: jest.fn() }),
}))
jest.mock('@/services/usuarios-service', () => ({
  usuariosService: {
    obtenerTodos: () => mockObtenerTodos(),
    obtenerActividad: () => mockObtenerActividad(),
  },
}))
jest.mock('@/services/autenticacion-service', () => ({ refreshSesion: jest.fn() }))
jest.mock('@/components/usuarios/DetalleUsuarioModal', () => () => null)

const usuario = {
  id: 'u1',
  nombres: 'Ana',
  apellidos: 'Rivas',
  correo: 'ana@example.test',
  creadoEn: '2026-01-01T00:00:00Z',
  rol: RolUsuario.COBRADOR,
  estado: EstadoUsuario.ACTIVO,
  permisos: [],
}

beforeEach(() => {
  mockCan.mockReturnValue(true)
  mockObtenerTodos.mockResolvedValue([usuario])
})

it('muestra la última actividad en Bogotá y la actualiza sin recargar los usuarios', async () => {
  mockObtenerTodos.mockResolvedValue([{
    ...usuario,
    ultimoIngreso: '2026-01-01T00:00:00Z',
    ultimaActividad: '2026-12-28T04:59:00Z',
  }])
  mockObtenerActividad.mockResolvedValue([{ id: usuario.id, ultimaActividad: '2026-12-28T05:01:00Z' }])
  render(<Usuarios />)
  expect(await screen.findByText('27/12/2026, 23:59')).toBeInTheDocument()
  expect(screen.getAllByText('Última actividad')).toHaveLength(2)
  fireEvent(document, new Event('visibilitychange'))
  expect(await screen.findByText('28/12/2026, 00:01')).toBeInTheDocument()
  expect(screen.getByText('00:01')).toBeInTheDocument()
  expect(mockObtenerTodos).toHaveBeenCalledTimes(1)
})

it('no presenta el inicio de sesión como última actividad cuando falta el dato', async () => {
  mockObtenerTodos.mockResolvedValue([{ ...usuario, ultimoIngreso: '2026-01-01T00:00:00Z' }])
  render(<Usuarios />)
  expect(await screen.findAllByText('Sin registro')).toHaveLength(2)
})
