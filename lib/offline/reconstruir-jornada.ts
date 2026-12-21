import type {
  OfflineCliente,
  OfflineCuota,
  OfflinePrestamo,
  OfflineQueueItem,
} from '@/lib/offline/offlineDb'
import {
  clasificarCumplimientoDeLaObligacion,
  estadoDeVisitaSegunCumplimiento,
  frecuenciaToPeriodoRuta,
} from '@/lib/rutas-core'
import { mapNivelRiesgo, type EstadoVisita, type PeriodoRuta, type VisitaRuta } from '@/lib/types/cobranza'

/**
 * La jornada del cobrador reconstruida desde la copia local.
 *
 * ── Por qué existe este archivo ───────────────────────────────────────────
 *
 * Esto vivía dentro del `catch` del cargador de ruta de `VistaCobrador.tsx`, y
 * ahí no se podía probar ni comparar con lo que hace el servidor. Medido el
 * 09-12-2026 contra la base aislada, con `next build` + `next start`:
 *
 *     con señal: 23-25 tarjetas     sin señal: 3 tarjetas
 *
 * y la copia local tenía los 114 clientes de la ruta, 98 créditos operativos y
 * 1.010 cuotas. O sea que los datos estaban; el que los perdía era el cálculo.
 *
 * ── La causa, medida ──────────────────────────────────────────────────────
 *
 * La cuota del día se elegía con `cuotas.find(q => q.estado !== 'PAGADA')`, un
 * `find` sobre el orden en que IndexedDB devuelve las filas, que no es el
 * cronológico. Sonda sobre los 98 créditos de la ruta:
 *
 *     con el `find` sin ordenar:   95 apuntaban a una cuota FUTURA, 3 a hoy o antes
 *     con la primera por fecha:    56 futuras, 42 a hoy o antes
 *
 * Y una visita con fecha futura la saca `isVisitaExigibleHoy`, con razón. Así
 * que el cobrador no veía a 39 clientes a los que SÍ les tocaba, por el orden
 * en que una base de datos devolvió unas filas.
 *
 * El segundo defecto era más silencioso: cuando no había cuota, la fecha de la
 * visita se rellenaba con la cadena `'Offline'`, y la regla compara fechas como
 * texto —`'Offline' > '2026-12-09'` es cierto—, así que esos clientes también
 * desaparecían, por una fecha que no era una fecha.
 *
 * ── La semántica que se respeta ───────────────────────────────────────────
 *
 * La referencia es el backend: la obligación del día es la cuota **exigible**,
 * es decir la primera sin pagar por fecha de vencimiento. Y lo que NO se hace:
 *
 *  - no se meten todos los clientes de IndexedDB: solo los de la ruta del
 *    cobrador, y solo los que tienen un crédito operativo en la copia;
 *  - no se decide aquí quién sale en la lista. Eso lo sigue decidiendo
 *    `debeMostrarseEnListaDeRuta`, la misma regla que con señal;
 *  - el estado se calcula con `clasificarCumplimientoDeLaObligacion`, la misma
 *    regla que usa el resto de la ruta: un abono parcial deja la visita en
 *    «gestionado», no en «pagado».
 *
 * Y los pagos que están en la cola cuentan: tras un arranque en frío sin red,
 * `visitasBase` nace vacío, así que el recaudo del día tiene que salir de la
 * propia cola o el cobrador vería sin cobrar a quien acaba de cobrar.
 */

/** Lo que la copia local da de sí para una jornada. */
export type CopiaDeLaJornada = {
  clientes: OfflineCliente[]
  prestamos: OfflinePrestamo[]
  cuotas: OfflineCuota[]
  cola?: OfflineQueueItem[]
  rutaId: string
  cobradorId: string
  /** Hoy en hora de Bogotá, en formato `YYYY-MM-DD`. */
  hoyBogotaKey: string
}

/** Lo que NO se pudo reconstruir, para poder decirlo en vez de callarlo. */
export type HuecosDeLaCopia = {
  clientesDeLaRuta: number
  sinCreditoOperativo: number
  sinCuotasEnLaCopia: number
}

const ESTADOS_OPERATIVOS = new Set(['ACTIVO', 'VENCIDO', 'EN_MORA', 'PENDIENTE'])

const soloFecha = (valor: unknown): string => {
  if (typeof valor === 'string') return valor.slice(0, 10)
  if (valor instanceof Date && Number.isFinite(valor.getTime())) return valor.toISOString().slice(0, 10)
  return ''
}

/**
 * La cuota exigible: la primera SIN PAGAR por fecha de vencimiento.
 *
 * El desempate por `numeroCuota` importa en los créditos diarios, donde dos
 * cuotas pueden caer el mismo día tras una reprogramación.
 */
export function cuotaExigible(
  cuotas: OfflineCuota[],
): OfflineCuota | undefined {
  let elegida: OfflineCuota | undefined
  for (const cuota of cuotas) {
    if (String(cuota?.estado || '').toUpperCase() === 'PAGADA') continue
    if (!elegida) {
      elegida = cuota
      continue
    }
    const a = soloFecha(cuota.fechaVencimiento)
    const b = soloFecha(elegida.fechaVencimiento)
    if (a < b || (a === b && Number(cuota.numeroCuota) < Number(elegida.numeroCuota))) {
      elegida = cuota
    }
  }
  return elegida
}

/**
 * Lo cobrado HOY que todavía está en la cola, por crédito.
 *
 * Cuenta `pending`, `syncing` y `failed`: las tres siguen siendo dinero que el
 * cobrador recibió y que el servidor aún no confirmó. Una operación `failed`
 * se reintenta (lo fija
 * `__tests__/lib/offline/el-candado-no-bloquea-reintentos.test.ts`), así que
 * descontarla de la jornada mandaría a cobrar dos veces.
 */
export function recaudoEnLaCola(
  cola: OfflineQueueItem[] | undefined,
  hoyBogotaKey: string,
): Map<string, number> {
  const porPrestamo = new Map<string, number>()
  for (const item of cola ?? []) {
    if (item?.type !== 'pago') continue
    if (!['pending', 'syncing', 'failed'].includes(String(item?.status))) continue
    const datos = (item?.data ?? {}) as { prestamoId?: string; montoTotal?: number; fechaPago?: string }
    const prestamoId = String(datos.prestamoId || '')
    if (!prestamoId) continue
    // Sin fecha se cuenta como de hoy: lo encoló esta sesión y el campo lo
    // rellena `enqueuePago`; si faltara, descartarlo escondería dinero.
    const fecha = datos.fechaPago ? soloFecha(datos.fechaPago) : hoyBogotaKey
    if (fecha !== hoyBogotaKey) continue
    const monto = Number(datos.montoTotal ?? item?.amount ?? 0)
    if (monto <= 0) continue
    porPrestamo.set(prestamoId, (porPrestamo.get(prestamoId) ?? 0) + monto)
  }
  return porPrestamo
}

/**
 * Las visitas de la jornada, desde la copia local, con la semántica del
 * backend. No filtra por día: de eso sigue encargándose
 * `debeMostrarseEnListaDeRuta` en la pantalla, igual que con señal.
 */
export function reconstruirJornadaOffline(copia: CopiaDeLaJornada): {
  visitas: VisitaRuta[]
  huecos: HuecosDeLaCopia
} {
  const { clientes, prestamos, cuotas, cola, rutaId, cobradorId, hoyBogotaKey } = copia

  const deLaRuta = clientes.filter((c) => c.rutaId === rutaId)
  const recaudos = recaudoEnLaCola(cola, hoyBogotaKey)

  // Las cuotas se agrupan una sola vez: con `filter` por crédito dentro del
  // bucle esto era cuadrático (98 créditos x 1.010 cuotas) en el arranque más
  // delicado que tiene la app, el de un teléfono sin red.
  const cuotasPorPrestamo = new Map<string, OfflineCuota[]>()
  for (const cuota of cuotas) {
    const clave = String(cuota?.prestamoId || '')
    if (!clave) continue
    const lista = cuotasPorPrestamo.get(clave)
    if (lista) lista.push(cuota)
    else cuotasPorPrestamo.set(clave, [cuota])
  }

  const prestamoPorCliente = new Map<string, OfflinePrestamo>()
  for (const prestamo of prestamos) {
    if (!ESTADOS_OPERATIVOS.has(String(prestamo?.estado || '').toUpperCase())) continue
    const clave = String(prestamo?.clienteId || '')
    if (!clave || prestamoPorCliente.has(clave)) continue
    prestamoPorCliente.set(clave, prestamo)
  }

  const huecos: HuecosDeLaCopia = {
    clientesDeLaRuta: deLaRuta.length,
    sinCreditoOperativo: 0,
    sinCuotasEnLaCopia: 0,
  }

  const visitas: VisitaRuta[] = []

  deLaRuta.forEach((c, idx) => {
    const p = prestamoPorCliente.get(String(c.id))
    if (!p) {
      // Un cliente sin crédito operativo no tiene obligación hoy: no es un
      // hueco de la copia, es que no hay nada que cobrarle. Se cuenta para
      // poder distinguir los dos casos si la cifra se desmadra.
      huecos.sinCreditoOperativo += 1
      return
    }

    const suyas = cuotasPorPrestamo.get(String(p.id)) ?? []
    if (suyas.length === 0) huecos.sinCuotasEnLaCopia += 1
    const cuota = cuotaExigible(suyas)

    const saldoTotal = Number(p.saldoPendiente ?? p.montoPendiente ?? 0)
    const montoCuotaNominal = Number(cuota?.monto || p.valorCuota || 0)
    /*
     * Lo que QUEDA de la cuota exigible, no su valor nominal.
     *
     * Es la regla del mapeador con señal
     * (`map-daily-visits-to-visitas.ts:152-154`:
     * `max(0, montoCuotaNormal - cuotaObjetivo.montoPagado)`), y sin ella la
     * pantalla sin red le pedía al cobrador los $36.000 enteros de una cuota
     * de la que ya había $30.000 abonados. Medido en la copia local del
     * 09-12-2026: 18 cuotas PARCIAL con `montoPagado` > 0.
     */
    const montoPagadoCuota = Number(cuota?.montoPagado || 0)
    const montoCuota =
      montoPagadoCuota > 0
        ? Math.max(0, montoCuotaNominal - montoPagadoCuota)
        : montoCuotaNominal
    const recaudadoDelDia = recaudos.get(String(p.id)) ?? 0

    const vencimientoKey = soloFecha(cuota?.fechaVencimiento)
    const cumplimiento = clasificarCumplimientoDeLaObligacion({
      saldoTotal,
      recaudadoHoy: recaudadoDelDia,
      montoCuotaExigible: montoCuota,
      estadoCuota: cuota?.estado,
    })
    const enMora =
      cumplimiento === 'sin_recaudo' &&
      Boolean(vencimientoKey) &&
      vencimientoKey < hoyBogotaKey

    const estado: EstadoVisita = estadoDeVisitaSegunCumplimiento({
      cumplimiento,
      hayMora: enMora,
    })

    visitas.push({
      id: `offline-${c.id}`,
      cliente: `${c.nombres || ''} ${c.apellidos || ''}`.trim(),
      clienteDni: c.dni || '',
      direccion: c.direccion || 'Sin dirección (Offline)',
      telefono: c.telefono || '',
      horaSugerida: '08:00 AM',
      montoCuota,
      saldoTotal,
      estado,
      recaudadoDelDia,
      /*
       * Vacío y no `'Offline'` cuando no se sabe.
       *
       * La regla compara las fechas como texto, y `'Offline'` es mayor que
       * cualquier fecha ISO: ponerlo ahí sacaba al cliente de la jornada
       * diciendo que su visita es en el futuro.
       */
      proximaVisita: vencimientoKey || '',
      ordenVisita: idx + 1,
      prioridad: 'media',
      nivelRiesgo: mapNivelRiesgo(c.nivelRiesgo),
      cobradorId,
      periodoRuta: frecuenciaToPeriodoRuta(p.frecuenciaPago || 'DIARIO') as PeriodoRuta,
      clienteId: c.id,
      prestamoId: p.id,
      cuotaId: cuota?.id,
      /*
       * Lo abonado de la obligación, que NO es el recaudo de hoy.
       *
       * La copia local no puede decir cuándo se abonó: el backend deja
       * `fechaPago` en null mientras la cuota está PARCIAL (comprobado en las
       * 18 PARCIAL de la copia). Así que esto se declara como lo que es —lo
       * pagado de la cuota— y no se cuela en `recaudadoDelDia`, que es el que
       * decide si la visita ya se atendió hoy.
       */
      montoPagado: montoPagadoCuota,
      montoCuotaNormal: montoCuotaNominal,
    } as VisitaRuta)
  })

  return { visitas, huecos }
}
