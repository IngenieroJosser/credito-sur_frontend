import type { Pago, PrestamoParcial } from '@/types/domain'
import { resolverTipoCreditoDeEntidad } from '@/lib/creditos/tipo-credito'
import type { DailyVisitsResponse } from '@/services/rutas-service'
import type { CuotaOperativa, VisitaRuta } from '@/lib/types/cobranza'
import type { Cuota } from '@/services/prestamos-service'
import { eficienciaDeLaJornada } from '@/lib/eficiencia-de-recaudo'
import {
  resolveRutaDailySummary,
  shouldShowVisitaEnRutaHoy,
  shouldExcludeVisitaFromOperationalMeta,
  resolveCuotaIdFromVisitaLike,
  resolveFechaEfectivaCuota,
  computeDiasMoraFromCuotaObjetivo,
} from '@/lib/rutas-core'
import { resolveNivelRiesgoVisita } from '@/lib/rutas/resolve-riesgo-visita'
import { enrichVisitasConCuotasYRiesgo } from '@/lib/rutas/enrich-visitas-con-cuotas-y-riesgo'
import {
  applyRecaudoHoyToVisitas,
  buildRecaudosHoyMapByPrestamoId,
  indexPagosByPrestamoId,
} from '@/lib/ruta-recaudos'
import { memoizePromiseByKey } from '@/lib/async-utils'
import { prestamosService } from '@/services/prestamos-service'
import { frecuenciaToPeriodoRuta } from '@/lib/rutas-core'

export type RutaHoyOperativaResult = {
  kpiItems: VisitaRuta[]
  visibleItems: VisitaRuta[]
  /**
   * Las visitas ya mapeadas, enriquecidas con cuotas vivas y cruzadas con los
   * pagos, ANTES de los filtros de KPI.
   *
   * Se expone porque VistaCobrador necesita ese punto intermedio para armar sus
   * propias listas (`visitasBase`, el selector y el orden), y por no tenerlo se
   * habia quedado con una copia entera del calculo que ya se separo de este.
   * Devolverlo es aditivo: los otros consumidores siguen leyendo kpiItems y
   * visibleItems sin cambiar nada.
   */
  visitasConPagos: VisitaRuta[]
  stats: {
    meta: number
    recaudo: number
    pendiente: number
    eficiencia: number
  }
}

export type BuildRutaHoyOperativaParams = {
  // Los tres tipos ya existen y son los que `resolveRutaDailySummary` y
  // `computeRecaudadoDelDia` reciben: se reutilizan en vez de `any`. De este helper cuelgan
  // cuatro pantallas, asi que era el `any` con mas alcance de la zona de rutas.
  ruta: Parameters<typeof resolveRutaDailySummary>[0]
  dailyVisits: DailyVisitsResponse | null | undefined
  hoyBogotaKey: string
  cobradorId: string
  getCuotasByPrestamoId?: (prestamoId: string) => Promise<Cuota[]>
  pagos?: Partial<Pago>[]
}

export async function buildRutaHoyOperativa({
  ruta,
  dailyVisits,
  hoyBogotaKey,
  cobradorId,
  getCuotasByPrestamoId,
  pagos: pagosParam,
}: BuildRutaHoyOperativaParams): Promise<RutaHoyOperativaResult> {
  const hoyBogota = hoyBogotaKey

  // 1. Obtener daily summary y filtrar obligaciones
  const dailySummary = resolveRutaDailySummary(ruta, dailyVisits)
  const obligacionesJornada = (dailySummary.obligaciones || []).filter((o) => {
    const estado = String(
      o.estadoGestion ||
        o.estadoVisita ||
        o.prestamo?.estadoGestion ||
        o.prestamo?.estadoVisita ||
        '',
    ).toUpperCase()
    return !estado.includes('REPROGRAM')
  })

  // 2. Convertir obligaciones en formato VisitaRuta
  const visitasOperativas: VisitaRuta[] = obligacionesJornada.map((o, idx) => {
    const clienteObj = typeof o.cliente === 'object' && o.cliente ? o.cliente : null
    // El `|| {}` mete un objeto vacio en la union y el compilador deja de
    // ver los campos. Se anota lo que estas variables contienen.
    const prestamo: PrestamoParcial = o.prestamo || {}
    const tipoPrestamo = resolverTipoCreditoDeEntidad(prestamo)

    const clienteNombre =
      o.clienteNombre ||
      clienteObj?.nombre ||
      `${clienteObj?.nombres || ''} ${clienteObj?.apellidos || ''}`.trim() ||
      (typeof o.cliente === 'string' ? o.cliente : '') ||
      'Cliente sin nombre'

    const estadoGestion = String(
      o.estadoGestion ||
        o.estadoVisita ||
        prestamo?.estadoGestion ||
        prestamo?.estadoVisita ||
        'PENDIENTE',
    ).toUpperCase()

    const montoMetaPendiente = Number(
      o.montoMetaOperativaPendiente ??
        prestamo?.montoMetaOperativaPendiente ??
        o.cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
        prestamo?.cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
        0,
    )

    // Anotada porque la cascada mezcla dos formas: la cuota de la obligacion es
    // `CuotaOperativa` y la del prestamo es una proyeccion de `Cuota`. Sin la anotacion el
    // compilador ve la union y deja de encontrar los campos que solo declara la primera.
    const cuotaObjetivo: CuotaOperativa =
      o.cuotaObjetivo || prestamo?.cuotaObjetivo || prestamo?.proximaCuota || {}

    const estadoCuota = String(
      o.cuotaObjetivo?.estadoActual ||
        o.cuotaObjetivo?.estado ||
        cuotaObjetivo?.estadoActual ||
        cuotaObjetivo?.estado ||
        prestamo?.proximaCuota?.estadoActual ||
        prestamo?.proximaCuota?.estado ||
        '',
    ).toUpperCase()

    const estaEnMora =
      Boolean(o.cuotaObjetivo?.enMoraEnFechaOperativa) ||
      Boolean(cuotaObjetivo?.enMoraEnFechaOperativa) ||
      estadoCuota.includes('VENC') ||
      estadoCuota.includes('MORA')

    // Tres palabras, no `any`: el ternario no puede producir otra cosa, y
    // declararlas deja que el compilador avise si alguien agrega una cuarta rama con
    // un valor que las pantallas no sepan pintar.
    const estadoVisual: 'reprogramado' | 'en_mora' | 'pendiente' = estadoGestion.includes(
      'REPROGRAM',
    )
      ? 'reprogramado'
      : estaEnMora
        ? 'en_mora'
        : 'pendiente'

    const cuotaNormal = Number(
      o.montoCuotaNormal ??
        o.cuotaObjetivo?.montoCuota ??
        o.cuotaObjetivo?.montoNominal ??
        cuotaObjetivo?.montoCuota ??
        cuotaObjetivo?.montoNominal ??
        cuotaObjetivo?.monto ??
        prestamo?.proximaCuota?.montoCuota ??
        prestamo?.proximaCuota?.montoNominal ??
        prestamo?.proximaCuota?.monto ??
        prestamo?.valorCuota ??
        prestamo?.montoCuota ??
        0,
    )

    const frecuenciaPago = o.frecuenciaPago || prestamo?.frecuenciaPago || 'DIARIO'
    const diasMora = Number(
      o.diasMora ??
        o.diasMoraOperativos ??
        o.cuotaObjetivo?.diasMora ??
        cuotaObjetivo?.diasMora ??
        computeDiasMoraFromCuotaObjetivo(cuotaObjetivo, hoyBogotaKey, frecuenciaPago) ??
        0,
    )

    const cuotaId = resolveCuotaIdFromVisitaLike(o, prestamo, cuotaObjetivo)

    const visitaBase = {
      ...o,
      // Lo que sigue son campos que el `...o` ya trae, pero con la forma del BACKEND:
      // textos que pueden ser `null`, montos que pueden ser texto (Prisma serializa
      // `Decimal` como string) y contadores que pueden faltar. `VisitaRuta` los declara
      // `string` y `number`, asi que se normalizan aqui, en un solo sitio, en vez de
      // castear la fila entera. No cambia ninguna lectura: todos los consumidores ya los
      // pasaban por `Number(... || 0)` o `String(... || '')`.
      montoMetaOperativaPendiente: Number(o.montoMetaOperativaPendiente ?? 0),
      saldoPendiente: Number(o.saldoPendiente ?? 0),
      // Los dos vienen en el `...o` con la forma del backend —`string | null` la hora, y
      // monto-que-puede-ser-texto el recaudo— y `VisitaRuta` los declara `string` y
      // `number`. Se normalizan aqui, que es donde se conoce el valor por defecto.
      horaSugerida: o.horaSugerida || '08:00 AM',
      recaudadoDelDia: Number(o.recaudadoDelDia ?? 0),

      id: o.id || o.prestamoId || prestamo?.id || `obligacion-${idx}`,
      cuotaId,
      cuotaObjetivoId: cuotaId,
      cuotaObjetivoPrestamoId: cuotaId,
      cuotaObjetivo,
      proximaCuota: cuotaObjetivo,

      cliente: clienteNombre,
      clienteDni: clienteObj?.dni || '',
      direccion: o.direccion || clienteObj?.direccion || 'Sin dirección',
      telefono: o.telefono || clienteObj?.telefono || '',

      montoCuota: cuotaNormal,
      montoCuotaNormal: cuotaNormal,

      montoCuotaPendiente: montoMetaPendiente,
      montoMoraAcumulada: Number(
        o.montoMoraAcumulada ??
          o.saldoVencidoAcumulado ??
          o.cuotaObjetivo?.montoMoraAcumulada ??
          o.cuotaObjetivo?.saldoVencidoAcumulado ??
          prestamo?.cuotaObjetivo?.montoMoraAcumulada ??
          prestamo?.cuotaObjetivo?.saldoVencidoAcumulado ??
          0,
      ),
      montoVencidoAcumulado: Number(
        o.montoMoraAcumulada ??
          o.saldoVencidoAcumulado ??
          o.cuotaObjetivo?.montoMoraAcumulada ??
          o.cuotaObjetivo?.saldoVencidoAcumulado ??
          prestamo?.cuotaObjetivo?.montoMoraAcumulada ??
          prestamo?.cuotaObjetivo?.saldoVencidoAcumulado ??
          0,
      ),
      saldoVencidoAcumulado: Number(
        o.montoMoraAcumulada ??
          o.saldoVencidoAcumulado ??
          o.cuotaObjetivo?.montoMoraAcumulada ??
          o.cuotaObjetivo?.saldoVencidoAcumulado ??
          prestamo?.cuotaObjetivo?.montoMoraAcumulada ??
          prestamo?.cuotaObjetivo?.saldoVencidoAcumulado ??
          0,
      ),
      cuotasVencidas: Math.max(
        Number(
          o.cuotasVencidas ??
            o.cuotaObjetivo?.cuotasVencidas ??
            prestamo?.cuotaObjetivo?.cuotasVencidas ??
            0,
        ),
        estadoVisual === 'en_mora' ? 1 : 0,
      ),

      saldoTotal: Number(
        o.saldoTotal ?? o.saldoPendiente ?? prestamo?.saldoTotal ?? prestamo?.saldoPendiente ?? 0,
      ),

      estado: estadoVisual,

      estadoGestion,
      // `?? undefined` y no `|| null`: `VisitaRuta.estadoVisita` es `string | undefined`,
      // y el `null` de la fila del backend no le cabe. Se lee igual con `||` en todos los
      // consumidores.
      estadoVisita: o.estadoVisita || prestamo?.estadoVisita || undefined,
      notasVisita: o.notasVisita || prestamo?.notasVisita || null,

      proximaVisita:
        resolveFechaEfectivaCuota(cuotaObjetivo) ||
        cuotaObjetivo?.fechaVencimiento ||
        prestamo?.proximaCuota?.fechaVencimiento ||
        o.proximaVisita ||
        o.fechaVisita ||
        hoyBogotaKey,

      ordenVisita: Number(o.ordenVisita || idx + 1),
      prioridad: o.prioridad || 'media',

      cobradorId: ruta?.cobradorId || cobradorId,
      periodoRuta: frecuenciaToPeriodoRuta(frecuenciaPago),
      ...(tipoPrestamo && { tipoPrestamo }),

      clienteId: o.clienteId || clienteObj?.id || '',
      prestamoId: o.prestamoId || prestamo?.id || '',
      diasMora,
      // Las cinco cascadas cierran con `?? undefined` porque el ultimo eslabon sale de
      // `PrestamoParcial`, que los declara `string | null`, y `VisitaRuta` los quiere
      // `string | undefined`. Con `any` las dos cosas eran iguales.
      nivelRiesgoObligacion:
        o?.nivelRiesgoObligacion ??
        o?.prestamo?.nivelRiesgoObligacion ??
        prestamo?.nivelRiesgoObligacion ??
        undefined,
      nivelRiesgoCredito:
        o?.nivelRiesgoCredito ??
        o?.prestamo?.nivelRiesgoCredito ??
        prestamo?.nivelRiesgoCredito ??
        undefined,
      riesgoCredito:
        o?.riesgoCredito ?? o?.prestamo?.riesgoCredito ?? prestamo?.riesgoCredito ?? undefined,
      riesgoOperativo:
        o?.riesgoOperativo ??
        o?.prestamo?.riesgoOperativo ??
        prestamo?.riesgoOperativo ??
        undefined,
      nivelRiesgoBackend: o?.nivelRiesgoBackend ?? clienteObj?.nivelRiesgo ?? undefined,
      prestamoRaw: prestamo,
    }

    return {
      ...visitaBase,
      nivelRiesgo: resolveNivelRiesgoVisita(visitaBase, prestamo, cuotaObjetivo),
    }
  })

  // 3. Enriquecer con cuotas vivas
  // Sin el `as Promise<unknown[]>` que llevaba: `obtenerCuotas` ya declara
  // `Promise<Cuota[]>`, asi que ese cast no agregaba informacion, la tiraba.
  // Las cuotas de TODAS las visitas se piden de una vez, antes de enriquecer.
  //
  // Antes se pedían de una en una —con `concurrency: 6`, que reparte la espera pero no
  // quita ni una petición—: medido en /rutas, 17 llamadas a `/loans/:id/cuotas` de las 76
  // de la pantalla, y 10,9 s en pintar. Una ruta con cien créditos haría cien.
  //
  // Si quien llama ya trae su propia función —el modo offline la inyecta para leer de
  // IndexedDB— se respeta y no se pide nada por red.
  let getCuotasFn = getCuotasByPrestamoId
  if (!getCuotasFn) {
    const ids = [
      ...new Set(
        visitasOperativas
          .map((v) => String((v as { prestamoId?: string })?.prestamoId || ''))
          .filter(Boolean),
      ),
    ]
    const cuotasPorPrestamo = await prestamosService
      .obtenerCuotasDeVarios(ids)
      .catch(() => ({}) as Record<string, Cuota[]>)

    getCuotasFn = memoizePromiseByKey(
      async (prestamoId) => {
        const delLote = cuotasPorPrestamo[String(prestamoId)]
        if (Array.isArray(delLote)) return delLote
        // El lote no lo trajo: se pide suelto antes que dejar la fila sin cuotas, que
        // haría parecer que ese cliente no debe nada.
        return prestamosService.obtenerCuotas(prestamoId)
      },
      () => [],
    )
  }

  const visitasOperativasVivas = await enrichVisitasConCuotasYRiesgo({
    visitas: visitasOperativas,
    hoyBogotaKey,
    getCuotasByPrestamoId: getCuotasFn,
    concurrency: 6,
  })

  // 4. Aplicar pagos por prestamoId
  let visitasOperativasConPagos = visitasOperativasVivas

  /**
   * Lo cobrado hoy y la fecha del último pago, del SERVIDOR si los manda.
   *
   * ── Por qué ─────────────────────────────────────────────────────────────
   *
   * Estos dos datos eran el único motivo por el que esta pantalla se
   * descargaba el historial COMPLETO de pagos. Medido al entrar como cobrador
   * con 64.088 pagos en la base: 5.918 KB en 52 peticiones, 26 de ellas
   * `/payments?page=N&limit=200`, porque `obtenerPagos({ limit: 5000 })` pide
   * al servidor de 200 en 200. En el teléfono del cobrador, con datos
   * móviles, eso es el historial entero de la financiera cada vez que abre la
   * app, y crece con cada pago que se registra.
   *
   * Y era trabajo repetido: `getDailyVisits` ya cargaba los pagos de hoy de la
   * ruta para calcular su recaudo. Solo los agrupaba por cliente, y aquí hacen
   * falta por crédito —un cliente puede tener dos créditos en la ruta y haber
   * pagado solo uno—. Ahora el servidor los manda por crédito, en
   * `prestamo.recaudadoHoy`, `prestamo.recaudadoTotal` y
   * `prestamo.fechaUltimoPago`.
   *
   * ── Por qué se conserva el camino viejo ─────────────────────────────────
   *
   * Si ninguna obligación trae los campos, se calculan desde `pagos` como
   * antes.
   *
   * Hoy NINGUNA pantalla pasa `pagos`: las siete llamadas se quedaron sin ese
   * argumento al quitarles la descarga del historial. Y la copia para trabajar
   * sin conexión tampoco lo alimenta —sus almacenes son `prestamos`, `cuotas`
   * y `rutas`; no guarda respuestas de `daily-visits`—. O sea que esta rama no
   * se alcanza desde la aplicación; la sostienen las pruebas.
   *
   * Se deja porque `pagos` es parte de la firma del helper y la rama es el
   * comportamiento correcto para quien la use. Lo que no se deja es el
   * comentario anterior, que decía que cubría la copia offline: no la cubre, y
   * un comentario que promete lo que el código no hace cuesta más que el
   * código muerto.
   */
  const recaudadoDelServidor = new Map<string, number>()
  const ultimoPagoDelServidor = new Map<string, number>()
  const totalDelServidor = new Map<string, number>()
  for (const o of obligacionesJornada) {
    const prestamo = (o.prestamo || {}) as PrestamoParcial & {
      recaudadoHoy?: number
      fechaUltimoPago?: number
      recaudadoTotal?: number
    }
    const pid = String(prestamo.id || o.prestamoId || '')
    if (!pid) continue
    if (typeof prestamo.recaudadoHoy === 'number') {
      recaudadoDelServidor.set(pid, prestamo.recaudadoHoy)
    }
    if (typeof prestamo.fechaUltimoPago === 'number') {
      ultimoPagoDelServidor.set(pid, prestamo.fechaUltimoPago)
    }
    if (typeof prestamo.recaudadoTotal === 'number') {
      totalDelServidor.set(pid, prestamo.recaudadoTotal)
    }
  }
  const servidorTraeLosDatos =
    recaudadoDelServidor.size > 0 || ultimoPagoDelServidor.size > 0

  const pagosData = pagosParam || []
  if (servidorTraeLosDatos) {
    visitasOperativasConPagos = visitasOperativasVivas.map((v) => {
      const pid = String(v?.prestamoId || '')
      return {
        ...v,
        recaudadoDelDia: recaudadoDelServidor.get(pid) ?? 0,
        // El total histórico pagado del crédito, que el servidor manda en
        // `prestamo.recaudadoTotal`. Estaba fijo en 0, y un 0 en dinero no se
        // lee como "no se sabe" sino como "no ha pagado nada".
        recaudadoTotalClient: totalDelServidor.get(pid) ?? 0,
        recaudadoPeriodo: 0,
        fechaUltimoPago: pid
          ? (ultimoPagoDelServidor.get(pid) ?? Number(v?.fechaUltimoPago || 0))
          : Number(v?.fechaUltimoPago || 0),
      }
    })
  } else if (pagosData.length > 0) {
    const recaudosHoyMap = buildRecaudosHoyMapByPrestamoId(pagosData, hoyBogotaKey, {
      includeCierrePendiente: false,
    })

    const { ultimoPagoDateByPrestamoId } = indexPagosByPrestamoId(pagosData)

    visitasOperativasConPagos = applyRecaudoHoyToVisitas(
      visitasOperativasVivas.map((v) => ({
        ...v,
        recaudadoDelDia: 0,
        recaudadoTotalClient: 0,
        recaudadoPeriodo: 0,
      })),
      {
        hoyBogotaKey,
        recaudosHoyMap,
      },
    ).map((v) => {
      const pid = String(v?.prestamoId || '')
      return {
        ...v,
        fechaUltimoPago: pid
          ? Number(ultimoPagoDateByPrestamoId[pid] || 0)
          : Number(v?.fechaUltimoPago || 0),
      }
    })
  }

  // 5. Construir lista completa para KPI
  const kpiItems = visitasOperativasConPagos
    .filter((v) => {
      const recaudado = Number(v?.recaudadoDelDia || 0)
      const cuotaNormal = Number(v?.montoCuotaNormal ?? v?.montoCuota ?? 0)
      const metaPendiente = Number(v?.montoCuotaPendiente || 0)
      const estadoGestion = String(v?.estadoGestion || '').toUpperCase()

      return (
        cuotaNormal > 0 ||
        metaPendiente > 0 ||
        recaudado > 0 ||
        estadoGestion.includes('PAGO') ||
        estadoGestion.includes('ABONO')
      )
    })
    .filter((v) => !shouldExcludeVisitaFromOperationalMeta(v))

  // 6. Construir lista visible
  const visibleItems = kpiItems.filter((v) => shouldShowVisitaEnRutaHoy(v, hoyBogotaKey))

  // 7. Calcular KPI exacto
  const recaudo = kpiItems.reduce((sum: number, v) => {
    return sum + Number(v?.recaudadoDelDia || 0)
  }, 0)

  const meta = kpiItems.reduce((sum: number, v) => {
    return sum + Number(v?.montoCuotaNormal ?? v?.montoCuota ?? 0)
  }, 0)

  const pendiente = Math.max(0, meta - recaudo)

  // Sin techo y sin 100 inventado sin meta (`lib/eficiencia-de-recaudo`).
  const eficiencia = Number(
    (eficienciaDeLaJornada({ recaudo, meta }) ?? 0).toFixed(2),
  )

  // Logs de validación
  console.table(
    kpiItems.map((v) => ({
      tipo: 'KPI',
      cliente: v.cliente,
      prestamoId: v.prestamoId,
      cuotaId: v.cuotaId,
      cuotaActual: v.cuotaActual,
      montoCuotaNormal: v.montoCuotaNormal,
      montoCuotaPendiente: v.montoCuotaPendiente,
      recaudadoDelDia: v.recaudadoDelDia,
      estado: v.estado,
    })),
  )

  console.table(
    visibleItems.map((v) => ({
      tipo: 'VISIBLE',
      cliente: v.cliente,
      prestamoId: v.prestamoId,
      cuotaId: v.cuotaId,
      montoCuotaNormal: v.montoCuotaNormal,
      recaudadoDelDia: v.recaudadoDelDia,
      estado: v.estado,
    })),
  )

  return {
    kpiItems,
    visibleItems,
    visitasConPagos: visitasOperativasConPagos,
    stats: {
      meta,
      recaudo,
      pendiente,
      eficiencia,
    },
  }
}
