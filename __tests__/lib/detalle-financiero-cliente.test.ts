import {
  calcularDeudaVencidaFromCuotas,
  textoCuotasDePagoCliente,
} from '@/lib/clientes/detalle-financiero'
import type { CuotaOperativa } from '@/lib/types/cobranza'
import type { PagoDeCliente } from '@/services/clientes-service'

const pago = (detalles: PagoDeCliente['detalles']): PagoDeCliente => ({
  id: 'pago-1',
  numeroPago: 'PAG-1',
  fechaPago: '2026-11-18T10:00:00-05:00',
  montoTotal: '50000',
  metodoPago: 'EFECTIVO',
  detalles,
})

describe('textoCuotasDePagoCliente', () => {
  it('muestra todas las cuotas afectadas por el pago', () => {
    expect(
      textoCuotasDePagoCliente(
        pago([{ cuota: { numeroCuota: 2 } }, { cuota: { numeroCuota: 3 } }]),
      ),
    ).toBe('2, 3')
  })

  it('no inventa la cuota uno cuando falta el vinculo', () => {
    expect(textoCuotasDePagoCliente(pago([]))).toBe('—')
  })
})

describe('calcularDeudaVencidaFromCuotas', () => {
  const HOY = '2026-06-15'

  it('suma la deuda vencida y separa los intereses de mora', () => {
    const cuotas: CuotaOperativa[] = [
      {
        estado: 'VENCIDA',
        monto: 100_000,
        montoPagado: 20_000,
        montoInteresMora: 3_000,
        fechaVencimiento: '2026-06-01',
      },
      {
        estado: 'PENDIENTE',
        monto: 100_000,
        montoPagado: 0,
        montoInteresMora: 5_000,
        fechaVencimiento: '2026-06-05',
      },
    ]

    expect(calcularDeudaVencidaFromCuotas(cuotas, HOY)).toEqual({
      cuotasVencidas: 2,
      saldoVencido: 180_000,
      interesesMora: 8_000,
    })
  })

  it('una cuota que vence HOY no cuenta como vencida', () => {
    const cuotas: CuotaOperativa[] = [
      { estado: 'PENDIENTE', monto: 50_000, montoPagado: 0, fechaVencimiento: HOY },
    ]

    expect(calcularDeudaVencidaFromCuotas(cuotas, HOY)).toEqual({
      cuotasVencidas: 0,
      saldoVencido: 0,
      interesesMora: 0,
    })
  })

  it('la prórroga manda sobre la fecha original', () => {
    const cuotas: CuotaOperativa[] = [
      {
        estado: 'PRORROGADA',
        monto: 50_000,
        montoPagado: 0,
        fechaVencimiento: '2026-06-01',
        fechaVencimientoProrroga: '2026-07-01',
      },
    ]

    expect(calcularDeudaVencidaFromCuotas(cuotas, HOY).cuotasVencidas).toBe(0)
  })

  it('no cuenta las cuotas ya pagadas', () => {
    const cuotas: CuotaOperativa[] = [
      { estado: 'PAGADA', monto: 50_000, montoPagado: 50_000, fechaVencimiento: '2026-06-01' },
    ]

    expect(calcularDeudaVencidaFromCuotas(cuotas, HOY)).toEqual({
      cuotasVencidas: 0,
      saldoVencido: 0,
      interesesMora: 0,
    })
  })
})
