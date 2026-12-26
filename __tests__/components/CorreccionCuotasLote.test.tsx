import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import DetallePrestamo, { type PrestamoDetalle } from '@/components/prestamos/DetallePrestamo'

import { prestamosService } from '@/services/prestamos-service'
jest.mock('@/services/prestamos-service', () => ({
  prestamosService: {
    reversarCargoProrroga: jest.fn(),
    simularPlanAdministrativo: jest.fn(),
    confirmarPlanAdministrativo: jest.fn(),
    corregirFechaCuota: jest.fn(),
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

test('la cuota histórica con recibo permite ajustar el total sin editar la fecha del cobro', async () => {
  jest.clearAllMocks()
  const simular = jest.mocked(prestamosService.simularPlanAdministrativo)
  simular.mockResolvedValue({ huella: 'd'.repeat(64), correccionesCuotas: [] } as never)
  const historico: PrestamoDetalle = {
    ...credito, cargaHistoricaEn: '2026-01-01', totalPagado: 50000, saldoPendiente: 830000,
    cuotas: credito.cuotas.map((c, i) => i === 0 ? {
      ...c, estado: 'PARCIAL', tienePagoReal: true, montoCobrosVigentes: 50000,
      montoPagado: 50000, fechaPago: '2026-01-15T12:00:00-05:00',
    } : c),
  }
  render(<DetallePrestamo onCorregirCuota={jest.fn()} prestamo={historico} />)
  fireEvent.click(screen.getAllByRole('button', { name: /Corregir varias cuotas/i })[0])
  fireEvent.click(screen.getByRole('button', { name: 'Quitar la corrección 2' }))
  expect(screen.getByText(/50\.000 en recibos vigentes/)).toBeVisible()
  expect(screen.getByLabelText(/Fecha de pago \/ abono/i)).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Abonado total'), { target: { value: '80.000' } })
  fireEvent.change(screen.getByPlaceholderText(/la importación asumió abonos/i), {
    target: { value: 'Abono de la tarjeta anterior' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar corrección' }))
  await waitFor(() => expect(simular).toHaveBeenCalledTimes(1))
  expect(simular.mock.calls[0][1].correccionesCuotas).toEqual([
    { cuotaId: 'cuota-1', montoCapital: 220000, montoInteres: 0, montoPagado: 80000 },
  ])
  expect(simular.mock.calls[0][1].fechasCuotas).toBeUndefined()
})

test('las cuotas 1 y 4 admiten un importe y una fecha en una sola confirmación', async () => {
  jest.clearAllMocks()
  const simular = jest.mocked(prestamosService.simularPlanAdministrativo)
  const confirmar = jest.mocked(prestamosService.confirmarPlanAdministrativo)
  simular.mockResolvedValue({
    huella: 'c'.repeat(64),
    fechasCuotas: [{
      cuotaId: 'cuota-4', numeroCuota: 4,
      antes: { vencimiento: '2026-01-15', abono: null },
      despues: { vencimiento: '2026-01-20', abono: null },
    }],
  } as never)
  confirmar.mockResolvedValue({} as never)
  render(<DetallePrestamo onCorregirCuota={jest.fn()} prestamo={credito} />)
  fireEvent.click(screen.getAllByRole('button', { name: /Corregir varias cuotas/i })[0])
  fireEvent.click(screen.getAllByRole('combobox', { name: 'Cuota a corregir' })[1])
  fireEvent.click(await screen.findByRole('option', { name: /Cuota 4 ·/ }))
  const cuarta = screen.getByText(/Corrección 2 · cuota 4/).closest('fieldset')!
  fireEvent.click(within(cuarta).getByLabelText(/Fecha de vencimiento/i))
  fireEvent.click(await screen.findByRole('button', { name: /20 de enero de 2026/i }))
  fireEvent.change(screen.getAllByLabelText(/Obligación de la cuota/i)[0], { target: { value: '200.000' } })
  fireEvent.change(screen.getByPlaceholderText(/la importación asumió abonos/i), {
    target: { value: 'Corrección de la tarjeta física' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar corrección' }))
  expect(await screen.findByText(/Vencimiento: .*→/)).toBeVisible()
  const datos = simular.mock.calls[0][1]
  expect(datos.correccionesCuotas).toHaveLength(1)
  expect(datos.fechasCuotas).toEqual([{ cuotaId: 'cuota-4', nuevaFechaVencimiento: '2026-01-20' }])
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo que los soportes justifican/i }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar corrección' }))
  await waitFor(() => expect(confirmar).toHaveBeenCalledTimes(1))
  expect(confirmar.mock.calls[0][1]).toMatchObject({ ...datos, huella: 'c'.repeat(64) })
  expect(prestamosService.corregirFechaCuota).not.toHaveBeenCalled()
})

test('el lote corrige solo las cuotas elegidas: no expande a las siguientes', async () => {
  jest.clearAllMocks()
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

  // Cambiar la obligación de la cuota 1: solo ella viaja en la corrección.
  const capital = screen.getByLabelText(/Obligación de la cuota/i)
  fireEvent.change(capital, { target: { value: '200.000' } })

  // Guardar → simulación → confirmar.
  fireEvent.click(screen.getByRole('button', { name: 'Guardar corrección' }))
  await waitFor(() => expect(simular).toHaveBeenCalled())

  const enviadas = simular.mock.calls[0][1].correccionesCuotas!
  expect(enviadas).toHaveLength(1)
  expect(enviadas[0].cuotaId).toBe('cuota-1')
  expect(enviadas[0].montoCapital).toBe(200000)

  // La revisión exige autorizar el cambio antes de confirmar.
  fireEvent.click(await screen.findByRole('checkbox', { name: /Confirmo que los soportes justifican/i }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar corrección' }))
  await waitFor(() => expect(confirmar).toHaveBeenCalled())
  const confirmadas = confirmar.mock.calls[0][1].correccionesCuotas!
  expect(confirmadas).toHaveLength(1)
})

// Caso Verónica: cuotas de capital $125.000 + interés $25.000 = obligación
// $150.000. Escribir «160.000» debe dejar la obligación en 160 (capital
// 135 + interés 25), no en 185.
const creditoConInteres: PrestamoDetalle = {
  ...credito,
  id: 'credito-interes',
  cuotas: [1, 2, 3].map((n) => ({
    numero: n, id: `cuota-i${n}`, fecha: '2026-01-15',
    monto: 150000, montoCapital: 125000, montoInteres: 25000, montoPagado: 0,
    estado: 'PENDIENTE',
  })),
}

test('la obligación editada es el total: el interés no la infla', async () => {
  const simular = jest.mocked(prestamosService.simularPlanAdministrativo)
  simular.mockResolvedValue({ huella: 'b'.repeat(64), correccionesCuotas: [] } as never)

  render(<DetallePrestamo onCorregirCuota={jest.fn()} prestamo={creditoConInteres} />)

  fireEvent.click(screen.getAllByRole('button', { name: /Corregir varias cuotas/i })[0])
  fireEvent.click(screen.getByRole('button', { name: 'Quitar la corrección 2' }))
  fireEvent.change(screen.getByPlaceholderText(/la importación asumió abonos/i), {
    target: { value: 'Ajuste de la obligación de las cuotas' },
  })

  // La cuota 1 ya viene con obligación 150.000: escribir otro valor (160.000)
  // debe producir obligación 160 = capital 135 + interés 25, no 185.
  const obligacion = screen.getByLabelText(/Obligación de la cuota/i)
  fireEvent.change(obligacion, { target: { value: '160.000' } })

  fireEvent.click(screen.getByRole('button', { name: 'Guardar corrección' }))
  await waitFor(() => expect(simular).toHaveBeenCalled())

  const enviadas = simular.mock.calls.at(-1)![1].correccionesCuotas!
  expect(enviadas).toHaveLength(1)
  expect(enviadas[0].cuotaId).toBe('cuota-i1')
  expect(enviadas[0].montoCapital).toBe(135000)
  expect(enviadas[0].montoInteres).toBe(25000)
})
