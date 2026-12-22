import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import DetallePrestamo, { type PrestamoDetalle } from '@/components/prestamos/DetallePrestamo'

import { prestamosService } from '@/services/prestamos-service'
jest.mock('@/services/prestamos-service', () => ({
  prestamosService: {
    reversarCargoProrroga: jest.fn(),
    simularPlanAdministrativo: jest.fn(),
    confirmarPlanAdministrativo: jest.fn(),
  },
}))
jest.mock('@/components/cliente/ClientePortalModal', () => ({ __esModule: true, default: () => null }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { rol: 'ADMIN' } }) }))
jest.mock('@/components/providers/NotificationProvider', () => ({
  useNotification: () => ({ showNotification: jest.fn() }),
}))

const credito: PrestamoDetalle = {
  id: 'credito-lote', clienteId: 'cliente-1', clienteNombre: 'Cliente de prueba',
  clienteDni: '123', tipoPrestamo: 'EFECTIVO', estado: 'ACTIVO',
  fechaInicio: '2026-01-01', fechaVencimiento: '2026-12-31', duracion: '12 meses',
  frecuencia: 'MENSUAL', tasaInteres: 0, interesTotal: 0,
  montoPrestamo: 880000, montoTotal: 880000, totalPagado: 0, saldoPendiente: 880000,
  version: 3,
  cuotas: [1, 2, 3, 4].map((n) => ({
    numero: n, id: `cuota-${n}`, fecha: '2026-01-15',
    monto: 220000, montoCapital: 220000, montoInteres: 0, montoPagado: 0,
    estado: 'PENDIENTE',
  })),
}

test('«aplicar a las siguientes» expande el capital a todas las cuotas abiertas posteriores', async () => {
  const simular = jest.mocked(prestamosService.simularPlanAdministrativo)
  const confirmar = jest.mocked(prestamosService.confirmarPlanAdministrativo)
  simular.mockResolvedValue({ huella: 'a'.repeat(64), correccionesCuotas: [] } as never)
  confirmar.mockResolvedValue({} as never)

  render(<DetallePrestamo onCorregirCuota={jest.fn()} prestamo={credito} />)

  // Abrir el lote: queda la cuota 1 preseleccionada y una fila vacía.
  fireEvent.click(screen.getAllByRole('button', { name: /Corregir varias cuotas/i })[0])

  // Quitar la fila vacía para que el lote tenga una sola corrección.
  fireEvent.click(screen.getByRole('button', { name: 'Quitar la corrección 2' }))

  // Motivo obligatorio.
  fireEvent.change(screen.getByPlaceholderText(/la importación asumió abonos/i), {
    target: { value: 'La tarjeta física muestra la cuota pareja' },
  })

  // Cambiar el capital de la cuota 1 y marcar la expansión.
  const capital = screen.getByLabelText(/Capital de la obligación/i)
  fireEvent.change(capital, { target: { value: '200.000' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /Aplicar este capital también/i }))

  // Guardar → simulación → confirmar.
  fireEvent.click(screen.getByRole('button', { name: 'Guardar corrección' }))
  await waitFor(() => expect(simular).toHaveBeenCalled())

  const enviadas = simular.mock.calls[0][1].correccionesCuotas!
  expect(enviadas).toHaveLength(4)
  expect(enviadas.map((c) => c.cuotaId).sort()).toEqual(['cuota-1', 'cuota-2', 'cuota-3', 'cuota-4'])
  expect(enviadas.every((c) => c.montoCapital === 200000)).toBe(true)

  // La revisión exige autorizar el cambio antes de confirmar.
  fireEvent.click(await screen.findByRole('checkbox', { name: /Confirmo que los soportes justifican/i }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar corrección' }))
  await waitFor(() => expect(confirmar).toHaveBeenCalled())
  const confirmadas = confirmar.mock.calls[0][1].correccionesCuotas!
  expect(confirmadas).toHaveLength(4)
})
