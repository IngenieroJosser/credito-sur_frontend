import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import PagoDetalleModal from '@/components/dashboards/shared/PagoDetalleModal'
import { pagosService, type Pago } from '@/services/pagos-service'

jest.mock('@/services/pagos-service', () => ({
  pagosService: { obtenerPagoPorId: jest.fn(), reversarPago: jest.fn() },
}))

const vigente = {
  id: 'pago-1', numeroPago: 'PAG-1', montoTotal: 50000, metodoPago: 'EFECTIVO',
  prestamo: { numeroPrestamo: 'IMP-1', saldoPendiente: 90000, tipoPrestamo: 'ARTICULO' },
  detalles: [{ cuotaId: 'cuota-1', monto: 50000, montoCapital: 45000, montoInteres: 5000 }],
} as Pago

it('no deduce un saldo anterior a partir del saldo actual', async () => {
  jest.mocked(pagosService.obtenerPagoPorId).mockResolvedValue(vigente)
  render(<PagoDetalleModal isOpen onClose={jest.fn()} metadata={{ pagoId: vigente.id }} />)
  expect(await screen.findByText('Saldo actual del crédito')).toBeInTheDocument()
  expect(screen.queryByText('Anterior', { exact: true })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Reversar pago' })).not.toBeInTheDocument()
})

it('pide el motivo, confirma una sola vez y muestra el pago como revertido', async () => {
  jest.mocked(pagosService.obtenerPagoPorId).mockResolvedValue(vigente)
  jest.mocked(pagosService.reversarPago).mockResolvedValue({
    pagoId: vigente.id, montoReversado: 50000, saldoPrestamo: 140000, cuotasAfectadas: 1,
    revertidoEn: '2026-12-11T18:00:00Z',
  })
  const onRevertido = jest.fn()
  render(<PagoDetalleModal isOpen onClose={jest.fn()} onRevertido={onRevertido} metadata={{ pagoId: vigente.id }} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Reversar pago' }))
  const confirmar = screen.getByRole('button', { name: 'Confirmar reversión' })
  expect(confirmar).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/Motivo de la reversión/), { target: { value: 'Pago duplicado' } })
  fireEvent.click(confirmar)
  expect(await screen.findByText('Pago revertido', { exact: true })).toBeInTheDocument()
  await waitFor(() => expect(onRevertido).toHaveBeenCalledTimes(1))
  expect(pagosService.reversarPago).toHaveBeenCalledWith('pago-1', 'Pago duplicado')
  expect(screen.queryByText('Ganancia / Utilidad')).not.toBeInTheDocument()
})
