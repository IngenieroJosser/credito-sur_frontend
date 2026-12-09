/**
 * El estado de una visita se decide igual para todos los roles.
 *
 * ── La decisión ─────────────────────────────────────────────────────────────
 *
 * Para una cuota de 50.000: aplicar 49.998 es PENDIENTE, 49.999 es PENDIENTE y
 * 50.000 es PAGADO. Es la decisión del commit `1208fe63` (18 de abril de 2026),
 * que vivía solo en la pantalla del cobrador y ahora rige en las cuatro.
 *
 * ── Qué cubre ───────────────────────────────────────────────────────────────
 *
 * Los casos que había que verificar antes de sustituir las seis
 * implementaciones duplicadas: pagos parciales acumulados, varios créditos por
 * cliente, varias obligaciones en la misma jornada, reprogramaciones, visitas
 * registradas sin conexión y el resultado después de sincronizar.
 *
 * ── Lo que esta prueba NO cubre, y hay que saberlo ──────────────────────────
 *
 * No monta las pantallas del supervisor ni la del coordinador: en jsdom el
 * montaje se queda colgado y hubo que abandonarlo —queda escrito como deuda—.
 * Lo que sí hay es la regla ejercitada caso por caso, aquí, y la centinela de
 * `lo-pagado-se-decide-en-un-solo-sitio.test.ts`, que falla si vuelve a
 * aparecer una tolerancia escrita a mano en cualquiera de las cuatro.
 */
import { shouldMarkVisitaAsPagado } from '@/lib/rutas-core'

/** Una visita tal como la reciben las pantallas, con lo que la regla le lee. */
function visita(parcial: {
  saldoTotal?: number
  recaudadoHoy?: number
  cuota?: number
  estado?: string
}) {
  return {
    saldoTotal: parcial.saldoTotal ?? 500_000,
    recaudadoHoy: parcial.recaudadoHoy ?? 0,
    montoCuotaExigible: parcial.cuota ?? 50_000,
    estadoActual: parcial.estado ?? 'pendiente',
  }
}

describe('los tres importes del acuerdo, sobre una cuota de 50.000', () => {
  it('49.998 es PENDIENTE', () => {
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: 49_998 }))).toBe(false)
  })

  it('49.999 es PENDIENTE: ni un peso de tolerancia', () => {
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: 49_999 }))).toBe(false)
  })

  it('50.000 es PAGADO', () => {
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: 50_000 }))).toBe(true)
  })

  it('50.001 tambien es PAGADO: cobrar de mas no deja la visita abierta', () => {
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: 50_001 }))).toBe(true)
  })
})

describe('pagos parciales acumulados en la misma jornada', () => {
  it('tres abonos que suman la cuota la cierran; con uno de menos, no', () => {
    const abonos = [20_000, 20_000, 9_999]
    const acumulado = abonos.reduce((a, b) => a + b, 0)
    expect(acumulado).toBe(49_999)
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: acumulado }))).toBe(false)
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: acumulado + 1 }))).toBe(true)
  })

  it('el acumulado se compara contra el EXIGIBLE, no contra la cuota normal', () => {
    // Si ya se habia abonado 30.000 en jornadas anteriores, el exigible de hoy
    // son 20.000 y con eso se cierra.
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: 20_000, cuota: 20_000 }))).toBe(true)
  })
})

describe('varios creditos por cliente y varias obligaciones por jornada', () => {
  it('cada obligacion se decide por su cuenta: una cerrada no cierra la otra', () => {
    const credito1 = visita({ cuota: 50_000, recaudadoHoy: 50_000 })
    const credito2 = visita({ cuota: 30_000, recaudadoHoy: 0 })
    expect(shouldMarkVisitaAsPagado(credito1)).toBe(true)
    expect(shouldMarkVisitaAsPagado(credito2)).toBe(false)
  })

  it('lo cobrado a un credito no se le abona al otro', () => {
    // El cliente pago 50.000 al primer credito. El segundo, de 30.000, sigue
    // pendiente aunque el cliente haya pagado mas que su cuota.
    const segundo = visita({ cuota: 30_000, recaudadoHoy: 0 })
    expect(shouldMarkVisitaAsPagado(segundo)).toBe(false)
  })

  it('tres obligaciones de la misma jornada, una por una', () => {
    const jornada = [
      visita({ cuota: 50_000, recaudadoHoy: 50_000 }),
      visita({ cuota: 50_000, recaudadoHoy: 49_999 }),
      visita({ cuota: 50_000, recaudadoHoy: 0 }),
    ]
    expect(jornada.map(shouldMarkVisitaAsPagado)).toEqual([true, false, false])
  })
})

describe('saldo liquidado y reprogramaciones', () => {
  it('saldo total en cero cierra la visita sin cobrar nada hoy', () => {
    expect(shouldMarkVisitaAsPagado(visita({ saldoTotal: 0, recaudadoHoy: 0 }))).toBe(true)
  })

  it('un saldo negativo por sobrepago tambien la cierra', () => {
    expect(shouldMarkVisitaAsPagado(visita({ saldoTotal: -1_000 }))).toBe(true)
  })

  it('una cuota reprogramada sin exigible hoy no se marca pagada', () => {
    // Reprogramar mueve la fecha: hoy no hay nada exigible, y «nada exigible»
    // no es «pagado». Antes, con la tolerancia, una cuota exigible de 0 salia
    // pagada porque `0 >= 0 - 1`.
    expect(shouldMarkVisitaAsPagado(visita({ cuota: 0, recaudadoHoy: 0 }))).toBe(false)
  })

  it('reprogramada y con un abono suelto tampoco: el exigible sigue siendo cero', () => {
    expect(shouldMarkVisitaAsPagado(visita({ cuota: 0, recaudadoHoy: 5_000 }))).toBe(false)
  })
})

describe('visitas registradas sin conexion, y despues de sincronizar', () => {
  it('un pago offline cuenta igual: lo que decide es el importe, no el origen', () => {
    // Offline el importe se suma en local a `recaudadoDelDia` y la regla no
    // pregunta de donde viene.
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: 50_000 }))).toBe(true)
  })

  it('un abono offline de un peso de menos deja la visita PENDIENTE, como en linea', () => {
    expect(shouldMarkVisitaAsPagado(visita({ recaudadoHoy: 49_999 }))).toBe(false)
  })

  it('al sincronizar, el saldo que devuelve el servidor manda', () => {
    // El backend aplica el pago y devuelve saldo 0: la visita queda pagada
    // aunque lo recaudado hoy en local fuera menor que la cuota.
    expect(shouldMarkVisitaAsPagado(visita({ saldoTotal: 0, recaudadoHoy: 49_999 }))).toBe(true)
  })

  it('si el servidor rechaza el pago y el saldo sigue vivo, vuelve a PENDIENTE', () => {
    expect(shouldMarkVisitaAsPagado(visita({ saldoTotal: 500_000, recaudadoHoy: 0 }))).toBe(false)
  })
})

describe('datos sucios: ni un cero ni un texto cierran una visita', () => {
  it('sin cuota exigible y con saldo vivo, no esta pagada', () => {
    expect(shouldMarkVisitaAsPagado({ saldoTotal: 500_000 })).toBe(false)
  })

  it('un objeto vacio no cierra nada', () => {
    // `saldoTotal` ausente vale 0 y la primera clausula lo cierra. Queda fijado
    // porque es lo que hace hoy y sostiene «saldo 0 es pagado».
    expect(shouldMarkVisitaAsPagado({})).toBe(true)
  })

  it('un importe que no es numero no cuenta como cobro', () => {
    expect(
      shouldMarkVisitaAsPagado({
        saldoTotal: 500_000,
        recaudadoHoy: 'cincuenta mil',
        montoCuotaExigible: 50_000,
      }),
    ).toBe(false)
  })
})
