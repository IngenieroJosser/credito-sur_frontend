import { render, screen } from '@testing-library/react'
import DetallePrestamo, { type PrestamoDetalle } from '@/components/prestamos/DetallePrestamo'

jest.mock('@/services/prestamos-service', () => ({
  prestamosService: { reversarCargoProrroga: jest.fn() },
}))
jest.mock('@/components/cliente/ClientePortalModal', () => ({ __esModule: true, default: () => null }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { rol: 'ADMIN' } }) }))
jest.mock('@/components/providers/NotificationProvider', () => ({
  useNotification: () => ({ showNotification: jest.fn() }),
}))

const credito: PrestamoDetalle = {
  id: 'credito-fixture', clienteId: 'cliente-fixture', clienteNombre: 'Cliente de prueba', clienteDni: '123',
  tipoPrestamo: 'EFECTIVO', estado: 'EN_MORA', fechaInicio: '2026-01-01', fechaVencimiento: '2026-12-31',
  duracion: '12 meses', frecuencia: 'MENSUAL', tasaInteres: 20, interesTotal: 0,
  montoPrestamo: 1000000, montoTotal: 1000000, totalPagado: 400000, saldoPendiente: 600000,
  cuotas: [
    { numero: 1, id: 'c1', fecha: '2026-02-01', monto: 100000, montoPagado: 50000, estado: 'PARCIAL' },
    { numero: 2, id: 'c2', fecha: '2026-03-01', monto: 100000, montoPagado: 0, estado: 'PENDIENTE' },
    { numero: 3, id: 'c3', fecha: '2026-04-01', monto: 100000, montoPagado: 100000, estado: 'PAGADA' },
  ],
} as PrestamoDetalle

test('reprogramar aparece en cualquier cuota pendiente, no solo en la actual', () => {
  const onReprogramar = jest.fn()
  render(<DetallePrestamo prestamo={credito} onReprogramarCuota={onReprogramar} />)

  // La cuota actual es la 1 (vencimiento más temprano pendiente), pero las
  // cuotas 2 también pendiente debe poder reprogramarse — en cartera
  // histórica todas pueden estar vencidas y la que hay que mover no siempre
  // es la primera.
  expect(screen.getAllByRole('button', { name: 'Reprogramar la cuota 1' }).length).toBeGreaterThan(0)
  expect(screen.getAllByRole('button', { name: 'Reprogramar la cuota 2' }).length).toBeGreaterThan(0)
  // La pagada nunca: el dinero ya se aplicó a esa fecha.
  expect(screen.queryByRole('button', { name: 'Reprogramar la cuota 3' })).toBeNull()
})
