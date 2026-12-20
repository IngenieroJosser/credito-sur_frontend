import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import DetallePrestamo, { type PrestamoDetalle } from '@/components/prestamos/DetallePrestamo'

import { prestamosService } from '@/services/prestamos-service'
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
  tipoPrestamo: 'ARTICULO', estado: 'ACTIVO', fechaInicio: '2026-12-10', fechaVencimiento: '2027-07-23',
  duracion: '8 meses', frecuencia: 'QUINCENAL', tasaInteres: 0, interesTotal: 0,
  montoPrestamo: 1440000, montoTotal: 1440000, precioVentaArticulo: 1680000, cuotaInicial: 240000,
  totalPagado: 90000, saldoPendiente: 1350000, cuotas: [],
}

test('respeta la prórroga y exige motivo para reversar su cargo sin mover el vencimiento', async () => {
  const actualizar = jest.fn()
  const reversar = jest.mocked(prestamosService.reversarCargoProrroga)
  reversar.mockResolvedValue({ montoReversado: 5000 })
  render(<DetallePrestamo onCorregirCuota={actualizar} prestamo={{ ...credito, cuotas: [{
    numero: 1, id: 'cuota', fecha: '2020-01-10', fechaVencimientoProrroga: '2099-01-10',
    monto: 95000, montoPagado: 0, estado: 'PRORROGADA', extensionId: 'prorroga', cargoProrroga: 5000,
  }] }} />)
  expect(screen.queryByText(/Cuota vencida desde/i)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Reversar cargo' }))
  const confirmar = screen.getByRole('button', { name: 'Confirmar reversión' })
  expect(confirmar).toBeDisabled()
  fireEvent.change(screen.getByRole('textbox', { name: /Motivo de la reversión/ }), {
    target: { value: 'Cargo registrado por error' },
  })
  fireEvent.click(confirmar)
  await waitFor(() => expect(actualizar).toHaveBeenCalledTimes(1))
  expect(reversar).toHaveBeenCalledWith(credito.id, 'prorroga', 'Cargo registrado por error')
})

test('identifica precio, inicial, total a financiar y el abonado con la inicial incluida', () => {
  render(<DetallePrestamo prestamo={credito} />)
  const resumen = within(screen.getByRole('region', { name: 'Resumen de la Cuenta' }))
  expect(resumen.getAllByRole('term').map(n => n.textContent)).toEqual([
    'Valor del artículo', 'Cuota inicial', 'A financiar', 'Interés total',
    'Total de la obligación', 'Abonado a la fecha', 'Saldo pendiente',
  ])
  expect(resumen.getAllByRole('definition').map(n => n.textContent?.replace(/\s/g, ''))).toEqual([
    '$1.680.000', '$240.000', '$1.440.000', '$0', '$1.680.000', '$330.000', '$1.350.000',
  ])
})

test('no usa un capital histórico discrepante para reconstruir el precio pactado', () => {
  render(<DetallePrestamo prestamo={{ ...credito, montoPrestamo: 1680000 }} />)
  const resumen = within(screen.getByRole('region', { name: 'Resumen de la Cuenta' }))
  // El valor del artículo es el precio pactado registrado, no una cifra
  // reconstruida desde el capital. «A financiar» muestra la deuda que el
  // backend registró (monto), que en cartera histórica puede divergir de
  // precio − inicial.
  expect(resumen.getAllByRole('definition')[0]).toHaveTextContent('1.680.000')
  expect(resumen.getAllByRole('definition')[2]).toHaveTextContent('1.680.000')
})

test('un expediente antiguo sin precio pactado distingue lo desconocido de un cero', () => {
  render(<DetallePrestamo prestamo={{ ...credito, precioVentaArticulo: null, totalPagado: undefined }} />)
  const valores = within(screen.getByRole('region', { name: 'Resumen de la Cuenta' })).getAllByRole('definition')
  expect(valores[0]).toHaveTextContent('—')
  // Sin precio pactado el valor del artículo es desconocido, pero la deuda
  // financiada (monto) sí está registrada y se muestra.
  expect(valores[2]).toHaveTextContent('1.440.000')
  // Sin totalPagado registrado el abonado muestra solo la inicial cobrada.
  expect(valores[5]).toHaveTextContent('240.000')
  expect(valores[6]).toHaveTextContent('1.350.000')
})

test('reprogramar aparece en cualquier cuota pendiente, no solo en la actual', () => {
  const onReprogramar = jest.fn()
  render(<DetallePrestamo onReprogramarCuota={onReprogramar} prestamo={{ ...credito, cuotas: [
    { numero: 1, id: 'c1', fecha: '2020-01-10', monto: 100000, montoPagado: 50000, estado: 'PARCIAL' },
    { numero: 2, id: 'c2', fecha: '2020-02-10', monto: 100000, montoPagado: 0, estado: 'PENDIENTE' },
    { numero: 3, id: 'c3', fecha: '2020-03-10', monto: 100000, montoPagado: 100000, estado: 'PAGADA' },
  ] }} />)
  // La cuota actual es la 1 (vencimiento más temprano pendiente), pero la 2
  // también pendiente debe poder reprogramarse — en cartera histórica todas
  // pueden estar vencidas y la que hay que mover no siempre es la primera.
  expect(screen.getAllByRole('button', { name: 'Reprogramar la cuota 1' }).length).toBeGreaterThan(0)
  expect(screen.getAllByRole('button', { name: 'Reprogramar la cuota 2' }).length).toBeGreaterThan(0)
  // La pagada nunca: el dinero ya se aplicó a esa fecha.
  expect(screen.queryByRole('button', { name: 'Reprogramar la cuota 3' })).toBeNull()
})
