/**
 * La jornada sin señal tiene que traer lo mismo que con señal.
 *
 * Medido el 09-12-2026 antes de arreglarlo: 23-25 tarjetas con red y 3 sin
 * red, teniendo la copia local los 114 clientes de la ruta, 98 créditos y
 * 1.010 cuotas. Las dos causas están fijadas aquí abajo, cada una con su
 * prueba: el `find` sin ordenar y la cadena `'Offline'` en un campo de fecha.
 */
import {
  cuotaExigible,
  recaudoEnLaCola,
  reconstruirJornadaOffline,
  type CopiaDeLaJornada,
} from '@/lib/offline/reconstruir-jornada'
import type {
  OfflineCliente,
  OfflineCuota,
  OfflinePrestamo,
  OfflineQueueItem,
} from '@/lib/offline/offlineDb'

const HOY = '2026-12-09'

const cliente = (id: string, extra: Partial<OfflineCliente> = {}): OfflineCliente =>
  ({
    id,
    codigo: `C-${id}`,
    dni: '1',
    nombres: 'Ana',
    apellidos: 'Pérez',
    telefono: '300',
    direccion: 'Calle 1',
    correo: null,
    nivelRiesgo: 'BAJO',
    rutaId: 'ruta-1',
    ...extra,
  }) as OfflineCliente

const prestamo = (id: string, clienteId: string, extra: Partial<OfflinePrestamo> = {}): OfflinePrestamo =>
  ({
    id,
    numeroPrestamo: id,
    clienteId,
    monto: 1_000_000,
    montoTotal: 1_200_000,
    saldoPendiente: 500_000,
    valorCuota: 36_000,
    tasaInteres: 20,
    plazoMeses: 0,
    frecuenciaPago: 'DIARIO',
    estado: 'ACTIVO',
    cantidadCuotas: 30,
    fechaInicio: '2026-11-01',
    fechaFin: '2027-01-01',
    ...extra,
  }) as OfflinePrestamo

const cuota = (
  id: string,
  prestamoId: string,
  numeroCuota: number,
  fechaVencimiento: string,
  extra: Partial<OfflineCuota> = {},
): OfflineCuota =>
  ({
    id,
    prestamoId,
    numeroCuota,
    fechaVencimiento,
    monto: 36_000,
    montoCapital: 30_000,
    montoInteres: 6_000,
    montoInteresMora: 0,
    estado: 'PENDIENTE',
    montoPagado: 0,
    fechaPago: null,
    ...extra,
  }) as OfflineCuota

const enCola = (prestamoId: string, montoTotal: number, extra: Partial<OfflineQueueItem> = {}): OfflineQueueItem =>
  ({
    id: `q-${prestamoId}-${montoTotal}`,
    type: 'pago',
    endpoint: '/payments',
    method: 'POST',
    data: { prestamoId, montoTotal, fechaPago: `${HOY}T10:00:00-05:00` },
    description: 'Pago',
    amount: montoTotal,
    createdAt: `${HOY}T10:00:00-05:00`,
    status: 'pending',
    retries: 0,
    priority: 'high',
    userId: 'cob-1',
    ...extra,
  }) as OfflineQueueItem

const copia = (parcial: Partial<CopiaDeLaJornada> = {}): CopiaDeLaJornada => ({
  clientes: [],
  prestamos: [],
  cuotas: [],
  rutaId: 'ruta-1',
  cobradorId: 'cob-1',
  hoyBogotaKey: HOY,
  ...parcial,
})

describe('cuotaExigible', () => {
  it('elige la primera sin pagar por fecha, aunque la copia las devuelva al revés', () => {
    // Este es el defecto que escondía a 39 clientes: IndexedDB no devuelve las
    // filas en orden cronológico, y un `find` se quedaba con la primera.
    const desordenadas = [
      cuota('c3', 'p1', 3, '2026-12-25'),
      cuota('c1', 'p1', 1, '2026-12-05'),
      cuota('c2', 'p1', 2, '2026-12-15'),
    ]
    expect(cuotaExigible(desordenadas)?.id).toBe('c1')
  })

  it('salta las pagadas', () => {
    const cuotas = [
      cuota('c1', 'p1', 1, '2026-12-05', { estado: 'PAGADA', montoPagado: 36_000 }),
      cuota('c2', 'p1', 2, '2026-12-15'),
    ]
    expect(cuotaExigible(cuotas)?.id).toBe('c2')
  })

  it('con dos cuotas el mismo día se queda con el número menor', () => {
    const cuotas = [cuota('cB', 'p1', 7, HOY), cuota('cA', 'p1', 4, HOY)]
    expect(cuotaExigible(cuotas)?.id).toBe('cA')
  })

  it('sin cuotas sin pagar devuelve undefined', () => {
    expect(cuotaExigible([cuota('c1', 'p1', 1, HOY, { estado: 'PAGADA' })])).toBeUndefined()
  })
})

describe('recaudoEnLaCola', () => {
  it('suma los pagos de hoy por crédito', () => {
    const mapa = recaudoEnLaCola([enCola('p1', 5_000), enCola('p1', 10_000), enCola('p2', 7_000)], HOY)
    expect(mapa.get('p1')).toBe(15_000)
    expect(mapa.get('p2')).toBe(7_000)
  })

  it('cuenta pending, syncing y failed, porque las tres son dinero recibido', () => {
    const mapa = recaudoEnLaCola(
      [
        enCola('p1', 1_000, { status: 'pending' }),
        enCola('p1', 2_000, { status: 'syncing', id: 'q-s' }),
        enCola('p1', 4_000, { status: 'failed', id: 'q-f' }),
        enCola('p1', 8_000, { status: 'completed', id: 'q-c' }),
      ],
      HOY,
    )
    expect(mapa.get('p1')).toBe(7_000)
  })

  it('no cuenta los pagos de otro día ni lo que no es un pago', () => {
    const mapa = recaudoEnLaCola(
      [
        enCola('p1', 5_000, { data: { prestamoId: 'p1', montoTotal: 5_000, fechaPago: '2026-12-01' } }),
        enCola('p1', 9_000, { type: 'gasto', id: 'q-g' }),
      ],
      HOY,
    )
    expect(mapa.get('p1')).toBeUndefined()
  })

  it('sin fecha lo cuenta como de hoy, para no esconder dinero', () => {
    const mapa = recaudoEnLaCola([enCola('p1', 3_000, { data: { prestamoId: 'p1', montoTotal: 3_000 } })], HOY)
    expect(mapa.get('p1')).toBe(3_000)
  })

  it('con la cola vacía o ausente no revienta', () => {
    expect(recaudoEnLaCola(undefined, HOY).size).toBe(0)
    expect(recaudoEnLaCola([], HOY).size).toBe(0)
  })
})

describe('reconstruirJornadaOffline', () => {
  it('no mete a los clientes de otra ruta', () => {
    const { visitas, huecos } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1'), cliente('cli-2', { rutaId: 'otra-ruta' })],
        prestamos: [prestamo('p1', 'cli-1'), prestamo('p2', 'cli-2')],
        cuotas: [cuota('c1', 'p1', 1, HOY), cuota('c2', 'p2', 1, HOY)],
      }),
    )
    expect(huecos.clientesDeLaRuta).toBe(1)
    expect(visitas.map((v) => v.clienteId)).toEqual(['cli-1'])
  })

  it('descarta los créditos no operativos y lo cuenta', () => {
    const { visitas, huecos } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1', { estado: 'PAGADO' })],
        cuotas: [cuota('c1', 'p1', 1, HOY)],
      }),
    )
    expect(visitas).toHaveLength(0)
    expect(huecos.sinCreditoOperativo).toBe(1)
  })

  it('pone la cuota exigible, no la que la copia devuelva primero', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1')],
        cuotas: [
          cuota('c3', 'p1', 3, '2026-12-25', { monto: 99_000 }),
          cuota('c1', 'p1', 1, HOY, { monto: 36_000 }),
        ],
      }),
    )
    expect(visitas[0].cuotaId).toBe('c1')
    expect(visitas[0].montoCuota).toBe(36_000)
    expect(visitas[0].proximaVisita).toBe(HOY)
  })

  it('nunca pone la cadena «Offline» en la fecha de la visita', () => {
    // La regla compara fechas como texto y `'Offline' > '2026-12-09'`: eso
    // sacaba al cliente de la jornada diciendo que su visita es futura.
    const { visitas, huecos } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1')],
        cuotas: [],
      }),
    )
    expect(huecos.sinCuotasEnLaCopia).toBe(1)
    expect(visitas[0].proximaVisita).toBe('')
    expect(visitas[0].proximaVisita).not.toMatch(/offline/i)
  })

  it('un abono parcial deja la visita gestionada pero NO pagada', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1', { saldoPendiente: 500_000 })],
        cuotas: [cuota('c1', 'p1', 1, HOY, { monto: 36_000 })],
        cola: [enCola('p1', 5_000)],
      }),
    )
    expect(visitas[0].recaudadoDelDia).toBe(5_000)
    // Gestión con recaudo realizada, cumplimiento parcial.
    expect(visitas[0].estado).toBe('gestionado')
  })

  it('con la cuota completa en la cola la visita queda pagada', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1', { saldoPendiente: 500_000 })],
        cuotas: [cuota('c1', 'p1', 1, HOY, { monto: 36_000 })],
        cola: [enCola('p1', 20_000), enCola('p1', 16_000, { id: 'q-2' })],
      }),
    )
    expect(visitas[0].recaudadoDelDia).toBe(36_000)
    expect(visitas[0].estado).toBe('pagado')
  })

  it('pide lo que QUEDA de la cuota, no su valor nominal, cuando hay abono', () => {
    // La misma regla que con señal (`map-daily-visits-to-visitas.ts:152-154`).
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1')],
        cuotas: [
          cuota('c1', 'p1', 1, HOY, { monto: 36_000, estado: 'PARCIAL', montoPagado: 30_000 }),
        ],
      }),
    )
    expect(visitas[0].montoCuota).toBe(6_000)
    expect(visitas[0].montoCuotaNormal).toBe(36_000)
    expect(visitas[0].montoPagado).toBe(30_000)
  })

  it('el abono de la copia NO se cuenta como recaudo de hoy', () => {
    // El backend deja `fechaPago` en null mientras la cuota está PARCIAL, así
    // que la copia no sabe de qué día es ese abono: colarlo en el recaudo del
    // día sacaría al cliente de la jornada sin saber si hoy se le cobró.
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1')],
        cuotas: [
          cuota('c1', 'p1', 1, HOY, { monto: 36_000, estado: 'PARCIAL', montoPagado: 30_000 }),
        ],
      }),
    )
    expect(visitas[0].recaudadoDelDia).toBe(0)
    expect(visitas[0].estado).not.toBe('pagado')
  })

  it('cubrir lo que queda de una cuota con abono previo la deja pagada', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1')],
        cuotas: [
          cuota('c1', 'p1', 1, HOY, { monto: 36_000, estado: 'PARCIAL', montoPagado: 30_000 }),
        ],
        cola: [enCola('p1', 6_000)],
      }),
    )
    expect(visitas[0].recaudadoDelDia).toBe(6_000)
    expect(visitas[0].estado).toBe('pagado')
  })

  it('un peso de menos NO deja la cuota por cumplida', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1')],
        cuotas: [cuota('c1', 'p1', 1, HOY, { monto: 36_000 })],
        cola: [enCola('p1', 35_999)],
      }),
    )
    expect(visitas[0].estado).not.toBe('pagado')
  })

  it('una cuota vencida sin recaudo queda en mora', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1')],
        cuotas: [cuota('c1', 'p1', 1, '2026-12-01')],
      }),
    )
    expect(visitas[0].estado).toBe('en_mora')
  })

  it('un crédito saldado deja la visita pagada sin necesidad de cola', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1', { saldoPendiente: 0 })],
        cuotas: [cuota('c1', 'p1', 1, '2026-12-01')],
      }),
    )
    expect(visitas[0].estado).toBe('pagado')
  })

  it('con varios créditos operativos del mismo cliente toma uno, no los duplica', () => {
    const { visitas } = reconstruirJornadaOffline(
      copia({
        clientes: [cliente('cli-1')],
        prestamos: [prestamo('p1', 'cli-1'), prestamo('p2', 'cli-1')],
        cuotas: [cuota('c1', 'p1', 1, HOY), cuota('c2', 'p2', 1, HOY)],
      }),
    )
    expect(visitas).toHaveLength(1)
  })

  it('reconstruye los 114 clientes de la ruta sin perder a ninguno con crédito y cuota', () => {
    // La prueba de la cifra: antes del arreglo esto daba 3 exigibles de 98.
    const clientes = Array.from({ length: 114 }, (_, i) => cliente(`cli-${i}`))
    const prestamos = clientes.slice(0, 98).map((c, i) => prestamo(`p-${i}`, c.id))
    const cuotas = prestamos.flatMap((p, i) => [
      // El orden es el perverso a propósito: primero la futura.
      cuota(`${p.id}-fut`, p.id, 9, '2027-01-20'),
      cuota(`${p.id}-hoy`, p.id, 1, i % 2 === 0 ? HOY : '2026-12-02'),
    ])
    const { visitas, huecos } = reconstruirJornadaOffline(copia({ clientes, prestamos, cuotas }))
    expect(huecos.clientesDeLaRuta).toBe(114)
    expect(huecos.sinCreditoOperativo).toBe(16)
    expect(visitas).toHaveLength(98)
    const exigiblesHoyOAntes = visitas.filter((v) => v.proximaVisita <= HOY).length
    expect(exigiblesHoyOAntes).toBe(98)
  })
})
