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

test('presenta el recibo histórico íntegro solo en su cuota de origen y no duplica el abono', () => {
  render(<DetallePrestamo prestamo={{ ...credito, montoPrestamo: 440000, montoTotal: 440000,
    precioVentaArticulo: 810000, cuotaInicial: 370000, totalPagado: 400000, saldoPendiente: 40000,
    cuotas: [
      { numero: 1, id: 'c1', fecha: '2026-10-01', monto: 220000, montoCapital: 220000, montoPagado: 220000,
        estado: 'PAGADA', excedenteEnviado: 180000, excedentesEnviados: [{numeroCuotaDestino:2,monto:180000,tratamiento:'RECIBO_HISTORICO'}] },
      { numero: 2, id: 'c2', fecha: '2026-10-15', monto: 220000, montoCapital: 220000, montoPagado: 180000,
        estado: 'PARCIAL', excedenteRecibido: 180000, excedentesRecibidos: [{numeroCuotaOrigen:1,monto:180000,tratamiento:'RECIBO_HISTORICO'}] },
    ] }} />)
  const filas = screen.getAllByRole('row')
  const abono1 = within(filas[1]).getAllByRole('cell')[4]
  const abono2 = within(filas[2]).getAllByRole('cell')[4]
  expect(abono1.textContent?.trim()).toMatch(/^\$\s*400\.000/)
  expect(abono2.textContent?.trim()).toMatch(/^\$\s*0/)
  expect(abono2).toHaveTextContent(/Cubierta con.*180\.000/)
  const valores = within(screen.getByRole('region',{name:'Resumen de la Cuenta'})).getAllByRole('definition')
  expect(valores[5]).toHaveTextContent('770.000')
  expect(valores[6]).toHaveTextContent('40.000')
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

test('reprogramar aparece solo en la cuota vigente: la última pendiente con abonos', () => {
  const onReprogramar = jest.fn()
  render(<DetallePrestamo onReprogramarCuota={onReprogramar} prestamo={{ ...credito, cuotas: [
    { numero: 1, id: 'c1', fecha: '2020-01-10', monto: 100000, montoPagado: 50000, estado: 'PARCIAL' },
    { numero: 2, id: 'c2', fecha: '2020-02-10', monto: 100000, montoPagado: 30000, estado: 'PARCIAL' },
    { numero: 3, id: 'c3', fecha: '2020-03-10', monto: 100000, montoPagado: 0, estado: 'PENDIENTE' },
    { numero: 4, id: 'c4', fecha: '2020-04-10', monto: 100000, montoPagado: 100000, estado: 'PAGADA' },
  ] }} />)
  // El cliente ya llegó a la cuota 2 —la última con abonos—: ahí va el botón.
  // Ni en la 1, que reprogramarla no le sirve, ni en la 3 que aún no tiene
  // abonos, ni en la pagada: el dinero ya se aplicó a esa fecha.
  expect(screen.queryByRole('button', { name: 'Reprogramar la cuota 1' })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Reprogramar la cuota 2' }).length).toBeGreaterThan(0)
  expect(screen.queryByRole('button', { name: 'Reprogramar la cuota 3' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Reprogramar la cuota 4' })).toBeNull()
})

test('saldo capital del artículo recorre la deuda real, no la suma del calendario', () => {
  render(<DetallePrestamo prestamo={{ ...credito, montoPrestamo: 1000000, cuotas: [
    { numero: 1, id: 'c1', fecha: '2020-01-10', monto: 800000, montoCapital: 800000, montoInteres: 0, montoPagado: 0, estado: 'PENDIENTE' },
    { numero: 2, id: 'c2', fecha: '2020-02-10', monto: 800000, montoCapital: 800000, montoInteres: 0, montoPagado: 0, estado: 'PENDIENTE' },
  ] }} />)
  // Las cuotas programan $800.000 de capital cada una ($1.6M en total) pero la
  // deuda real es $1.000.000: cada cuota amortiza la mitad ($500.000) y la
  // última cierra en cero. Antes el saldo arrancaba en la suma del
  // calendario y la primera fila mostraba $800.000.
  expect(screen.getAllByText(/500\.000/).length).toBeGreaterThan(0)
})

test('la barra de progreso del plan avanza con abonos parciales', () => {
  render(<DetallePrestamo prestamo={{ ...credito, cuotas: [
    { numero: 1, id: 'c1', fecha: '2020-01-10', monto: 100000, montoCapital: 50000, montoInteres: 0, montoPagado: 50000, estado: 'PARCIAL' },
    { numero: 2, id: 'c2', fecha: '2020-02-10', monto: 100000, montoCapital: 50000, montoInteres: 0, montoPagado: 50000, estado: 'PARCIAL' },
  ] }} />)
  // $100.000 abonados de $200.000 pactados = 50%, aunque ninguna cuota está
  // completa (0/2). Antes la barra solo contaba cuotas cerradas y quedaba en 0%.
  expect(screen.getAllByText(/0\/2 cuotas — 50%/).length).toBeGreaterThan(0)
})
