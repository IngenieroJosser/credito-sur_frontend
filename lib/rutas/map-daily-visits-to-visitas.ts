import {
  clienteComoObjeto,
  type ObligacionDeJornada,
  type PrestamoDeObligacion,
} from '@/types/obligacion-jornada'
import type { DailyVisitsResponse } from '@/services/rutas-service'
/**
 * Mapper compartido para convertir DailyVisitsResponse en VisitaRuta[].
 * Centraliza la normalización de obligaciones operativas para todas las vistas:
 * - Ruta Actual (modo LIVE)
 * - Historial (modo HISTORICO)
 * - Mis clientes (modo LIVE)
 * - Vista Cobrador (modo LIVE)
 * - Vista Supervisor (modo LIVE)
 * - Vista Coordinador (modo LIVE)
 * - Vista Admin / SuperAdmin cuando entran a rutas (modo LIVE)
 *
 * Este mapper soporta modo temporal:
 * - LIVE: Usa la situación actual de la obligación. Recalcula estado operativo actual.
 * - HISTORICO: Respeta el estado que tuvo la obligación ese día. No sobrescribe con estado actual.
 *
 * Este mapper siempre devuelve:
 * - nivelRiesgo (calculado con resolveRiesgoObligacion)
 * - prioridad
 * - montoCuota
 * - montoCuotaNormal
 * - montoCuotaPendiente
 * - montoMoraAcumulada
 * - montoVencidoAcumulado
 * - saldoVencidoAcumulado
 * - saldoTotal
 * - estado
 * - prestamoId
 * - clienteId
 * - pendienteAprobacion
 * - estadoAprobacion
 * - estadoEfectoProvisional
 * - esProvisional
 * - periodoRuta
 * - cuotaActual
 * - cuotasTotales
 * - cuotaObjetivo
 * - proximaCuota
 */

import {
  clasificarCumplimientoDeLaObligacion,
  estadoDeVisitaSegunCumplimiento,
  getPagoBogotaDateKey,
  type CumplimientoDeLaObligacion,
} from '@/lib/rutas-core'
import { mapFrecuenciaToPeriodo, type VisitaRuta, type EstadoVisita } from '@/lib/types/cobranza'
import { resolveRiesgoObligacion, resolveMontoVencidoAcumulado } from './riesgo-obligacion'
import { resolveNivelRiesgoVisita } from './resolve-riesgo-visita'
import { normalizarTipoCredito } from '@/lib/creditos/tipo-credito'

export type MapMode = 'LIVE' | 'HISTORICO'

interface MapDailyVisitsToVisitasParams {
  /**
   * La respuesta de la jornada, con las DOS formas que puede traer.
   *
   * `obligaciones` es la forma nueva y `visitas` la anterior: el mapeador usa la primera
   * si viene y cae a la segunda si no (lineas 66-72). Esa cascada es lo que el `any`
   * escondia, y es justo la que hay que ver para entender este archivo.
   */
  resp:
    | DailyVisitsResponse
    | {
        obligaciones?: ObligacionDeJornada[] | null
        visitas?: ObligacionDeJornada[] | null
      }
    | null
    | undefined
  hoyBogotaKey?: string
  // Las dos rutas se leen solo por el cobrador y el codigo, para rellenar la visita.
  rutaData?: RutaParaMapeo | null
  initialRuta?: RutaParaMapeo | null
  modo?: MapMode
  fechaOperativa?: string
}

type RutaParaMapeo = {
  id?: string
  codigo?: string | null
  cobradorId?: string | null
}

export const mapDailyVisitsResponseToVisitas = ({
  resp,
  hoyBogotaKey = getPagoBogotaDateKey(new Date()),
  rutaData,
  initialRuta,
  modo = 'LIVE',
  fechaOperativa = hoyBogotaKey,
}: MapDailyVisitsToVisitasParams): VisitaRuta[] => {
  const obligaciones = Array.isArray((resp)?.obligaciones)
    ? (resp).obligaciones
    : []

  const rows = obligaciones.length > 0
    ? obligaciones
    : (Array.isArray((resp)?.visitas) ? (resp).visitas : [])

  const mapped = rows.map((row, idx) => {
    // La fila puede venir envuelta (`row.visita`) o ser la obligacion misma, y eso lo
    // decide el endpoint. Se anota porque sin tipo el `|| {}` la deja en `{}` y el
    // compilador deja de encontrar los campos.
    const visita: ObligacionDeJornada = row?.visita || row || {}
    // `clienteComoObjeto` porque el cliente puede llegar como texto con solo el nombre:
    // leerlo como objeto a secas dejaba el id y el nombre en blanco.
    const c = clienteComoObjeto(row?.cliente || visita?.cliente)
    const p: PrestamoDeObligacion =
      row?.prestamo || visita?.prestamo || visita?.prestamos?.[0] || {}
    const cuotaObjetivo =
      row?.cuotaObjetivo ||
      p?.cuotaObjetivo ||
      visita?.cuotaObjetivo ||
      p?.proximaCuota ||
      visita?.proximaCuota ||
      null
    const proximaCuota = p?.proximaCuota || cuotaObjetivo

    // En modo HISTORICO, priorizar campos del backend para esa fecha
    const esHistorico = modo === 'HISTORICO'
    const estadoHistorico = esHistorico ? (row?.estadoCalculadoEnFecha || row?.estadoGestion || visita?.estadoVisita) : null
    const riesgoHistorico = esHistorico ? (row?.riesgoOperativoEnFecha || row?.nivelRiesgoObligacion || row?.nivelRiesgoCredito) : null
    const montoVencidoHistorico = esHistorico ? (row?.montoVencidoAcumuladoEnFecha || row?.montoVencidoAcumulado) : null
    const montoCuotaHistorico = esHistorico ? (row?.montoCuotaPendienteEnFecha || row?.montoCuota) : null
    const recaudadoHistorico = esHistorico ? (row?.recaudadoDelDia) : null

    const montoMetaPendiente = Number(
      esHistorico && montoCuotaHistorico !== null ? montoCuotaHistorico :
      row?.montoMetaOperativaPendiente ??
        p?.montoMetaOperativaPendiente ??
        cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
        proximaCuota?.montoNominal ??
        proximaCuota?.monto ??
        0,
    )
    const recaudadoDelDia = Number(
      esHistorico && recaudadoHistorico !== null ? recaudadoHistorico :
      row?.recaudadoDelDia ??
        p?.recaudadoDelDia ??
        p?.recaudadoHoy ??
        visita?.recaudadoDelDia ??
        0,
    )
    const montoCuotaNormal = Number(
      cuotaObjetivo?.montoNominal ??
        cuotaObjetivo?.montoCuota ??
        cuotaObjetivo?.monto ??
        proximaCuota?.montoNominal ??
        proximaCuota?.monto ??
        montoMetaPendiente,
    )
    const montoCuota = montoMetaPendiente > 0
      ? montoMetaPendiente
      : Math.max(0, montoCuotaNormal - Number(cuotaObjetivo?.montoPagado || 0))
    const fechaEfectiva =
      cuotaObjetivo?.fechaEfectiva ||
      p?.fechaEfectiva ||
      proximaCuota?.fechaEfectiva ||
      proximaCuota?.fechaVencimientoProrroga ||
      proximaCuota?.fechaVencimiento ||
      fechaOperativa
    const estadoGestion = String(row?.estadoGestion || p?.estadoGestion || '').toUpperCase()
    const estadoCuota = String(cuotaObjetivo?.estadoActual || cuotaObjetivo?.estado || proximaCuota?.estado || '').toUpperCase()

    // Detectar señales de mora operativa
    const estadoRaw = String(
      row?.estado ||
      row?.estadoCalculado ||
      row?.estadoGestion ||
      row?.estadoVisita ||
      p?.estado ||
      p?.estadoPrestamo ||
      p?.estadoGestion ||
      ''
    ).toUpperCase()

    const hayMoraOperativa =
      estadoRaw.includes('MORA') ||
      estadoRaw.includes('VENC') ||
      estadoCuota.includes('MORA') ||
      estadoCuota.includes('VENC') ||
      estadoCuota.includes('ATRAS') ||
      Boolean(cuotaObjetivo?.enMoraEnFechaOperativa)

    // En modo HISTORICO, usar estado histórico si existe
    let estadoCalculado: EstadoVisita
    let cumplimiento: CumplimientoDeLaObligacion = 'sin_recaudo'
    if (esHistorico && estadoHistorico) {
      const estadoStr = String(estadoHistorico).toUpperCase()
      if (estadoStr === 'PAGADO' || estadoStr === 'PAGO_REGISTRADO' || estadoStr === 'PAGADA') {
        estadoCalculado = 'pagado'
      } else if (estadoStr === 'EN_MORA' || estadoStr === 'VENCIDA') {
        estadoCalculado = 'en_mora'
      } else if (estadoStr === 'AUSENTE') {
        estadoCalculado = 'ausente'
      } else {
        estadoCalculado = 'pendiente'
      }
      if (estadoCalculado === 'pagado') cumplimiento = 'completo'
      else if (Number(recaudadoDelDia) > 0) cumplimiento = 'parcial'
    } else {
      /*
       * Un abono parcial es gestión con recaudo, NO cumplimiento de la cuota.
       *
       * Aquí ponía `'pagado'` con cualquier recaudo: un abono de $5.000 sobre
       * una cuota de $36.000 dejaba al cliente «pagado» en las tablas de
       * administrador, coordinador y supervisor —y con saldo 0, más abajo—
       * mientras el cobrador lo veía pendiente. La regla es la compartida; lo
       * nuevo es que «no cumplida» ya no significa «sin gestión».
       *
       * `PAGO_REGISTRADO` tampoco cierra por sí solo: dice que hubo un pago,
       * no que cubriera la cuota. Lo que cierra es el importe.
       */
      cumplimiento = clasificarCumplimientoDeLaObligacion({
        // El saldo se pasa EN CRUDO, sin `|| 0`: un crédito que no trae saldo
        // no es un crédito liquidado, y la regla distingue las dos cosas.
        saldoTotal: p?.saldoPendiente,
        recaudadoHoy: recaudadoDelDia,
        montoCuotaExigible: montoCuota,
        saldoPendienteDeLaCuota: montoMetaPendiente,
        cubiertaPorPagoJornada: cuotaObjetivo?.cubiertaPorPagoJornada,
        estadoCuota,
      })
      estadoCalculado = estadoDeVisitaSegunCumplimiento({
        cumplimiento,
        hayMora: hayMoraOperativa,
      })
    }

    const tipoPrestamo = normalizarTipoCredito(p?.tipoPrestamo, p?.tipo)
    const esArticulo = tipoPrestamo === 'ARTICULO'
    const cuotaId = String(
      row?.cuotaObjetivoId ||
        cuotaObjetivo?.id ||
        proximaCuota?.id ||
        visita?.cuotaObjetivoId ||
        '',
    )
    const frecuencia = p?.frecuenciaPago || 'DIARIO'
    const nombreCliente = `${c?.nombres || ''} ${c?.apellidos || ''}`.trim()

    // Calcular monto vencido acumulado (factor dominante para riesgo)
    const montoVencidoAcumulado = esHistorico && montoVencidoHistorico !== null
      ? montoVencidoHistorico
      : resolveMontoVencidoAcumulado({
          row,
          prestamo: p,
          cuotaObjetivo,
          estadoCalculado,
        })

    // Calcular riesgo de obligación/crédito (no del cliente)
    const diasMora = Number(cuotaObjetivo?.diasMora || p?.diasMora || 0)
    const cuotasVencidasVal = Number(row?.cuotasVencidas ?? cuotaObjetivo?.cuotasVencidas ?? 0)
    const esProvisional = Boolean(p?.esProvisional) || String(p?.estadoAprobacion || '').toUpperCase() === 'PENDIENTE'

    // En modo HISTORICO, usar riesgo histórico si existe
    let nivel: string
    if (esHistorico && riesgoHistorico) {
      nivel = String(riesgoHistorico).toUpperCase()
      if (!['VERDE', 'AMARILLO', 'ROJO', 'LISTA_NEGRA'].includes(nivel)) {
        // Fallback a cálculo si el riesgo histórico no es válido
        const rowEnriquecido = { ...row, montoVencidoAcumulado }
        nivel = resolveRiesgoObligacion({
          row: rowEnriquecido,
          prestamo: p,
          cuotaObjetivo,
          estadoCalculado,
          diasMora,
          cuotasVencidas: cuotasVencidasVal,
          esProvisional,
        })
      }
    } else {
      // En modo LIVE o si no hay riesgo histórico, calcular
      const rowEnriquecido = { ...row, montoVencidoAcumulado }
      nivel = resolveRiesgoObligacion({
        row: rowEnriquecido,
        prestamo: p,
        cuotaObjetivo,
        estadoCalculado,
        diasMora,
        cuotasVencidas: cuotasVencidasVal,
        esProvisional,
      })
    }

    const visitaBase = {
      id: `${visita?.asignacionId || row?.asignacionId || 'daily'}-${p?.id || cuotaId || idx}`,
      cliente: nombreCliente || row?.nombreCliente || 'Cliente',
      direccion: c?.direccion || visita?.direccion || 'Sin dirección registrada',
      telefono: c?.telefono || visita?.telefono || '',
      horaSugerida: '08:00 AM',
      montoCuota,
      montoCuotaNormal,
      montoCuotaPendiente: montoMetaPendiente > 0 ? montoMetaPendiente : montoCuota,
      montoMoraAcumulada: montoVencidoAcumulado,
      montoVencidoAcumulado,
      saldoVencidoAcumulado: montoVencidoAcumulado,
      cuotasVencidas: Math.max(
        Number(row?.cuotasVencidas ?? cuotaObjetivo?.cuotasVencidas ?? 0),
        estadoCalculado === 'en_mora' ? 1 : 0,
      ),
      /*
       * El saldo solo se pinta en 0 cuando la obligación está CUMPLIDA.
       *
       * Con la regla vieja un abono parcial ponía aquí un 0, y «$ 0» se lee
       * como «no debe nada» (lo vigila `__tests__/cero-no-miente.test.ts`).
       */
      saldoTotal: cumplimiento === 'completo' ? 0 : Number(p?.saldoPendiente || 0),
      estado: estadoCalculado,
      estadoVisita: row?.estadoVisita || p?.estadoVisita || visita?.estadoVisita || undefined,
      notasVisita: row?.notasVisita || p?.notasVisita || visita?.notasVisita || undefined,
      proximaVisita: fechaEfectiva,
      targetVencimiento: proximaCuota?.fechaVencimiento || cuotaObjetivo?.fechaVencimiento,
      ordenVisita: Number(visita?.ordenVisita || row?.ordenVisita || idx + 1),
      prioridad: nivel === 'ROJO' || nivel === 'LISTA_NEGRA' ? 'alta' : 'media',
      diasMora,
      cobradorId: rutaData?.cobradorId || initialRuta?.cobradorId || '',
      periodoRuta: mapFrecuenciaToPeriodo(frecuencia),
      clienteId: c?.id || visita?.clienteId || '',
      prestamoId: p?.id || row?.prestamoId || '',
      tipoPrestamo,
      articuloNombre: esArticulo
        ? p?.articulo || p?.producto?.nombre || 'Artículo'
        : tipoPrestamo === 'EFECTIVO'
          ? 'Préstamo'
          : undefined,
      cuotaActual: Number(cuotaObjetivo?.numeroCuota || proximaCuota?.numeroCuota || 1),
      cuotasTotales: Number(p?.cantidadCuotas || 0),
      cuotaId,
      cuotaObjetivoId: cuotaId,
      cuotaObjetivoPrestamoId: cuotaId,
      cuotaObjetivo,
      proximaCuota,
      pendienteAprobacion: Boolean(p?.esProvisional) || String(p?.estadoAprobacion || '').toUpperCase() === 'PENDIENTE',
      estadoAprobacion: p?.estadoAprobacion || null,
      estadoEfectoProvisional: p?.estadoEfectoProvisional || null,
      esProvisional: Boolean(p?.esProvisional),
      esRevertido: Boolean(p?.esRevertido),
      etiquetaRevision: p?.etiquetaRevision || null,
      enProrroga: String(proximaCuota?.estado || cuotaObjetivo?.estadoActual || '').toUpperCase() === 'PRORROGADA',
      fechaProrroga: proximaCuota?.fechaVencimientoProrroga || cuotaObjetivo?.fechaVencimientoProrroga || null,
      fechaOriginalVencimiento: proximaCuota?.fechaVencimiento || cuotaObjetivo?.fechaVencimiento || null,
      recaudadoDelDia,
      // Preservar señales crudas de riesgo del backend
      nivelRiesgoObligacion: row?.nivelRiesgoObligacion ?? row?.prestamo?.nivelRiesgoObligacion ?? p?.nivelRiesgoObligacion,
      nivelRiesgoCredito: row?.nivelRiesgoCredito ?? row?.prestamo?.nivelRiesgoCredito ?? p?.nivelRiesgoCredito,
      riesgoCredito: row?.riesgoCredito ?? row?.prestamo?.riesgoCredito ?? p?.riesgoCredito,
      riesgoOperativo: row?.riesgoOperativo ?? row?.prestamo?.riesgoOperativo ?? p?.riesgoOperativo,
      nivelRiesgoBackend: row?.nivelRiesgoBackend ?? c?.nivelRiesgo,
    }

    return {
      ...visitaBase,
      nivelRiesgo: resolveNivelRiesgoVisita(visitaBase, p, cuotaObjetivo),
    } as VisitaRuta
  })

  const seen = new Set<string>()
  const uniques = mapped.filter((v) => {
    const key = String(v?.prestamoId || v?.clienteId || v?.id || '')
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  return uniques.sort((a, b) => {
    // Pagados al final (criterio de VistaCobrador)
    if (a.estado === 'pagado' && b.estado !== 'pagado') return 1
    if (a.estado !== 'pagado' && b.estado === 'pagado') return -1
    // En mora primero (criterio de VistaCobrador)
    if (a.estado === 'en_mora' && b.estado !== 'en_mora') return -1
    if (a.estado !== 'en_mora' && b.estado === 'en_mora') return 1
    // Luego ordenVisita
    const ao = Number(a.ordenVisita ?? 0)
    const bo = Number(b.ordenVisita ?? 0)
    if (ao !== bo) return ao - bo
    return String(a.id || '').localeCompare(String(b.id || ''))
  })
}
