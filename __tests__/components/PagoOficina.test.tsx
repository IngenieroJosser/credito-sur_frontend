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

const prestamo = (id: string, estado: string, extra: Record<string, unknown> = {}) => ({
  id, estado, clienteId: cliente.id, numeroPrestamo: id, montoPendiente: 50000,
  producto: 'Préstamo', rutaNombre: 'Ruta Norte', ...extra,
})

const unaPagina = (prestamos: ReturnType<typeof prestamo>[]) =>
  ({ prestamos, paginacion: { totalPaginas: 1 } } as unknown as Awaited<ReturnType<typeof consultar>>)

/** Deja el modal en modo ABONO (el importe libre) con el crédito ya elegido. */
const pasarAAbono = () => fireEvent.click(screen.getByRole('button', { name: 'Abono' }))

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

  // Un ABONO acepta importe libre. Misma regla que los demás roles: hasta un
  // peso sobre el saldo (50.001) pasa; 50.002 sobre el saldo de 50.000 ya se
  // bloquea; y por debajo del mínimo ($1.000) tampoco deja registrar.
  pasarAAbono()
  const monto = screen.getByLabelText(/Monto recibido \(COP\)/)
  const enviarAbono = screen.getByRole('button', { name: 'Registrar abono en efectivo' })
  fireEvent.change(monto, { target: { value: '500' } })
  expect(enviarAbono).toBeDisabled()
  fireEvent.change(monto, { target: { value: '50001' } })
  expect(enviarAbono).toBeEnabled()
  fireEvent.change(monto, { target: { value: '50002' } })
  expect(enviarAbono).toBeDisabled()
  fireEvent.change(monto, { target: { value: '30000' } })
  fireEvent.click(enviarAbono)
  await waitFor(() => expect(registrar).toHaveBeenCalledTimes(1))
  expect(registrar).toHaveBeenCalledWith(expect.objectContaining({
    clienteId: cliente.id, prestamoId: 'ART-003', montoTotal: 30000, metodoPago: 'EFECTIVO',
    tipoRegistro: 'ABONO', idempotencyKey: expect.any(String),
  }))
  expect(await screen.findByText('Abono pendiente de sincronización')).toBeInTheDocument()
})

it('un PAGO abre con la cuota del crédito precargada, bloqueada, y la envía como PAGO', async () => {
  consultar.mockResolvedValueOnce(unaPagina([prestamo('ART-010', 'ACTIVO', { valorCuota: 12000 })]))
  registrar.mockResolvedValueOnce({ esOffline: false, pago: { id: 'pago-1' }, descomposicion: { saldoNuevo: 38000 } } as Awaited<ReturnType<typeof registrar>>)
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const selector = await screen.findByRole('combobox', { name: 'Crédito' })
  await waitFor(() => expect(selector).toHaveTextContent('ART-010'))
  const monto = screen.getByLabelText(/Monto recibido \(COP\)/) as HTMLInputElement
  await waitFor(() => expect(monto.value).toBe('12.000'))
  expect(monto.readOnly).toBe(true)
  const enviar = screen.getByRole('button', { name: 'Registrar pago en efectivo' })
  expect(enviar).toBeEnabled()
  fireEvent.click(enviar)
  await waitFor(() => expect(registrar).toHaveBeenCalledWith(expect.objectContaining({
    prestamoId: 'ART-010', montoTotal: 12000, tipoRegistro: 'PAGO',
  })))
  expect(await screen.findByText('Pago registrado')).toBeInTheDocument()
})

it('un ABONO registra con un importe con separadores de miles', async () => {
  consultar.mockResolvedValueOnce(unaPagina([prestamo('ART-020', 'ACTIVO')]))
  registrar.mockResolvedValueOnce({ esOffline: false, pago: { id: 'pago-4' }, descomposicion: { saldoNuevo: 40000 } } as Awaited<ReturnType<typeof registrar>>)
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const selector = await screen.findByRole('combobox', { name: 'Crédito' })
  await waitFor(() => expect(selector).toHaveTextContent('ART-020'))
  pasarAAbono()
  fireEvent.change(screen.getByLabelText(/Monto recibido \(COP\)/), { target: { value: '10.000' } })
  const enviar = screen.getByRole('button', { name: 'Registrar abono en efectivo' })
  expect(enviar).toBeEnabled()
  fireEvent.click(enviar)
  await waitFor(() => expect(registrar).toHaveBeenCalledWith(expect.objectContaining({ prestamoId: 'ART-020', montoTotal: 10000, tipoRegistro: 'ABONO' })))
  expect(await screen.findByText('Abono registrado')).toBeInTheDocument()
})

it('un doble clic no registra el pago dos veces', async () => {
  consultar.mockResolvedValueOnce(unaPagina([prestamo('ART-011', 'ACTIVO')]))
  let confirmar: (valor: Awaited<ReturnType<typeof registrar>>) => void = () => {}
  registrar.mockImplementationOnce(() => new Promise((resolver) => { confirmar = resolver }))
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const selector = await screen.findByRole('combobox', { name: 'Crédito' })
  await waitFor(() => expect(selector).toHaveTextContent('ART-011'))
  pasarAAbono()
  fireEvent.change(screen.getByLabelText(/Monto recibido \(COP\)/), { target: { value: '5000' } })
  const enviar = screen.getByRole('button', { name: 'Registrar abono en efectivo' })
  expect(enviar).toBeEnabled()
  fireEvent.click(enviar)
  fireEvent.click(enviar)
  expect(registrar).toHaveBeenCalledTimes(1)
  confirmar({ esOffline: false, pago: { id: 'pago-2' }, descomposicion: { saldoNuevo: 45000 } } as Awaited<ReturnType<typeof registrar>>)
  expect(await screen.findByText('Abono registrado')).toBeInTheDocument()
})

it('ante un error de red muestra el error —no el éxito— y reintenta con la misma llave de idempotencia', async () => {
  consultar.mockResolvedValueOnce(unaPagina([prestamo('ART-012', 'ACTIVO')]))
  registrar.mockRejectedValueOnce(new Error('Network Error'))
  registrar.mockResolvedValueOnce({ esOffline: false, pago: { id: 'pago-3' }, descomposicion: { saldoNuevo: 30000 } } as Awaited<ReturnType<typeof registrar>>)
  render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)

  const selector = await screen.findByRole('combobox', { name: 'Crédito' })
  await waitFor(() => expect(selector).toHaveTextContent('ART-012'))
  pasarAAbono()
  fireEvent.change(screen.getByLabelText(/Monto recibido \(COP\)/), { target: { value: '20000' } })
  const enviar = screen.getByRole('button', { name: 'Registrar abono en efectivo' })
  fireEvent.click(enviar)

  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('Abono registrado')).not.toBeInTheDocument()
  await waitFor(() => expect(enviar).toBeEnabled())
  fireEvent.click(enviar)
  await waitFor(() => expect(registrar).toHaveBeenCalledTimes(2))
  const primera = registrar.mock.calls[0][0].idempotencyKey
  const segunda = registrar.mock.calls[1][0].idempotencyKey
  expect(primera).toBe(segunda)
  expect(await screen.findByText('Abono registrado')).toBeInTheDocument()
})

/**
 * La fecha efectiva: el dia en que se recibio el dinero.
 *
 * En Credisur hay operaciones que se hacen un dia y se registran al siguiente,
 * y hasta ahora no habia forma de decirlo: el pago quedaba con la fecha del
 * momento en que se tecleaba. Esa fecha es la que usan el recaudo del dia y los
 * reportes, y desde que el abono extraordinario decide por fecha efectiva cuales
 * cuotas son exigibles, tambien decide a que cuotas entra el dinero.
 *
 * El campo solo se le ofrece a quien puede elegirla, y solo viaja al servidor
 * cuando de verdad es otro dia: el camino normal sigue sin mandar fecha.
 */
describe('la fecha en que se recibio el dinero', () => {
  const entrarComo = (rol: string) =>
    window.localStorage.setItem('user', JSON.stringify({ id: 'u1', rol }))

  afterEach(() => window.localStorage.clear())

  const abrirConCredito = async () => {
    consultar.mockResolvedValue(unaPagina([prestamo('PRES-900', 'ACTIVO')]))
    registrar.mockResolvedValueOnce({ esOffline: true } as Awaited<ReturnType<typeof registrar>>)
    render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)
    const selector = await screen.findByRole('combobox', { name: 'Crédito' })
    await waitFor(() => expect(selector).toHaveTextContent('PRES-900'))
  }

  it('no se le ofrece al cobrador', async () => {
    entrarComo('COBRADOR')
    await abrirConCredito()
    expect(
      screen.queryByLabelText(/Fecha en que se recibió el dinero/),
    ).not.toBeInTheDocument()
  })

  /*
   * El campo es `CampoFecha`, el calendario del proyecto: un boton que abre el
   * mes. Aqui habia un `<input type="date">` nativo, que la centinela
   * `sin-controles-nativos` destapo.
   */
  it('se le ofrece al administrador, con hoy puesto y sin fechas futuras', async () => {
    entrarComo('ADMIN')
    await abrirConCredito()
    const campo = await screen.findByLabelText(/Fecha en que se recibió el dinero/)

    /*
     * Sin fijar «hoy»: la suite no congela el reloj y una fecha escrita a mano
     * se rompe al dia siguiente. Se compara contra el dia de Bogota de verdad,
     * y lo que se exige es que mañana NO se pueda elegir.
     */
    const enPalabras = (fecha: Date) =>
      new Intl.DateTimeFormat('es-CO', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'America/Bogota',
      }).format(fecha)
    const ahora = new Date()
    const manana = new Date(ahora.getTime() + 86_400_000)

    fireEvent.click(campo)
    expect(
      screen.getByRole('button', { name: enPalabras(ahora) }),
    ).toBeEnabled()
    expect(
      screen.getByRole('button', { name: enPalabras(manana) }),
    ).toBeDisabled()
  })

  it('no manda fecha cuando el dinero entró hoy', async () => {
    entrarComo('ADMIN')
    await abrirConCredito()
    await screen.findByLabelText(/Fecha en que se recibió el dinero/)
    fireEvent.click(screen.getByRole('button', { name: 'Registrar pago en efectivo' }))
    await waitFor(() => expect(registrar).toHaveBeenCalled())
    expect(registrar.mock.calls[0][0].fechaPago).toBeUndefined()
  })

  it('manda la fecha de ayer y lo avisa en pantalla', async () => {
    entrarComo('ADMIN')
    await abrirConCredito()
    const campo = await screen.findByLabelText(/Fecha en que se recibió el dinero/)
    fireEvent.click(campo)
    fireEvent.click(screen.getByRole('button', { name: '8 de diciembre de 2026' }))
    expect(screen.getByText(/Se registrará como recibido el 2026-12-08/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Registrar pago en efectivo' }))
    await waitFor(() => expect(registrar).toHaveBeenCalled())
    expect(registrar.mock.calls[0][0].fechaPago).toBe('2026-12-08')
  })
})

/**
 * Registro en lote: varios pagos/abonos del MISMO crédito, cada uno con su
 * fecha — el caso de la cartera importada, donde la oficina reconstruye el
 * historial real del cliente. Se envían en secuencia por el mismo endpoint,
 * cada fila con su llave de idempotencia.
 */
describe('registro en lote', () => {
  beforeEach(() => window.localStorage.clear())

  const abrirLote = async () => {
    consultar.mockResolvedValue(unaPagina([prestamo('ART-050', 'ACTIVO', { valorCuota: 12000 })]))
    render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)
    const enlace = await screen.findByRole('button', { name: /Registrar en lote/ })
    fireEvent.click(enlace)
    await screen.findByText(/Registros a enviar/)
  }

  it('envía varios registros del mismo crédito en secuencia, cada uno con su llave', async () => {
    registrar
      .mockResolvedValueOnce({ esOffline: false, pago: { id: 'p1' }, descomposicion: { saldoNuevo: 38000 } } as Awaited<ReturnType<typeof registrar>>)
      .mockResolvedValueOnce({ esOffline: false, pago: { id: 'p2' }, descomposicion: { saldoNuevo: 18000 } } as Awaited<ReturnType<typeof registrar>>)
    await abrirLote()

    // Fila 1: PAGO con la cuota del plan (12.000). Fila 2: se agrega y pasa a ABONO.
    fireEvent.click(screen.getByRole('button', { name: /Agregar otro/ }))
    const tipo2 = screen.getByRole('combobox', { name: 'Tipo del registro 2' })
    fireEvent.click(tipo2)
    fireEvent.click(await screen.findByRole('option', { name: 'Abono' }))
    fireEvent.change(screen.getByLabelText(/Monto del registro 2 \(COP\)/), { target: { value: '20000' } })

    fireEvent.click(screen.getByRole('button', { name: 'Registrar 1 pago y 1 abono' }))
    await waitFor(() => expect(registrar).toHaveBeenCalledTimes(2))

    expect(registrar.mock.calls[0][0]).toEqual(expect.objectContaining({
      prestamoId: 'ART-050', montoTotal: 12000, tipoRegistro: 'PAGO',
    }))
    expect(registrar.mock.calls[1][0]).toEqual(expect.objectContaining({
      prestamoId: 'ART-050', montoTotal: 20000, tipoRegistro: 'ABONO',
    }))
    expect(registrar.mock.calls[0][0].idempotencyKey).not.toBe(registrar.mock.calls[1][0].idempotencyKey)
    expect(await screen.findByText('2 registros enviados')).toBeInTheDocument()
  })

  it('si un registro falla a la mitad, conserva lo ya enviado y reintenta solo el que falló', async () => {
    registrar
      .mockResolvedValueOnce({ esOffline: false, pago: { id: 'p1' }, descomposicion: { saldoNuevo: 38000 } } as Awaited<ReturnType<typeof registrar>>)
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({ esOffline: false, pago: { id: 'p2' }, descomposicion: { saldoNuevo: 18000 } } as Awaited<ReturnType<typeof registrar>>)
    await abrirLote()

    // Dos PAGOs de la cuota (12.000 c/u): el segundo es el que falla.
    fireEvent.click(screen.getByRole('button', { name: /Agregar otro/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Registrar 2 pagos' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(registrar).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Registrado')).toBeInTheDocument()

    // Reintentar: la fila exitosa no se reenvía; la fallida conserva su llave.
    fireEvent.click(screen.getByRole('button', { name: 'Registrar 2 pagos' }))
    await waitFor(() => expect(registrar).toHaveBeenCalledTimes(3))
    expect(registrar.mock.calls[2][0].idempotencyKey).toBe(registrar.mock.calls[1][0].idempotencyKey)
    expect(registrar.mock.calls[2][0].prestamoId).toBe('ART-050')
    expect(await screen.findByText('2 registros enviados')).toBeInTheDocument()
  })

  it('el total del lote no puede superar el saldo del crédito', async () => {
    consultar.mockResolvedValue(unaPagina([prestamo('ART-051', 'ACTIVO', { valorCuota: 12000, montoPendiente: 15000 })]))
    render(<PagoOficinaModal cliente={cliente} onClose={jest.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: /Registrar en lote/ }))
    await screen.findByText(/Registros a enviar/)

    // Un PAGO (12.000) + un ABONO de 10.000 = 22.000 > saldo 15.000.
    fireEvent.click(screen.getByRole('button', { name: /Agregar otro/ }))
    const tipo2 = screen.getByRole('combobox', { name: 'Tipo del registro 2' })
    fireEvent.click(tipo2)
    fireEvent.click(await screen.findByRole('option', { name: 'Abono' }))
    fireEvent.change(screen.getByLabelText(/Monto del registro 2 \(COP\)/), { target: { value: '10000' } })

    expect(screen.getByRole('button', { name: 'Registrar 1 pago y 1 abono' })).toBeDisabled()
    expect(screen.getByText(/supera el saldo pendiente/)).toBeInTheDocument()
  })
})
