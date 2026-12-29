import type { CuotaOperativa } from '@/lib/types/cobranza'
import { isPagoCierrePendiente, isPagoConfirmadoParaRecaudo } from '@/lib/ruta-recaudos'
import { eficienciaDeLaJornada } from '@/lib/eficiencia-de-recaudo'
import { getPagoBogotaDateKey, shouldExcludeVisitaFromOperationalMeta } from '@/lib/rutas-core'
import {
  mapNivelRiesgo,
  type EstadoVisita,
  type VisitaParcial,
  type VisitaRuta,
} from '@/lib/types/cobranza'
import type { PagoParcial } from '@/types/domain'

export type Resumen = {
  recaudo: number
  recaudoOperativo?: number
  recaudoRegularizado?: number
  recaudoContable?: number
  recaudoEfectivo?: number
  recaudoTransferencia?: number
  recaudoContableEfectivo?: number
  recaudoContableTransferencia?: number
  recaudoRegularizadoEfectivo?: number
  recaudoRegularizadoTransferencia?: number
  meta?: number
  gastos: number
  netoEfectivoRuta?: number
  efectividad: number
  visitados: number
  total: number
  jornadaId?: string | null
  jornadaEstado?: string | null
  jornadaCerradaEn?: string | null
  jornadaRegularizadaEn?: string | null
  jornadaEtiqueta?: string
  jornadaEtiquetaColor?: string
}

export const getHistorialJornadaBadge = (resumen: Partial<Resumen> | undefined) => {
  const estado = String(resumen?.jornadaEstado || '').toUpperCase()
  const visitados = Number(resumen?.visitados || 0)
  const total = Number(resumen?.total || 0)
  const todosGestionados = total > 0 && visitados >= total

  if (estado === 'CERRADA') {
    return { label: 'Completada', color: 'bg-emerald-100 text-emerald-700 border-emerald-200' }
  }
  if (estado === 'REGULARIZADA') {
    return { label: 'Regularizada', color: 'bg-blue-100 text-blue-700 border-blue-200' }
  }
  if (estado === 'PENDIENTE_CIERRE') {
    return todosGestionados
      ? { label: 'Lista para cerrar', color: 'bg-amber-100 text-amber-700 border-amber-200' }
      : { label: 'Pendiente de gestión', color: 'bg-orange-100 text-orange-700 border-orange-200' }
  }
  return null
}

export const isPagoForHistorialFecha = (
  pago: PagoParcial | null | undefined,
  fechaClave: string,
) => {
  if (!isPagoConfirmadoParaRecaudo(pago)) return false
  if (isPagoCierrePendiente(pago)) {
    return String(pago?.fechaOperativaRuta || '').slice(0, 10) === fechaClave
  }

  const raw = pago?.fechaPago || pago?.creadoEn
  if (!raw) return false
  return getPagoBogotaDateKey(String(raw)) === fechaClave
}

/**
 * El estado de visita, ya dentro de la union cerrada.
 *
 * `normalizeEstadoVisitaHistorial` (justo debajo) normaliza el TEXTO —minusculas, sin
 * tildes— pero no garantiza que el resultado sea uno de los siete estados. Esta si, y lo
 * que no reconozca cae en 'pendiente', que es lo que hacia el `|| 'pendiente'` de antes.
 */
const ESTADOS_DE_VISITA: readonly EstadoVisita[] = [
  'pendiente',
  'pagado',
  'en_mora',
  'ausente',
  'reprogramado',
  'en_prorroga',
  'gestionado',
]

export const estadoVisitaDeHistorial = (raw: unknown): EstadoVisita => {
  const estado = normalizeEstadoVisitaHistorial(raw)
  return (ESTADOS_DE_VISITA as readonly string[]).includes(estado)
    ? (estado as EstadoVisita)
    : 'pendiente'
}

export const normalizeEstadoVisitaHistorial = (raw: unknown) =>
  String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

export const isEstadoVisitaGestionadoHistorial = (raw: unknown) => {
  const estado = normalizeEstadoVisitaHistorial(raw)
  return (
    estado === 'ausente' ||
    estado === 'pagado' ||
    estado === 'pago' ||
    estado === 'pago_registrado' ||
    estado === 'reprogramado' ||
    estado === 'reprogramada' ||
    estado === 'reprogramacion'
  )
}

export const hasGestionHistorial = (visita: VisitaParcial) => {
  return (
    Number(visita?.recaudadoDelDia || 0) > 0 ||
    Number(visita?.recaudadoRegularizadoDespues || 0) > 0 ||
    isEstadoVisitaGestionadoHistorial(visita?.estadoVisita)
  )
}

export const isReprogramadoHistorial = (v: VisitaParcial): boolean => {
  const estado = String(
    v?.estado || v?.estadoVisita || v?.estadoGestion || v?.tipoGestion || '',
  ).toUpperCase()

  return (
    estado.includes('REPROGRAM') ||
    Boolean(v?.fechaReprogramada) ||
    Boolean(v?.nuevaFechaPago) ||
    Boolean(v?.aprobacionReprogramacionId)
  )
}

/**
 * OJO con la precedencia: esta cadena arranca por `v.estado`, que es el estado
 * del CRÉDITO (ACTIVO, EN_MORA, pagado), no el de la visita. Como casi siempre
 * viene con valor, los `estado.includes('PAGADO' | 'AUSENTE' | 'REPROGRAM')` de
 * abajo no llegan a mirar `estadoVisita` ni `estadoGestion`: en una visita
 * ausente con el crédito ACTIVO esta función devuelve false, y en un crédito
 * saldado devuelve true aunque nadie lo haya visitado.
 *
 * Por eso lo que decide de verdad aquí son los dos montos y
 * `isReprogramadoHistorial`. Para preguntar si una visita tuvo gestión, usar
 * `hasGestionHistorial`, que mira el estado de la visita.
 *
 * `computeHistorialResumenCompartido` y el mapeo de daily-visits usan el orden
 * contrario (`estadoGestion || estadoVisita || estado`), que es el correcto.
 */
export const isGestionHistorial = (v: VisitaParcial): boolean => {
  const estado = String(v?.estado || v?.estadoVisita || v?.estadoGestion || '').toUpperCase()

  return (
    Number(v?.recaudadoDelDia || 0) > 0 ||
    Number(v?.montoPagado || 0) > 0 ||
    estado.includes('PAGADO') ||
    estado.includes('ABONO') ||
    estado.includes('AUSENTE') ||
    estado.includes('REPROGRAM') ||
    isReprogramadoHistorial(v)
  )
}

/**
 * Generico y no `any`: esta funcion NO quita campos, solo cambia tres, asi que devuelve la
 * misma forma que recibe. Con `VisitaParcial` fijo de retorno, una pantalla que le pasa
 * visitas completas recibia parciales y dejaba de compilar; con `any`, nadie comprobaba
 * nada. Los tres literales van `as const` porque `estado` es una union cerrada y sin eso se
 * ensanchan a `string`.
 */
export const normalizeVisitaHistorial = <T extends VisitaParcial>(v: T): T => {
  if (isReprogramadoHistorial(v)) {
    return {
      ...v,
      estado: 'reprogramado' as const,
      estadoVisita: 'reprogramado' as const,
      estadoGestion: 'REPROGRAMADO' as const,
    }
  }

  return v
}

// Aqui vivia `buildResumenHistorialCompartido`, la version anterior de
// `computeHistorialResumenCompartido` (justo debajo). Se quedo exportada sin ningun
// consumidor cuando se escribio la nueva, y cualquiera que eligiera por el nombre
// se llevaba tres cosas corregidas:
//   - contaba TODAS las visitas en `total`, sin sacar ausentes ni reprogramadas de
//     la meta operativa;
//   - contaba los visitados con `isGestionHistorial`, que arranca su cadena por el
//     estado del CREDITO y por eso no ve el de la visita;
//   - usaba `montoCuotaPendiente` como meta en vez de `montoCuotaNormal`.
// Usar `computeHistorialResumenCompartido`.

export function computeHistorialResumenCompartido(
  visitas: VisitaParcial[],
  resumenBase?: Partial<Resumen>,
): Partial<Resumen> & Pick<Resumen, 'recaudo' | 'total' | 'visitados' | 'efectividad'> {
  const normalizadas = (visitas || []).map(normalizeVisitaHistorial)

  // Filtrar visitas que deben excluirse de la meta operativa (ausentes, etc.)
  const visitasOperativas = normalizadas.filter((v: VisitaParcial) => {
    try {
      return !shouldExcludeVisitaFromOperationalMeta(v)
    } catch {
      return true
    }
  })

  const total = visitasOperativas.length

  const visitados = visitasOperativas.filter((v: VisitaParcial) => {
    const estado = String(v?.estadoGestion || v?.estadoVisita || v?.estado || '').toLowerCase()

    const aprobacionEstado = String(
      v?.aprobacionEstado || v?.estadoAprobacion || v?.efectoProvisionalEstado || '',
    ).toLowerCase()

    if (estado.includes('reprogram')) {
      return !aprobacionEstado.includes('rechaz')
    }

    return hasGestionHistorial(v)
  }).length

  // El `|| v?.montoTotal` que habia aqui era un respaldo MUERTO: `montoTotal` es un campo
  // de un PAGO, no de una visita, y `VisitaRuta` no lo declara. Con `any` la lectura
  // compilaba y valia `undefined` siempre, asi que el respaldo nunca entraba. Se quita.
  const recaudo = visitasOperativas.reduce(
    (sum, v) => sum + Number(v?.recaudadoDelDia || 0),
    0,
  )

  // Usar montoCuotaNormal (meta operativa) en lugar de montoCuotaPendiente
  const esperado = visitasOperativas.reduce(
    (sum, v) => sum + Number(v?.montoCuotaNormal ?? v?.montoCuota ?? 0),
    0,
  )

  return {
    ...(resumenBase || {}),
    total,
    visitados,
    recaudo,
    efectividad: Number(
      (eficienciaDeLaJornada({ recaudo, meta: esperado }) ?? 0).toFixed(2),
    ),
  }
}

export const isVisitadoHistorial = (visita: VisitaParcial) => {
  return (
    hasGestionHistorial(visita) ||
    isGestionHistorial(visita) ||
    String(visita?.estado || '').toLowerCase() === 'pagado'
  )
}

// El tipo sale de `mapNivelRiesgo`, que ya declara lo que recibe y lo que devuelve.
export const normalizeNivelRiesgo = (
  raw: Parameters<typeof mapNivelRiesgo>[0],
): ReturnType<typeof mapNivelRiesgo> => {
  return mapNivelRiesgo(raw)
}

export const resolveEstadoHistorialFromGestion = (
  estadoGestion: string | null | undefined,
  cuotaObjetivo: CuotaOperativa | null | undefined,
  recaudado: number,
) => {
  const estado = String(estadoGestion || '').toUpperCase()
  if (estado === 'PAGO_REGISTRADO') return 'pagado'
  if (estado === 'AUSENTE') return 'ausente'
  if (estado === 'REPROGRAMADO') return 'reprogramado'

  const cuotaEstado = String(
    cuotaObjetivo?.estadoActual || cuotaObjetivo?.estado || '',
  ).toUpperCase()
  if (cuotaEstado === 'VENCIDA' || cuotaEstado === 'ATRASADA') return 'en_mora'
  if (recaudado > 0) return 'pagado'
  return 'pendiente'
}

export const applyPagosDelDiaToHistorialVisitas = (params: {
  fechaClave: string
  /**
   * `VisitaParcial` y no `VisitaRuta`: por dentro este mapeo YA las recorre como
   * `VisitaParcial` (linea 339) y se defiende de lo que falte, asi que pedir la visita
   * entera prometia mas de lo que usa. Era lo que obligaba a `as any` en las pruebas.
   */
  visitas: VisitaParcial[]
  pagosDelDia: PagoParcial[]
}) => {
  const { fechaClave, visitas, pagosDelDia } = params
  const pagosOperativos = (Array.isArray(pagosDelDia) ? pagosDelDia : []).filter(
    (p: PagoParcial) => isPagoConfirmadoParaRecaudo(p) && !isPagoCierrePendiente(p),
  )
  const recaudadoPorPrestamo: Record<string, number> = {}
  const pagosPorKey = new Map<string, { pago: PagoParcial; total: number; index: number }>()

  pagosOperativos.forEach((p, index: number) => {
    const monto = Number(p?.montoTotal ?? p?.monto ?? p?.valor ?? 0)
    if (!(monto > 0)) return

    const pid = String(p?.prestamoId || p?.prestamo?.id || '')
    if (pid) recaudadoPorPrestamo[pid] = (recaudadoPorPrestamo[pid] || 0) + monto

    const key = pid ? `loan-${pid}` : ''
    if (!key) return
    const prev = pagosPorKey.get(key)
    if (prev) {
      prev.total += monto
    } else {
      pagosPorKey.set(key, { pago: p, total: monto, index })
    }
  })

  const existentes = new Set<string>()
  const visitasActualizadas = (Array.isArray(visitas) ? visitas : []).map((v: VisitaParcial) => {
    const pid = String(v?.prestamoId || '')
    if (pid) existentes.add(`loan-${pid}`)

    const recPago = pid ? Number(recaudadoPorPrestamo[pid] || 0) : 0
    const recActual = Number(v?.recaudadoDelDia || 0)
    const recaudadoDelDia = Math.max(recActual, recPago)

    return {
      ...v,
      recaudadoDelDia,
      estado:
        recaudadoDelDia > 0 && String(v?.estado || '').toLowerCase() !== 'en_mora'
          ? 'pagado'
          : v?.estado,
    } as VisitaRuta
  })

  const sinteticos: VisitaRuta[] = Array.from(pagosPorKey.entries()).flatMap(([key, item]) => {
    if (existentes.has(key)) return []
    const p = item.pago
    const cid = p?.clienteId || p?.cliente?.id
    // Sin cliente la visita sintetica no se puede cruzar con nada, asi que no se
    // agrega. Hoy no pasa nunca: `model Pago.clienteId` no es nulable y el backend
    // siempre lo manda; el `undefined` que veia tsc venia solo del `?.`. La guarda
    // esta para que el objeto cumpla `VisitaRuta` sin castearlo.
    if (!cid) return []
    const pid = String(p?.prestamoId || p?.prestamo?.id || '')
    return [
      {
        id: `pago-${p?.id || item.index}-${fechaClave}`,
        cliente: p?.cliente
          ? `${p.cliente.nombres || ''} ${p.cliente.apellidos || ''}`.trim()
          : 'Cliente',
        direccion: p?.cliente?.direccion || '',
        telefono: p?.cliente?.telefono || '',
        horaSugerida: '08:00 AM',
        montoCuota: item.total,
        saldoTotal: 0,
        estado: 'pagado',
        proximaVisita: fechaClave,
        ordenVisita: visitasActualizadas.length + item.index + 1,
        prioridad: 'media',
        nivelRiesgo: normalizeNivelRiesgo(p?.cliente?.nivelRiesgo),
        cobradorId: p?.cobradorId || '',
        periodoRuta: 'DIA',
        clienteId: cid,
        prestamoId: pid,
        cuotaActual: p?.detalle?.cuota?.numeroCuota || p?.detalles?.[0]?.cuota?.numeroCuota,
        cuotasTotales: p?.prestamo?.cantidadCuotas,
        recaudadoDelDia: item.total,
      },
    ]
  })

  const finalVisitas = [...visitasActualizadas, ...sinteticos]

  // Ocultar saldados (pagado y saldo <= 0) que NO tuvieron gestión real en este día.
  const filteredVisitas = finalVisitas.filter((v: VisitaParcial) => {
    const isSaldado =
      String(v.estado || '').toLowerCase() === 'pagado' && Number(v.saldoTotal || 0) <= 0
    return !(isSaldado && !hasGestionHistorial(v))
  })

  const recaudo = filteredVisitas.reduce(
    (sum: number, v) => sum + Number(v?.recaudadoDelDia || 0),
    0,
  )
  const visitados = filteredVisitas.filter(isVisitadoHistorial).length

  return { visitas: filteredVisitas, recaudo, visitados }
}
