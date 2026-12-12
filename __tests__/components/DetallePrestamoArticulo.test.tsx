import { render, screen, within } from '@testing-library/react'
import DetallePrestamo, { type PrestamoDetalle } from '@/components/prestamos/DetallePrestamo'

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

test('identifica precio, inicial, total a financiar y abonos sin descontar la inicial dos veces', () => {
  render(<DetallePrestamo prestamo={credito} />)
  const resumen = within(screen.getByRole('region', { name: 'Resumen de la Cuenta' }))
  expect(resumen.getAllByRole('term').map(n => n.textContent)).toEqual([
    'Valor del artículo', 'Cuota inicial', 'A financiar', 'Interés total',
    'Total de la obligación financiada', 'Abonado a la fecha', 'Saldo pendiente',
  ])
  expect(resumen.getAllByRole('definition').map(n => n.textContent?.replace(/\s/g, ''))).toEqual([
    '$1.680.000', '$240.000', '$1.440.000', '$0', '$1.440.000', '$90.000', '$1.350.000',
  ])
})

test('no usa un capital histórico discrepante para reconstruir el precio pactado', () => {
  render(<DetallePrestamo prestamo={{ ...credito, montoPrestamo: 1680000 }} />)
  const resumen = within(screen.getByRole('region', { name: 'Resumen de la Cuenta' }))
  expect(resumen.getAllByRole('definition')[0]).toHaveTextContent('1.680.000')
  expect(resumen.getAllByRole('definition')[2]).toHaveTextContent('1.440.000')
  expect(resumen.getByText(/no coincide con el capital registrado/i)).toBeInTheDocument()
})

test('un expediente antiguo sin precio pactado distingue lo desconocido de un cero', () => {
  render(<DetallePrestamo prestamo={{ ...credito, precioVentaArticulo: null, totalPagado: undefined }} />)
  const valores = within(screen.getByRole('region', { name: 'Resumen de la Cuenta' })).getAllByRole('definition')
  expect(valores[0]).toHaveTextContent('—')
  expect(valores[2]).toHaveTextContent('—')
  expect(valores[5]).toHaveTextContent('—')
  expect(valores[6]).toHaveTextContent('1.350.000')
})
