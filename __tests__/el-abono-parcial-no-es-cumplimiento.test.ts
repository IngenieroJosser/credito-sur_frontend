/**
 * Un abono parcial es gestión con recaudo; no es cumplimiento de la cuota.
 *
 * ── El caso ─────────────────────────────────────────────────────────────────
 *
 * Cuota exigible $36.000, abono aplicado $5.000, saldo pendiente $31.000:
 * gestión con recaudo realizada, cumplimiento financiero parcial. El cliente
 * NO puede representarse como completamente pagado.
 *
 * ── Qué estaba mal, medido ──────────────────────────────────────────────────
 *
 * `lib/rutas/map-daily-visits-to-visitas.ts` —el mapeador que alimenta las
 * tablas de administrador, coordinador y supervisor— ponía `'pagado'` con
 * CUALQUIER recaudo (`recaudadoDelDia > 0`) y, dos pasos más abajo, pintaba el
 * saldo de ese crédito en 0. El cobrador, con la regla compartida, veía al
 * mismo cliente pendiente el mismo día.
 *
 * `lib/ruta-visitas-mapper.ts` tenía el defecto contrario: decidía solo por el
 * saldo del crédito y no miraba lo recaudado hoy, así que una visita ya
 * atendida salía «pendiente».
 *
 * ── La decisión que NO cambia ───────────────────────────────────────────────
 *
 * Cumplir es cubrir la cuota completa, sin tolerancia de un peso (commit
 * 1208fe63). Lo vigila `lo-pagado-se-decide-en-un-solo-sitio.test.ts` y aquí
 * se vuelve a fijar sobre la clasificación.
 */
import {
  clasificarCumplimientoDeLaObligacion,
  estadoDeVisitaSegunCumplimiento,
} from '@/lib/rutas-core'

const clasificar = clasificarCumplimientoDeLaObligacion

describe('el caso del acuerdo: cuota 36.000, abono 5.000', () => {
  const caso = { saldoTotal: 480_000, recaudadoHoy: 5_000, montoCuotaExigible: 36_000 }

  it('el cumplimiento es parcial', () => {
    expect(clasificar(caso)).toBe('parcial')
  })

  it('el estado es «gestionado», no «pagado»', () => {
    expect(estadoDeVisitaSegunCumplimiento({ cumplimiento: clasificar(caso) })).toBe('gestionado')
  })

  it('y con mora encima sigue siendo «gestionado»: la gestión manda sobre la mora', () => {
    expect(
      estadoDeVisitaSegunCumplimiento({ cumplimiento: clasificar(caso), hayMora: true }),
    ).toBe('gestionado')
  })
})

describe('las cinco cosas que se confundían en una palabra', () => {
  it('sin recaudo y al día: pendiente', () => {
    expect(
      estadoDeVisitaSegunCumplimiento({
        cumplimiento: clasificar({ saldoTotal: 480_000, montoCuotaExigible: 36_000 }),
      }),
    ).toBe('pendiente')
  })

  it('sin recaudo y vencida: en mora, y la política de mora no la toca esta regla', () => {
    expect(
      estadoDeVisitaSegunCumplimiento({
        cumplimiento: clasificar({ saldoTotal: 480_000, montoCuotaExigible: 36_000 }),
        hayMora: true,
      }),
    ).toBe('en_mora')
  })

  it('cuota cubierta: pagado', () => {
    expect(
      clasificar({ saldoTotal: 480_000, recaudadoHoy: 36_000, montoCuotaExigible: 36_000 }),
    ).toBe('completo')
  })

  it('crédito liquidado: pagado aunque hoy no se cobrara nada', () => {
    expect(clasificar({ saldoTotal: 0, recaudadoHoy: 0, montoCuotaExigible: 36_000 })).toBe(
      'completo',
    )
  })
})

describe('los importes', () => {
  it('un peso de menos NO es cumplimiento: es la decisión de 1208fe63', () => {
    expect(
      clasificar({ saldoTotal: 480_000, recaudadoHoy: 35_999, montoCuotaExigible: 36_000 }),
    ).toBe('parcial')
  })

  it('el peso que falta tampoco con abonos acumulados', () => {
    const abonos = [20_000, 15_999]
    expect(
      clasificar({
        saldoTotal: 480_000,
        recaudadoHoy: abonos.reduce((a, b) => a + b, 0),
        montoCuotaExigible: 36_000,
      }),
    ).toBe('parcial')
  })

  it('los abonos acumulados que SÍ cubren la cuota la cierran', () => {
    expect(
      clasificar({ saldoTotal: 480_000, recaudadoHoy: 36_000, montoCuotaExigible: 36_000 }),
    ).toBe('completo')
  })

  it('cobrar de más cierra, no deja la visita abierta', () => {
    expect(
      clasificar({ saldoTotal: 480_000, recaudadoHoy: 40_000, montoCuotaExigible: 36_000 }),
    ).toBe('completo')
  })

  it('un saldo de un peso en el crédito NO cierra la cuota del día', () => {
    expect(clasificar({ saldoTotal: 1, recaudadoHoy: 0, montoCuotaExigible: 36_000 })).toBe(
      'sin_recaudo',
    )
  })
})

describe('lo que manda el servidor', () => {
  it('con el pendiente de la cuota en 0 y recaudo, está cumplida', () => {
    // `montoMetaOperativaPendiente` llega ya neto de pagos: es la cifra con la
    // que decide el backend.
    expect(
      clasificar({
        saldoTotal: 480_000,
        recaudadoHoy: 36_000,
        montoCuotaExigible: 0,
        saldoPendienteDeLaCuota: 0,
      }),
    ).toBe('completo')
  })

  it('con el pendiente de la cuota todavía vivo, es parcial', () => {
    expect(
      clasificar({
        saldoTotal: 480_000,
        recaudadoHoy: 30_000,
        montoCuotaExigible: 6_000,
        saldoPendienteDeLaCuota: 6_000,
      }),
    ).toBe('parcial')
  })

  it('una cuota PAGADA cierra la obligación evaluada', () => {
    expect(clasificar({ saldoTotal: 480_000, estadoCuota: 'PAGADA' })).toBe('completo')
  })

  it('`cubiertaPorPagoJornada` cierra: lo dice el backend', () => {
    expect(clasificar({ saldoTotal: 480_000, cubiertaPorPagoJornada: true })).toBe('completo')
  })

  it('un pendiente de cuota en 0 SIN recaudo no cierra nada', () => {
    // Una cuota reprogramada deja el exigible de hoy en 0, y «nada exigible»
    // no es «pagado».
    expect(
      clasificar({ saldoTotal: 480_000, recaudadoHoy: 0, saldoPendienteDeLaCuota: 0 }),
    ).toBe('sin_recaudo')
  })
})

describe('varios créditos y varias obligaciones en la misma jornada', () => {
  it('cada obligación se clasifica por su cuenta', () => {
    const jornada = [
      { saldoTotal: 480_000, recaudadoHoy: 36_000, montoCuotaExigible: 36_000 },
      { saldoTotal: 300_000, recaudadoHoy: 5_000, montoCuotaExigible: 36_000 },
      { saldoTotal: 300_000, recaudadoHoy: 0, montoCuotaExigible: 20_000 },
    ]
    expect(jornada.map(clasificar)).toEqual(['completo', 'parcial', 'sin_recaudo'])
  })
})

describe('sin conexión y después de sincronizar', () => {
  it('un abono encolado sin red es parcial, igual que en línea', () => {
    expect(
      clasificar({ saldoTotal: 480_000, recaudadoHoy: 5_000, montoCuotaExigible: 36_000 }),
    ).toBe('parcial')
  })

  it('al sincronizar, el saldo que devuelve el servidor manda', () => {
    expect(
      clasificar({ saldoTotal: 0, recaudadoHoy: 5_000, montoCuotaExigible: 36_000 }),
    ).toBe('completo')
  })
})

describe('datos sucios', () => {
  it('un importe que no es número no cuenta como recaudo', () => {
    expect(
      clasificar({
        saldoTotal: 480_000,
        recaudadoHoy: 'cinco mil',
        montoCuotaExigible: 36_000,
      }),
    ).toBe('sin_recaudo')
  })

  it('una cadena vacía en el pendiente del servidor no se lee como cero', () => {
    expect(
      clasificar({
        saldoTotal: 480_000,
        recaudadoHoy: 5_000,
        montoCuotaExigible: 36_000,
        saldoPendienteDeLaCuota: '',
      }),
    ).toBe('parcial')
  })
})
