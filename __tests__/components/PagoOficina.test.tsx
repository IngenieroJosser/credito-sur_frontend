import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PagoOficinaModal } from '@/components/cobranza/PagoOficina'
import { formatearImportesEnConcepto } from '@/lib/contable/importes-en-concepto'
import { pagosService } from '@/services/pagos-service'
import { prestamosService } from '@/services/prestamos-service'

jest.mock('@/services/pagos-service', () => ({ pagosService: { registrarPago: jest.fn() } }))
jest.mock('@/services/prestamos-service', () => ({ prestamosService: { obtenerPrestamos: jest.fn() } }))

const consultar = jest.mocked(prestamosService.obtenerPrestamos)
const registrar = jest.mocked(pagosService.registrarPago)
const cliente = { id: 'cliente-1', nombres: 'Ana', apellidos: 'Prueba' }

const prestamo = (id: string, estado: string) => ({
  id, estado, clienteId: cliente.id, numeroPrestamo: id, montoPendiente: 50000,
  producto: 'Préstamo', rutaNombre: 'Ruta Norte',
})

const unaPagina = (prestamos: ReturnType<typeof prestamo>[]) =>
  ({ prestamos, paginacion: { totalPaginas: 1 } } as unknown as Awaited<ReturnType<typeof consultar>>)

beforeEach(() => {
  consultar.mockReset()
  registrar.mockReset()
})

it('formatea el importe legado sin cambiar un importe que ya tiene formato', () => {
  const texto = formatearImportesEnConcepto('Entrada de inventario — 100084: 3 und a $87266')
  expect(texto).toContain('100084: 3 und')
  expect(texto).toMatch(/\$\s?87\.266/)
  expect(formatearImportesEnConcepto(texto)).toBe(texto)
  expect(formatearImportesEnConcepto('Monto anterior: $87.266')).toBe('Monto anterior: $87.266')
})

it('exige elegir el crédito y lo identifica en el pago, incluso si está en otra página', async () => {
  consultar
    .mockResolvedValueOnce({ prestamos: [prestamo('PRES-001', 'ACTIVO'), prestamo('PRES-002', 'PAGADO')], paginacion: { totalPaginas: 2 } } as Awaited<ReturnType<typeof consultar>>)
    .mockResolvedValueOnce({ prestamos: [prestamo('ART-003', 'EN_MORA')], paginacion: { totalPaginas: 2 } } as Awaited<ReturnType<typeof consultar>>)
  registrar.mockResolvedValueOnce({ esOffline: true })
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const selector = await screen.findByRole('combobox', { name: 'Crédito' })
  const enviar = screen.getByRole('button', { name: 'Registrar pago en efectivo' })
  expect(enviar).toBeDisabled()
  expect(selector).toHaveTextContent('Selecciona el crédito que se va a pagar')
  fireEvent.click(selector)
  const articulo = await screen.findByRole('option', { name: /ART-003/ })
  expect(screen.queryByRole('option', { name: /PRES-002/ })).not.toBeInTheDocument()
  fireEvent.click(articulo)
  const monto = screen.getByLabelText(/Monto recibido \(COP\)/)
  // Misma regla que los demas roles: hasta un peso sobre el saldo (50.001) pasa;
  // 50.002 sobre el saldo de 50.000 ya se bloquea.
  fireEvent.change(monto, { target: { value: '50001' } })
  expect(enviar).toBeEnabled()
  fireEvent.change(monto, { target: { value: '50002' } })
  expect(enviar).toBeDisabled()
  fireEvent.change(monto, { target: { value: '30000' } })
  fireEvent.click(enviar)
  await waitFor(() => expect(registrar).toHaveBeenCalledTimes(1))
  expect(registrar).toHaveBeenCalledWith(expect.objectContaining({
    clienteId: cliente.id, prestamoId: 'ART-003', montoTotal: 30000, metodoPago: 'EFECTIVO',
    idempotencyKey: expect.any(String),
  }))
  expect(await screen.findByText('Pago pendiente de sincronización')).toBeInTheDocument()
})

it('preselecciona el único crédito del cliente y registra con un importe con separadores de miles', async () => {
  consultar.mockResolvedValueOnce(unaPagina([prestamo('ART-010', 'ACTIVO')]))
  registrar.mockResolvedValueOnce({ esOffline: false, pago: { id: 'pago-1' }, descomposicion: { saldoNuevo: 40000 } } as Awaited<ReturnType<typeof registrar>>)
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const selector = await screen.findByRole('combobox', { name: 'Crédito' })
  await waitFor(() => expect(selector).toHaveTextContent('ART-010'))
  const enviar = screen.getByRole('button', { name: 'Registrar pago en efectivo' })
  expect(enviar).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/Monto recibido \(COP\)/), { target: { value: '10.000' } })
  expect(enviar).toBeEnabled()
  fireEvent.click(enviar)
  await waitFor(() => expect(registrar).toHaveBeenCalledWith(expect.objectContaining({ prestamoId: 'ART-010', montoTotal: 10000 })))
  expect(await screen.findByText('Pago registrado')).toBeInTheDocument()
})

it('un doble clic no registra el pago dos veces', async () => {
  consultar.mockResolvedValueOnce(unaPagina([prestamo('ART-011', 'ACTIVO')]))
  let confirmar: (valor: Awaited<ReturnType<typeof registrar>>) => void = () => {}
  registrar.mockImplementationOnce(() => new Promise((resolver) => { confirmar = resolver }))
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const enviar = await screen.findByRole('button', { name: 'Registrar pago en efectivo' })
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Crédito' })).toHaveTextContent('ART-011'))
  fireEvent.change(screen.getByLabelText(/Monto recibido \(COP\)/), { target: { value: '5000' } })
  expect(enviar).toBeEnabled()
  fireEvent.click(enviar)
  fireEvent.click(enviar)
  expect(registrar).toHaveBeenCalledTimes(1)
  confirmar({ esOffline: false, pago: { id: 'pago-2' }, descomposicion: { saldoNuevo: 45000 } } as Awaited<ReturnType<typeof registrar>>)
  expect(await screen.findByText('Pago registrado')).toBeInTheDocument()
})

it('ante un error de red muestra el error —no el éxito— y reintenta con la misma llave de idempotencia', async () => {
  consultar.mockResolvedValueOnce(unaPagina([prestamo('ART-012', 'ACTIVO')]))
  registrar.mockRejectedValueOnce(new Error('Network Error'))
  registrar.mockResolvedValueOnce({ esOffline: false, pago: { id: 'pago-3' }, descomposicion: { saldoNuevo: 30000 } } as Awaited<ReturnType<typeof registrar>>)
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const enviar = await screen.findByRole('button', { name: 'Registrar pago en efectivo' })
  fireEvent.change(screen.getByLabelText(/Monto recibido \(COP\)/), { target: { value: '20000' } })
  fireEvent.click(enviar)

  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('Pago registrado')).not.toBeInTheDocument()
  await waitFor(() => expect(enviar).toBeEnabled())
  fireEvent.click(enviar)
  await waitFor(() => expect(registrar).toHaveBeenCalledTimes(2))
  const primera = registrar.mock.calls[0][0].idempotencyKey
  const segunda = registrar.mock.calls[1][0].idempotencyKey
  expect(primera).toBe(segunda)
  expect(await screen.findByText('Pago registrado')).toBeInTheDocument()
})
