import {
  mapNivelRiesgo,
  type CuotaOperativa,
  type PeriodoRuta,
} from '@/lib/types/cobranza'
import type { PrestamoParcial } from '@/types/domain'
import { normalizarTipoCredito } from '@/lib/creditos/tipo-credito'
import {
  clasificarCumplimientoDeLaObligacion,
  computeDiasMoraFromCuotas,
  computeMontoExigibleHastaHoyFromCuotas,
  getEstadoRevisionOperacion,
  getBogotaDateKey,
  isPrestamoOperativo,
  isObligacionOperativaRuta,
  estadoDeVisitaSegunCumplimiento,
  isVisitaExigibleHoy,
  normalizeDateKey,
  resolveFechaEfectivaCuota,
} from '@/lib/rutas-core'

// ============================================================================
// Mapper central de Ruta: asignaciones -> visitas (modelo liviano)
//
// Objetivo:
// - Centralizar la lógica que decide:
//   - qué clientes/préstamos aparecen hoy en la ruta
//   - cómo se calcula el estado (pendiente / en_mora / pagado)
//   - cómo se calcula el monto exigible del día (incluyendo mora)
//   - cómo se resuelve la fecha efectiva de vencimiento (prórroga)
//
// Importante:
// - Este archivo NO hace llamadas a servicios: consume la estructura ya cargada
//   (asignación -> cliente -> préstamos -> cuotas).
// - La salida es "Lite" a propósito: cada vista (cobrador/supervisor/admin)
//   puede enriquecer con más datos después (pagos, cuotas real-time, etc.).
// ============================================================================

/*
 * `'gestionado'` entra aquí por el abono parcial: gestión con recaudo hecha,
 * cuota sin cumplir. Es un valor que ya existía en `EstadoVisita` de
 * `lib/types/cobranza`; esta union era un subconjunto y por eso había que
 * ampliarla. `'ausente'` y `'reprogramado'` siguen fuera: este mapeador no los
 * produce.
 */
export type EstadoVisita = 'pendiente' | 'en_mora' | 'pagado' | 'en_prorroga' | 'gestionado'

export type VisitaRutaLite = {
  id: string
  cliente: string
  /** Documento del cliente: permite buscar la visita por número de documento. */
  clienteDni?: string
  direccion: string
  telefono: string
  horaSugerida: string
  montoCuota: number
  montoCuotaPendiente?: number
  montoCuotaNormal?: number
  saldoTotal: number
  estado: EstadoVisita
  estadoVisita?: string       // estado de visita del día (ej: 'ausente')
  notasVisita?: string | null // nota/justificación de ausencia del día
  proximaVisita: string
  targetVencimiento?: string
  ordenVisita: number
  prioridad: 'alta' | 'media' | 'baja'
  nivelRiesgo?: 'minimo' | 'leve' | 'precaucion' | 'moderado' | 'critico'
  cobradorId: string
  periodoRuta: PeriodoRuta
  clienteId: string
  prestamoId?: string
  cuotaId?: string
  cuotaObjetivoId?: string
  cuotaActual?: number
  cuotasTotales?: number
  diasMora?: number
  tipoPrestamo?: 'EFECTIVO' | 'ARTICULO'
  articuloNombre?: string
  pendienteAprobacion?: boolean
  estadoAprobacion?: string
  estadoEfectoProvisional?: string
  esProvisional?: boolean
  esRevertido?: boolean
  etiquetaRevision?: string
  enProrroga?: boolean
  fechaProrroga?: string
  fechaOriginalVencimiento?: string
  apareceHoy?: boolean
}

const toPeriodo = (f: string): PeriodoRuta => {
  // Mapea la frecuencia de pago del préstamo (backend) al PeriodoRuta (frontend).
  const ff = String(f || '').toUpperCase()
  if (ff === 'SEMANAL') return 'SEMANA'
  if (ff === 'QUINCENAL') return 'QUINCENA'
  if (ff === 'MENSUAL') return 'MES'
  return 'DIA'
}

const toNivel = (r?: string | null) => {
  return mapNivelRiesgo(r)
}

/**
 * Lo que este mapeador lee de una asignacion de ruta.
 *
 * Los tres bloques salen de un `grep` de los accesos del archivo, no de adivinar. Eran
 * `any[]` y `any`, asi que la cascada `prestamo?.tipoPrestamo || prestamo?.tipo` y el
 * `cliente.prestamos` no se comprobaban en ningun sitio.
 */
type CuotaDelMapeo = CuotaOperativa & { estado?: string | null }

// `PrestamoParcial` ya existe y es lo que los consumidores de este archivo exigen
// (`isPrestamoOperativo`, `resolveCuotaNormalOperativa`): se reutiliza en vez de escribir
// un tipo nuevo. Lo dijo el compilador al intentar declarar uno propio.
type PrestamoDelMapeo = PrestamoParcial & {
  // Estos dos los agrega el backend de la jornada y `PrestamoCamposLeidos` no los tiene.
  recaudadoDelDia?: number | null
  recaudadoHoy?: number | null
  /**
   * Quien quedo acreditado con el pago de hoy.
   *
   * No siempre es el cobrador de la ruta: si un supervisor registra el pago,
   * el backend le acredita a el —el dinero entra a su caja—. El recaudo de la
   * ruta igual lo cuenta, pero sin esto el cobrador veia al cliente ya pagado
   * sin saber quien habia pasado por ahi.
   */
  cobradoPor?: { id?: string; nombre?: string; rol?: string } | null
}

export type AsignacionDelMapeo = {
  id?: string
  recaudadoDelDia?: number | null
  clienteId?: string
  ordenVisita?: number | null
  horaSugerida?: string | null
  estadoVisita?: string | null
  notasVisita?: string | null
  cliente?: {
    id?: string
    nombres?: string | null
    apellidos?: string | null
    dni?: string | null
    telefono?: string | null
    direccion?: string | null
    nivelRiesgo?: string | null
    prestamos?: PrestamoDelMapeo[] | null
  } | null
}

const isPagada = (c: CuotaDelMapeo | null | undefined) => {
  // Predicado defensivo para estados "pagada".
  const e = String(c?.estado || '').toUpperCase()
  return e === 'PAGADA' || e === 'PAGADO'
}

const isAnulada = (c: CuotaDelMapeo | null | undefined) => {
  // Predicado defensivo para estados "anulada".
  const e = String(c?.estado || '').toUpperCase()
  return e === 'ANULADA' || e === 'ANULADO'
}

const getCuotaEffectiveVtoKey = (
  c: CuotaDelMapeo | null | undefined,
): string => {
  // Obtiene la llave de vencimiento efectiva de una cuota (YYYY-MM-DD).
  //
  // Regla:
  // - Si hay prórroga, se usa la fecha prorrogada.
  // - Si no, la fechaVencimiento normal.
  // - Siempre se normaliza con normalizeDateKey para comparar de forma segura.
  if (!c) return ''
  const raw = resolveFechaEfectivaCuota(c) || String(c?.fechaVencimiento || '')
  if (!raw) return ''
  return normalizeDateKey(String(raw))
}

export const mapAsignacionesToVisitasLite = (params: {
  asignaciones: AsignacionDelMapeo[]
  hoyKey?: string
  cobradorId: string
  filtrarExigibles?: boolean
}): VisitaRutaLite[] => {
  // Construye visitas por cada asignación. Si el cliente tiene préstamos activos,
  // se genera una visita por préstamo; si no, se genera una visita "vacía" (prestamo=null)
  // para mantener la semántica existente.
  const asignaciones = Array.isArray(params.asignaciones) ? params.asignaciones : []
  const hoyKey = params.hoyKey ?? getBogotaDateKey(new Date())

  const visitasRaw: VisitaRutaLite[] = asignaciones.flatMap((asig, index: number) => {
    const cliente = asig?.cliente || {}

    const prestamos = Array.isArray(cliente?.prestamos) ? cliente.prestamos : []
    const prestamosValidos = prestamos.filter((p: PrestamoDelMapeo) =>
      isPrestamoOperativo(p),
    )
    const lista =
      prestamosValidos.length > 0
        ? prestamosValidos
        : params.filtrarExigibles === false
          ? [null]
          : []

    return lista.flatMap((prestamo: PrestamoDelMapeo | null, subIdx: number) => {
      const cuotas = Array.isArray(prestamo?.cuotas) ? prestamo.cuotas : []
      const cuotasOrdenadas = [...cuotas].sort((a, b) => {
        const ak = getCuotaEffectiveVtoKey(a)
        const bk = getCuotaEffectiveVtoKey(b)
        if (ak && bk) return ak.localeCompare(bk)
        return 0
      })

      const proxima = cuotasOrdenadas.find((c) => c && !isPagada(c) && !isAnulada(c)) || (prestamo?.proximaCuota ?? null)
      const esObligacionOperativa = isObligacionOperativaRuta(
        { prestamo, cuota: proxima },
        hoyKey,
      )
      if (!esObligacionOperativa && params.filtrarExigibles !== false) return []

      const dueKey = getCuotaEffectiveVtoKey(proxima)
      const fechaEfectiva = proxima ? (resolveFechaEfectivaCuota(proxima) || String((proxima)?.fechaVencimiento || '')) : ''

      const frecuencia = String(prestamo?.frecuenciaPago || 'DIARIO').toUpperCase()
      const periodoRuta = toPeriodo(frecuencia)

      const diasMora = computeDiasMoraFromCuotas(cuotasOrdenadas, hoyKey, frecuencia)

      const tieneMora = (() => {
        const byCuotas = cuotasOrdenadas.some((c) => {
          if (!c || isPagada(c) || isAnulada(c)) return false
          const vtoKey = getCuotaEffectiveVtoKey(c)
          return !!vtoKey && !!hoyKey && vtoKey < hoyKey
        })
        if (byCuotas) return true

        // Fallback defensivo: si no hay cuotas cargadas, inferir mora comparando
        // la fecha efectiva de la próxima cuota (si existe) contra hoyKey.
        // Esto evita que un préstamo aparezca como "pendiente" cuando ya pasó
        // el vencimiento pero el payload no trae cuotas.
        const proxKey = dueKey ? normalizeDateKey(String(dueKey)) : ''
        return !!proxKey && !!hoyKey && proxKey < hoyKey
      })()

      // Regla de aparición (apareceHoy):
      // - Si está en mora, aparece siempre.
      // - Si es periodo DIA, aparece siempre.
      // - Si no, aparece cuando la próxima visita (llave) coincide con hoyKey.

      // El saldo y la cuota van en la llamada, no solo el estado y la fecha.
      //
      // `isVisitaExigibleHoy` descarta lo que ya no tiene nada por cobrar, y
      // para saberlo lee el saldo. Llamándola sin esos campos los leía como
      // cero, concluía que no quedaba nada, y devolvía false siempre: el
      // cobrador se quedaba con la ruta vacía y ningún crédito aparecía.
      const saldoDelPrestamo = Number(
        (prestamo)?.saldoPendiente ?? (prestamo)?.saldoTotal ?? 0,
      )
      const cuotaDeLaProxima = Math.max(
        0,
        Number((proxima)?.montoNominal ?? (proxima)?.monto ?? 0) -
          Number((proxima)?.montoPagado ?? 0),
      )

      const apareceHoy = isVisitaExigibleHoy(
        {
          estado: tieneMora ? 'en_mora' : 'pendiente',
          periodoRuta,
          proximaVisita: dueKey,
          saldoPendiente: saldoDelPrestamo,
          montoCuotaPendiente: cuotaDeLaProxima,
        },
        hoyKey,
      )

      if (!apareceHoy && params.filtrarExigibles !== false) return []

      const tipoPrestamo = normalizarTipoCredito(prestamo?.tipoPrestamo, prestamo?.tipo)
      const esArticulo = tipoPrestamo === 'ARTICULO'
      const estadoRevision = getEstadoRevisionOperacion(prestamo)

      const montoNominalProxima = Number((proxima)?.montoNominal ?? (proxima)?.monto ?? 0)
      const montoPagadoProxima = Number((proxima)?.montoPagado ?? 0)
      const montoPendienteProxima = Math.max(0, montoNominalProxima - montoPagadoProxima)
      const montoNominalPrestamo = Number((prestamo)?.valorCuota ?? (prestamo)?.montoCuota ?? 0)
      const montoCuotaBase = esArticulo
        ? Math.max(montoNominalProxima, montoNominalPrestamo)
        : (montoNominalPrestamo > 0 ? montoNominalPrestamo : montoNominalProxima)
      const montoPendienteHastaHoy = computeMontoExigibleHastaHoyFromCuotas(cuotasOrdenadas, hoyKey)
      const montoCuotaNormal = montoCuotaBase
      const montoCuota = montoCuotaNormal

      const montoCuotaPendiente = montoPendienteHastaHoy > 0
        ? montoPendienteHastaHoy
        : montoPendienteProxima

      // Regla de montos:
      // - montoCuota muestra la cuota normal del periodo en la tarjeta.
      // - montoCuotaPendiente conserva el exigible operativo acumulado para pagos/KPIs.

      const saldoTotalToken = Number(prestamo?.saldoPendiente || 0)

      // Se lee aquí arriba porque el estado de abajo depende de él. Estaba
      // declarado treinta líneas más abajo, y por eso la decisión se tomaba
      // sin mirar lo recaudado hoy.
      const recaudadoDelDia = Number(
        (prestamo)?.recaudadoDelDia ??
        (prestamo)?.recaudadoHoy ??
        (asig)?.recaudadoDelDia ??
        0,
      )

      /*
       * Aquí solo se miraba el saldo del crédito: un abono parcial del día no
       * cambiaba nada y un cliente ya atendido salía «pendiente». Ahora se usa
       * la regla compartida, que distingue las tres cosas: cuota cumplida
       * (`pagado`), gestión con recaudo sin cumplir (`gestionado`) y sin
       * recaudo (`en_mora` o `pendiente`, que es lo que decide la mora).
       */
      const cumplimiento = clasificarCumplimientoDeLaObligacion({
        saldoTotal: saldoTotalToken,
        recaudadoHoy: recaudadoDelDia,
        montoCuotaExigible: montoCuotaPendiente,
        cubiertaPorPagoJornada: (proxima as { cubiertaPorPagoJornada?: boolean })
          ?.cubiertaPorPagoJornada,
      })
      const estado: EstadoVisita = estadoDeVisitaSegunCumplimiento({
        cumplimiento,
        hayMora: tieneMora,
      })

      // Nota:
      // - La vista puede sobre-escribir este estado con información más
      //   actualizada del backend (enriquecimiento posterior).

      const nombreCredito = esArticulo ? (prestamo?.articulo || prestamo?.descripcionArticulo || 'Artículo') : 'Préstamo'

      const estadoCuota = String((proxima)?.estado || '').toUpperCase()
      const enProrroga = estadoCuota === 'PRORROGADA' || !!(proxima)?.fechaVencimientoProrroga
      // `?? undefined` porque la cuota trae `null` cuando no hay prorroga y `VisitaRutaLite`
      // declara `string | undefined`. Con `any` las dos cosas eran iguales; declarado, no.
      const fechaProrroga = proxima?.fechaVencimientoProrroga ?? undefined
      const fechaOriginalVencimiento = (proxima)?.fechaVencimiento

      // El campo estadoVisita puede venir del objeto de asignación cuando el backend
      // lo enriquece (ej: llamada a daily-visits). Se preserva para que la UI lo muestre.
      const estadoVisitaRaw = String(asig?.estadoVisita || '')
      const cuotaIdFinal = String((proxima)?.id || prestamo?.cuotaObjetivo?.id || prestamo?.proximaCuota?.id || '').trim();
      
      return [{
        id: prestamo?.id ? `${asig.id || `asig-${hoyKey}-${index}`}-${prestamo.id}` : (asig.id || `asig-${hoyKey}-${index}-${subIdx}`),
        cliente: `${cliente.nombres || ''} ${cliente.apellidos || ''}`.trim() || 'Cliente',
        clienteDni: cliente.dni || '',
        direccion: cliente.direccion || 'Sin dirección registrada',
        telefono: cliente.telefono || '',
        horaSugerida: asig.horaSugerida || '08:00 AM',
        montoCuota,
        montoCuotaPendiente,
        montoCuotaNormal,
        saldoTotal: saldoTotalToken,
        estado,
        estadoVisita: estadoVisitaRaw || undefined,
        notasVisita: asig?.notasVisita || undefined,
        proximaVisita: fechaEfectiva || (proxima)?.fechaVencimiento || hoyKey,
        targetVencimiento: (proxima)?.fechaVencimiento,
        ordenVisita: asig.ordenVisita || index + 1,
        prioridad: (cliente.nivelRiesgo === 'ROJO' ? 'alta' : 'media'),
        nivelRiesgo: toNivel(cliente.nivelRiesgo),
        cobradorId: params.cobradorId,
        periodoRuta,
        clienteId: cliente.id || asig.clienteId || '',
        prestamoId: prestamo?.id,
        cuotaId: cuotaIdFinal,
        cuotaObjetivoId: cuotaIdFinal,
        cuotaActual: (proxima)?.numeroCuota,
        cuotasTotales: prestamo?.cantidadCuotas,
        diasMora,
        tipoPrestamo,
        articuloNombre: nombreCredito,
        pendienteAprobacion: estadoRevision.esProvisional,
        estadoAprobacion: estadoRevision.estadoAprobacion,
        estadoEfectoProvisional: estadoRevision.estadoEfectoProvisional,
        esProvisional: estadoRevision.esProvisional,
        esRevertido: estadoRevision.esRevertido,
        etiquetaRevision: estadoRevision.etiquetaRevision,
        enProrroga,
        fechaProrroga,
        fechaOriginalVencimiento,
        apareceHoy,
        recaudadoDelDia,
        cobradoPor: (prestamo)?.cobradoPor ?? null,
      }]
    })
  })

  return visitasRaw
}
