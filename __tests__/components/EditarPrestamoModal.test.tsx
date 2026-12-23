import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import EditarPrestamoModal from '@/components/prestamos/EditarPrestamoModal'
import { prestamosService } from '@/services/prestamos-service'
import type { Prestamo } from '@/types/domain'
import { FrecuenciaPago, TipoAmortizacion } from '@/types/enums'

jest.mock('@/services/articulos-service', () => ({
  articulosService: { obtenerArticulos: jest.fn().mockResolvedValue([]) },
}))
jest.mock('@/services/prestamos-service', () => ({
  prestamosService: { obtenerPrestamoPorId: jest.fn(), simularEdicion: jest.fn(), actualizarPrestamo: jest.fn(),
    simularCorreccionArticuloHistorico: jest.fn(), confirmarCorreccionArticuloHistorico: jest.fn(),
    simularPlanAdministrativo: jest.fn(), confirmarPlanAdministrativo: jest.fn() },
}))
let rol = 'ADMIN'
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { rol } }) }))
jest.mock('@/components/providers/NotificationProvider', () => ({
  useNotification: () => ({ showNotification: jest.fn() }),
}))
jest.mock('@/components/providers/NotificacionesProvider', () => ({
  useNotificaciones: () => ({ refreshNotificaciones: jest.fn() }),
}))

const obtener = jest.mocked(prestamosService.obtenerPrestamoPorId)
const simular = jest.mocked(prestamosService.simularEdicion)
const guardar = jest.mocked(prestamosService.actualizarPrestamo)
const credito: Prestamo = {
  id: 'prestamo-test', clienteId: 'cliente-prueba', numeroPrestamo: 'IMP-PRUEBA-4',
  version: 4, monto: 900000, interesTotal: 270000, saldoPendiente: 1170000, totalPagado: 0,
  fechaInicio: '2026-08-01T05:00:00.000Z', fechaPrimerCobro: '2026-08-08T05:00:00.000Z',
  estado: 'ACTIVO', estadoEfectivo: 'EN_MORA', estadoAprobacion: 'APROBADO', cuotasVencidas: 6,
  tasaInteres: 20, tasaInteresMora: 0, plazoMeses: 2, plazoInteresMeses: 1.5, cantidadCuotas: 6, frecuenciaPago: FrecuenciaPago.SEMANAL,
  tipoAmortizacion: TipoAmortizacion.INTERES_SIMPLE, tipoPrestamo: 'EFECTIVO',
  notas: 'Inicial', creadoEn: '2026-08-01', actualizadoEn: '2026-08-01',
  cuotas: [{ numeroCuota: 1, fechaVencimiento: '2026-08-08T05:00:00.000Z', monto: 195000, montoCapital: 150000, montoInteres: 45000 }],
}

beforeEach(() => {
  jest.clearAllMocks()
  rol = 'COORDINADOR'
  obtener.mockResolvedValue(credito)
  guardar.mockResolvedValue(credito)
})

it.each(['ADMIN', 'SUPER_ADMINISTRADOR'])('corrige importes históricos desde el expediente como %s', async (rolActual) => {
  rol = rolActual
  obtener.mockResolvedValue({
    ...credito, tipoPrestamo: 'ARTICULO', cargaHistoricaEn: '2026-10-10', cuotaInicial: 70000, precioVentaArticulo: 370000,
    motivoBloqueoPlan: 'El crédito ya tiene pagos.',
  })
  const simularHistorico = jest.mocked(prestamosService.simularCorreccionArticuloHistorico)
  const confirmarHistorico = jest.mocked(prestamosService.confirmarCorreccionArticuloHistorico)
  const revision = {
    huella: 'a'.repeat(64), estadoAnterior: 'EN_MORA', estadoNuevo: 'EN_MORA' as const,
    plan: {
      antes: { precio: 370000, inicial: 70000, monto: 300000, saldo: 270000, pagado: 30000 },
      despues: { precio: 300000, inicial: 50000, monto: 250000, saldo: 230000, pagado: 20000 },
      abonadoHistoricoAntes: 10000, abonadoHistoricoDespues: 0, pagosPosterioresConservados: 20000,
      cambios: [{
        antes: { id: 'cuota-1', numero: 1, monto: 300000, pagado: 30000, vence: '2026-08-08' },
        despues: { id: 'cuota-1', numero: 1, monto: 250000, pagado: 20000, vence: '2026-08-08' },
      }],
    },
  }
  simularHistorico.mockResolvedValue(revision)
  confirmarHistorico.mockResolvedValue(revision)
  const refrescar = jest.fn()
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} onSuccess={refrescar} />)
  fireEvent.change(await screen.findByLabelText('Precio pactado (COP)'), { target: { value: '300000' } })
  // El campo de abonos abre pre-llenado con el pool registrado (aquí 0):
  // ya no hay que adivinarlo ni escribir «0» para que la simulación arranque.
  expect(screen.getByLabelText(/Abonos previos/, { selector: 'input' })).toHaveValue('0')

  fireEvent.change(screen.getByRole('textbox', { name: 'Cuota inicial (COP)' }), { target: { value: '50000' } })
  fireEvent.change(screen.getByLabelText(/Abonos previos/, { selector: 'input' }), { target: { value: '0' } })
  fireEvent.change(screen.getByLabelText('Notas / observaciones'), { target: { value: 'Soporte cotejado' } })
  expect(await screen.findByRole('row', { name: /Valor de cuota/ })).toHaveTextContent('250.000')
  const resumen = within(screen.getByRole('region', { name: 'Resumen financiero' }))
  expect(resumen.getByText(/^\$\s*70\.000$/)).toBeInTheDocument()
  const botonConfirmar = screen.getByRole('button', { name: 'Guardar cambios' })
  fireEvent.click(botonConfirmar)
  expect(screen.getByRole('alert')).toHaveTextContent('motivo')
  expect(confirmarHistorico).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Motivo del cambio'), { target: { value: 'Cotejo con la tarjeta física' } })
  fireEvent.click(botonConfirmar)
  await waitFor(() => expect(confirmarHistorico).toHaveBeenCalledWith(credito.id, {
    precio: 300000, inicial: 50000, abonosPosterioresALaInicial: 0, version: 4,
    huella: revision.huella, motivo: 'Cotejo con la tarjeta física', tipoCambio: 'CORRECCION', notas: 'Soporte cotejado',
  }))
  await waitFor(() => expect(refrescar).toHaveBeenCalledTimes(1))
  expect(guardar).not.toHaveBeenCalled()
})

it('no ofrece al coordinador la corrección administrativa de cartera', async () => {
  rol = 'COORDINADOR'
  obtener.mockResolvedValue({ ...credito, tipoPrestamo: 'ARTICULO', cargaHistoricaEn: '2026-10-10' })
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  await screen.findByText('Crédito de artículo')
  expect(screen.queryByLabelText(/Abonos previos/, { selector: 'input' })).not.toBeInTheDocument()
})

it('recalcula las cuotas al cambiar la frecuencia de un crédito histórico', async () => {
  rol = 'ADMIN'
  obtener.mockResolvedValue({ ...credito, cargaHistoricaEn: '2026-08-10' })
  const simularPlan = jest.mocked(prestamosService.simularPlanAdministrativo)
  simularPlan.mockRejectedValueOnce(new Error('Fin de prueba'))
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  fireEvent.click(await screen.findByRole('combobox', { name: 'Frecuencia de pago' }))
  fireEvent.click(await screen.findByRole('option', { name: /Quincenal/i }))
  await waitFor(() => expect(simularPlan).toHaveBeenCalledWith(credito.id, expect.objectContaining({
    cantidadCuotas: 3, frecuenciaPago: 'QUINCENAL', version: 4,
  })))
})

it('abre el editor de un crédito pagado sin reactivarlo ni ofrecer reabrirlo', async () => {
  rol = 'ADMIN'
  obtener.mockResolvedValue({ ...credito, estado: 'PAGADO', saldoPendiente: 0,
    cuotas: [{ ...credito.cuotas![0], id: 'cuota-1', montoPagado: 195000, estado: 'PAGADA' }] })
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  expect(await screen.findByLabelText('Capital (COP)')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Reabrir crédito' })).toBeNull()
  expect(prestamosService.confirmarPlanAdministrativo).not.toHaveBeenCalled()
})

it('permite administrar cuotas futuras de efectivo con pagos sin ofrecer una segunda acción de guardado', async () => {
  rol = 'ADMIN'
  obtener.mockResolvedValue({ ...credito, motivoBloqueoPlan: 'El crédito ya tiene pagos.', totalPagado: 195000 })
  const proyeccion = { huella: 'a'.repeat(64), interesTotal: 243000, totalFinal: 1143000, saldoPendiente: 948000,
    cuotasConservadas: 1, cuotaProyectada: 189600, plazoInteresMeses: 1.5,
    cuotas: [{ numeroCuota: 1, fechaVencimiento: '2026-08-08', monto: 195000, montoCapital: 150000, montoInteres: 45000 }] }
  jest.mocked(prestamosService.simularPlanAdministrativo).mockResolvedValue(proyeccion)
  jest.mocked(prestamosService.confirmarPlanAdministrativo).mockResolvedValue(proyeccion)
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  const tasa = await screen.findByLabelText('Tasa mensual (%)')
  expect(tasa).toBeEnabled()
  fireEvent.change(tasa, { target: { value: '18' } })
  const motivo = await screen.findByLabelText('Motivo del cambio')
  fireEvent.change(motivo, { target: { value: 'Nuevo acuerdo con soporte' } })
  fireEvent.click(screen.getByLabelText('Nuevo acuerdo'))
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  await waitFor(() => expect(prestamosService.confirmarPlanAdministrativo).toHaveBeenCalledWith(credito.id, {
    tasaInteres: 18, version: 4, huella: proyeccion.huella, motivo: 'Nuevo acuerdo con soporte', tipoCambio: 'ACUERDO',
  }))
  expect(guardar).not.toHaveBeenCalled()
})

it('pide autorización expresa para el ajuste contable de capital', async () => {
  rol = 'SUPER_ADMINISTRADOR'
  obtener.mockResolvedValue({ ...credito, motivoBloqueoPlan: 'El crédito ya tiene pagos.', totalPagado: 195000 })
  const plan = {
    huella: 'b'.repeat(64), interesTotal: 270000, totalFinal: 1190000, saldoPendiente: 995000,
    cuotaProyectada: 200000, plazoInteresMeses: 1.5, cuotasConservadas: 1,
    ajusteCartera: { diferenciaCapital: 20000 },
    cuotas: [{ numeroCuota: 1, fechaVencimiento: '2026-08-08', monto: 195000, montoCapital: 150000, montoInteres: 45000 }],
  }
  jest.mocked(prestamosService.simularPlanAdministrativo).mockResolvedValue(plan)
  jest.mocked(prestamosService.confirmarPlanAdministrativo).mockResolvedValue(plan)
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  fireEvent.change(await screen.findByLabelText('Capital (COP)'), { target: { value: '920000' } })
  const confirmacion = await screen.findByRole('checkbox', { name: /soportes justifican/ })
  const guardarCambios = screen.getByRole('button', { name: 'Guardar cambios' })
  expect(guardarCambios).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Motivo del cambio'), { target: { value: 'Cotejado con el desembolso' } })
  fireEvent.click(confirmacion)
  fireEvent.click(guardarCambios)
  await waitFor(() => expect(prestamosService.confirmarPlanAdministrativo).toHaveBeenCalledWith(credito.id, {
    monto: 920000, version: 4, huella: plan.huella, motivo: 'Cotejado con el desembolso',
    tipoCambio: 'CORRECCION', autorizaAjusteCartera: true,
  }))
})

it('permite reconstruir el plan de un efectivo histórico fijando el capital importado', async () => {
  rol = 'ADMIN'
  obtener.mockResolvedValue({ ...credito, cargaHistoricaEn: '2026-10-10', motivoBloqueoPlan: 'El crédito ya tiene pagos.', totalPagado: 240000 })
  const plan = {
    huella: 'c'.repeat(64), interesTotal: 120000, totalFinal: 720000, saldoPendiente: 480000,
    cuotaProyectada: 144000, plazoInteresMeses: 1, cuotasConservadas: 0,
    cuotas: [{ numeroCuota: 1, fechaVencimiento: '2026-08-08', monto: 144000, montoCapital: 120000, montoInteres: 24000 }],
  }
  const simularPlan = jest.mocked(prestamosService.simularPlanAdministrativo)
  const confirmarPlan = jest.mocked(prestamosService.confirmarPlanAdministrativo)
  simularPlan.mockResolvedValue(plan)
  confirmarPlan.mockResolvedValue(plan)
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  // Corregir el capital importado no deshabilita la reconstrucción del plan.
  fireEvent.change(await screen.findByLabelText('Capital (COP)'), { target: { value: '600000' } })
  const reconstruir = await screen.findByRole('checkbox', { name: /Reconstruir el plan completo/ })
  expect(reconstruir).toBeEnabled()
  fireEvent.click(reconstruir)
  // El capital real viaja en la petición de reconstrucción.
  await waitFor(() => expect(simularPlan).toHaveBeenCalledWith(credito.id, expect.objectContaining({
    monto: 600000, reconstruirPlan: true,
  })))
  const confirmacion = await screen.findByRole('checkbox', { name: /soportes justifican/ })
  fireEvent.change(screen.getByLabelText('Motivo del cambio'), { target: { value: 'Capital tomado de la tarjeta física' } })
  fireEvent.click(confirmacion)
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  await waitFor(() => expect(confirmarPlan).toHaveBeenCalledWith(credito.id, expect.objectContaining({
    monto: 600000, reconstruirPlan: true, version: 4, huella: plan.huella,
    motivo: 'Capital tomado de la tarjeta física', tipoCambio: 'CORRECCION', autorizaAjusteCartera: true,
  })))
  expect(guardar).not.toHaveBeenCalled()
})

it('muestra primero los importes registrados y conserva la mora al simular y guardar', async () => {
  simular.mockResolvedValue({
    interesTotal: 243000, totalFinal: 1143000, cuotaProyectada: 190500, plazoInteresMeses: 1.5,
    cuotas: [{ numeroCuota: 1, fechaVencimiento: '2026-08-08', monto: 190500, montoCapital: 150000, montoInteres: 40500 }],
  })
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)

  await screen.findByText('En mora')
  expect(screen.getByText('Préstamo en efectivo')).toBeInTheDocument()
  expect(screen.getByLabelText('Plazo (meses)')).toHaveValue('1,5')
  expect(screen.getByText('Guardado redondeado: 2 meses')).toBeInTheDocument()
  const resumen = within(screen.getByRole('region', { name: 'Resumen financiero' }))
  const plan = within(screen.getByRole('region', { name: 'Plan de cuotas' }))
  const submit = screen.getByRole('button', { name: 'Guardar cambios' })
  expect(resumen.getByText(/^\$\s*270\.000$/)).toBeInTheDocument()
  expect(plan.getByText('08/08/2026')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^(Activo|Pendiente)/ })).not.toBeInTheDocument()
  expect(simular).not.toHaveBeenCalled()

  fireEvent.change(screen.getByLabelText('Tasa mensual (%)'), { target: { value: '18' } })
  expect(submit).toBeDisabled()
  expect(resumen.queryByText(/^\$\s*270\.000$/)).not.toBeInTheDocument()
  expect(await resumen.findByText(/^\$\s*243\.000$/)).toBeInTheDocument()
  expect(resumen.getByText(/Registrado:.*270\.000/)).toBeInTheDocument()
  expect(plan.getByText(/190\.500/)).toBeInTheDocument()
  fireEvent.click(plan.getByRole('button', { name: /^Registrado$/ }))
  expect(plan.getByText(/195\.000/)).toBeInTheDocument()
  expect(plan.queryByText(/190\.500/)).not.toBeInTheDocument()
  fireEvent.click(plan.getByRole('button', { name: /^Proyectado$/ }))
  expect(plan.getByText(/190\.500/)).toBeInTheDocument()
  expect(simular).toHaveBeenCalledWith(credito.id, { tasaInteres: 18, version: 4 })
  expect(screen.getByText('En mora')).toBeInTheDocument()

  fireEvent.click(submit)
  await waitFor(() => expect(guardar).toHaveBeenCalledWith(credito.id, { tasaInteres: 18, version: 4 }))
})

it('deja escoger dos meses aunque ese sea el entero redondeado que ya estaba en la base', async () => {
  simular.mockResolvedValue({
    interesTotal: 360000, totalFinal: 1260000, cuotaProyectada: 210000, plazoInteresMeses: 2,
    cuotas: [{ numeroCuota: 1, fechaVencimiento: '2026-08-08', monto: 210000, montoCapital: 150000, montoInteres: 60000 }],
  })
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  const plazo = await screen.findByLabelText('Plazo (meses)')
  expect(plazo).toHaveValue('1,5')

  fireEvent.change(plazo, { target: { value: '2' } })
  await waitFor(() => expect(simular).toHaveBeenCalledWith(credito.id, { cantidadCuotas: 8, plazoMeses: 2, version: 4 }))
  const resumen = within(screen.getByRole('region', { name: 'Resumen financiero' }))
  expect(await resumen.findByText(/^\$\s*360\.000$/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  await waitFor(() => expect(guardar).toHaveBeenCalledWith(credito.id, { cantidadCuotas: 8, plazoMeses: 2, version: 4 }))
})

it('identifica un crédito de artículo y no ofrece condiciones de interés', async () => {
  obtener.mockResolvedValue({ ...credito, tipoPrestamo: 'ARTICULO', cuotaInicial: 200000, interesTotal: 0 })
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)

  expect(await screen.findByText('Crédito de artículo')).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: /^Cuota inicial \(COP\)/ })).toHaveValue('200.000')
  expect(screen.queryByRole('combobox', { name: 'Tipo de interés' })).not.toBeInTheDocument()
})

it('marca la condición inválida y bloquea la proyección y el guardado', async () => {
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)
  const cuotas = await screen.findByLabelText('Número de cuotas')
  fireEvent.change(cuotas, { target: { value: '1001' } })

  expect(cuotas).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('alert')).toHaveTextContent('Ingresa entre 1 y 1.000 cuotas.')
  expect(screen.getByText('Datos por corregir', { selector: '[role="status"]' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
  expect(simular).not.toHaveBeenCalled()
  expect(guardar).not.toHaveBeenCalled()
})

it('ofrece solo los dos tipos vigentes y no cambia uno histórico al guardar las notas', async () => {
  obtener.mockResolvedValue({ ...credito, tipoAmortizacion: TipoAmortizacion.FRANCESA })
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)

  const tipo = await screen.findByRole('combobox', { name: 'Tipo de interés' })
  expect(tipo).toHaveTextContent('Francesa (histórica)')
  fireEvent.click(tipo)
  const opciones = await screen.findAllByRole('option')
  expect(opciones.map((opcion) => opcion.textContent?.trim())).toEqual(['Interés Simple', 'Amortización'])
  fireEvent.keyDown(tipo, { key: 'Escape' })

  fireEvent.change(screen.getByLabelText('Notas / observaciones'), { target: { value: 'Nota histórica' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  await waitFor(() => expect(guardar).toHaveBeenCalledWith(credito.id, { notas: 'Nota histórica', version: 4 }))
  expect(simular).not.toHaveBeenCalled()
})

it('permite cambiar notas sin proyectar ni modificar las condiciones de un crédito con pagos', async () => {
  rol = 'ADMIN'
  obtener.mockResolvedValue({ ...credito, motivoBloqueoPlan: 'El crédito ya tiene pagos. Solo se pueden editar las observaciones.' })
  render(<EditarPrestamoModal id={credito.id} onClose={jest.fn()} />)

  await screen.findByText(/El ajuste del plan conserva/)
  expect(screen.getByLabelText('Capital (COP)')).toBeEnabled()
  const notas = screen.getByLabelText('Notas / observaciones')
  expect(notas).toBeEnabled()
  fireEvent.change(notas, { target: { value: 'Visita realizada' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  await waitFor(() => expect(guardar).toHaveBeenCalledWith(credito.id, { notas: 'Visita realizada', version: 4 }))
  expect(simular).not.toHaveBeenCalled()
})
