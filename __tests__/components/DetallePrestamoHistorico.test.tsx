import { render, screen, within } from '@testing-library/react'
import DetallePrestamo, { type PrestamoDetalle } from '@/components/prestamos/DetallePrestamo'

jest.mock('@/services/prestamos-service', () => ({
  prestamosService: { reversarCargoProrroga: jest.fn() },
}))
jest.mock('@/components/cliente/ClientePortalModal', () => ({ __esModule: true, default: () => null }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { rol: 'ADMIN' } }) }))
jest.mock('@/components/providers/NotificationProvider', () => ({
  useNotification: () => ({ showNotification: jest.fn() }),
}))

const base: PrestamoDetalle = {
  id: 'credito-historico', clienteId: 'cliente-1', clienteNombre: 'Gerlin Padilla Ortiz',
  clienteDni: '1077465473', tipoPrestamo: 'ARTICULO', estado: 'ACTIVO',
  fechaInicio: '2026-08-31', fechaVencimiento: '2027-01-19', duracion: '5 meses',
  frecuencia: 'QUINCENAL', tasaInteres: 0, interesTotal: 0,
  montoPrestamo: 2200000, montoTotal: 2570000, precioVentaArticulo: 2570000,
  cuotaInicial: 370000, totalPagado: 1957000, saldoPendiente: 613000, cuotas: [],
}

// Plan tipo Gerlin: 10 cuotas de $220.000, 7 pagadas, la 8 parcial ($47.000).
const cuotasGerlin = Array.from({ length: 10 }, (_, i) => {
  const numero = i + 1
  const pagado = numero <= 7 ? 220000 : numero === 8 ? 47000 : 0
  return {
    numero, id: `c${numero}`, fecha: '2026-09-15', monto: 220000, montoPagado: pagado,
    estado: pagado >= 220000 ? 'PAGADA' : pagado > 0 ? 'PARCIAL' : 'PENDIENTE',
  }
})

test('crédito histórico muestra cómo se repartió el abonado por cuota', () => {
  render(<DetallePrestamo prestamo={{ ...base, cargaHistoricaEn: '2026-11-28', cuotas: cuotasGerlin }} />)
  const bloque = screen.getByText('Cómo se repartió el abonado').closest('div')!.parentElement!
  expect(within(bloque as HTMLElement).getByText(/1\.587\.000/)).toBeInTheDocument()
  expect(within(bloque as HTMLElement).getByText(/7\/10 completas/)).toBeInTheDocument()
  expect(within(bloque as HTMLElement).getByText(/cuota #8 con/)).toBeInTheDocument()
  // Una franja por cuota, con su detalle para lectores de pantalla.
  const barra = screen.getByRole('img', { name: /repartido en 10 cuotas/ })
  expect(barra.children).toHaveLength(10)
  expect(within(barra as HTMLElement).getByText(/Cuota #8: \$ ?47\.000/)).toBeInTheDocument()
})

test('sin carga histórica no aparece la distribución del abonado', () => {
  render(<DetallePrestamo prestamo={{ ...base, cuotas: cuotasGerlin }} />)
  expect(screen.queryByText('Cómo se repartió el abonado')).toBeNull()
})

test('crédito histórico sin abonos en cuotas no muestra la distribución', () => {
  const sinAbono = cuotasGerlin.map((c) => ({ ...c, montoPagado: 0, estado: 'PENDIENTE' }))
  render(<DetallePrestamo prestamo={{ ...base, cargaHistoricaEn: '2026-11-28', cuotas: sinAbono }} />)
  expect(screen.queryByText('Cómo se repartió el abonado')).toBeNull()
})
