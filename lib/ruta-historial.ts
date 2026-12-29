import type { CuotaOperativa } from '@/lib/types/cobranza'
import {
  clienteComoObjeto,
  type ClienteDeObligacion,
  type PrestamoDeObligacion,
} from '@/types/obligacion-jornada'
import { indexarPagosDelDia, visitasPorPagosSinTarjeta } from './rutas/pagos-del-historial'
import { resumirHistorial } from './rutas/resumen-del-historial'
import type { SaldoDisponibleRuta } from '@/services/contabilidad-service'
import { logger } from '@/lib/logger'
import { frecuenciaToPeriodoRuta } from '@/lib/rutas-core'
import {
  estadoVisitaDeHistorial,
  hasGestionHistorial,
  normalizeNivelRiesgo,
  normalizeVisitaHistorial,
  resolveEstadoHistorialFromGestion,
} from './rutas/visitas-del-historial'
export {
  applyPagosDelDiaToHistorialVisitas,
  computeHistorialResumenCompartido,
  estadoVisitaDeHistorial,
  getHistorialJornadaBadge,
  hasGestionHistorial,
  isEstadoVisitaGestionadoHistorial,
  isGestionHistorial,
  isPagoForHistorialFecha,
  isReprogramadoHistorial,
  isVisitadoHistorial,
  normalizeEstadoVisitaHistorial,
  normalizeVisitaHistorial,
} from './rutas/visitas-del-historial'
import {
  mapNivelRiesgo,
  type EstadoVisita,
  type VisitaParcial,
  type VisitaRuta,
} from '@/lib/types/cobranza'
import { resolveRiesgoObligacion } from '@/lib/rutas/riesgo-obligacion'
import { normalizarTipoCredito } from '@/lib/creditos/tipo-credito'
import type { PagoParcial } from '@/types/domain'
import type { DailyVisitsResponse } from '@/services/rutas-service'

/** Las cifras del resumen del dia, tal como las nombra el backend. */
type ResumenDelDia = DailyVisitsResponse['resumen']

/**
 * La respuesta de `daily-visits` como de verdad le llega a este archivo.
 *
 * Todo opcional, incluso por dentro de `resumen`: las lecturas van con guardas y
 * arriba puede haber quedado un `null` si la peticion fallo.
 */
type RespuestaVisitasDelDia = Omit<Partial<DailyVisitsResponse>, 'resumen'> & {
  resumen?: Partial<ResumenDelDia>
}


// Construye la información de un día del historial (visitas + resumen) a partir de:
// - `visitasResp`: respuesta del backend de `rutasService.obtenerVisitasDelDia(rutaId, fechaClave)`
// - `saldo`: respuesta del backend de `obtenerSaldoDisponibleRuta(rutaId, fechaClave)`
// - `pagosDelDia`: pagos de esa jornada. Los normales entran por fecha de pago; los regularizados
//   por `fechaOperativaRuta`, porque se registran después pero pertenecen a una jornada pasada.
//
// Importante:
// - Este helper NO recalcula la lógica completa de la ruta del día (mora/cuota acumulada/etc.).
//   Para fechas distintas de hoy, la fuente de verdad principal es lo que devuelva el backend.
// - Si el backend no provee `item.estado`/`item.montoCuota`, se usa un fallback mínimo
//   basado en `recaudadoDelDia` y si existe alguna cuota vencida.
// - Se agregan "visitas sintéticas" para pagos de clientes que no estén presentes en la ruta
//   del día devuelta por el backend, para que el historial refleje correctamente el recaudo.
export const buildHistorialDiaFromBackend = (params: {
  fechaClave: string
  /**
   * Lo que devuelve `GET /routes/:id/daily-visits`.
   *
   * Va como `Partial` a proposito: esta funcion no exige la respuesta completa. Lee
   * `visitas`, `obligaciones` y `resumen` con guardas (`?.` y `Array.isArray`), y
   * tiene que seguir funcionando cuando la peticion fallo y arriba quedo un `null`,
   * que es lo que hace VistaCobrador.
   */
  visitasResp: RespuestaVisitasDelDia | null
  // `SaldoDisponibleRuta` ya existe y es lo que devuelve
  // `obtenerSaldoDisponibleRuta`, que es de donde sale este valor (lo dice el comentario
  // de arriba). Se reutiliza en vez de `any`.
  // `Partial` porque este helper lo lee todo con `?.` y tiene que seguir funcionando
  // cuando la peticion del saldo fallo o devolvio la mitad, que es el caso que cubren las
  // pruebas. El tipo base es el que ya existe.
  saldo: Partial<SaldoDisponibleRuta> | null
  pagosDelDia: PagoParcial[]
}) => {
  const { fechaClave, visitasResp, pagosDelDia } = params
  const {
    pagosOperativos, pagosRegularizados, pagosByPrestamo, regularizadoPorCliente, regularizadoPorPrestamo,
  } = indexarPagosDelDia(pagosDelDia, fechaClave)
  // 2) Mantener track de "visitas" ya creadas para evitar sintéticos duplicados.
  //    Usamos llave por préstamo cuando exista; si no, por cliente.
  const existentes = new Set<string>()

  const obligacionesRaw = Array.isArray(visitasResp?.obligaciones) ? visitasResp.obligaciones : []

  // LOGS DE AUDITORÍA: Ver qué devuelve el backend
  if (process.env.NODE_ENV !== 'production') {
    logger.log(`[buildHistorialDiaFromBackend] Fecha: ${fechaClave}`)
    logger.log(`[buildHistorialDiaFromBackend] Obligaciones: ${obligacionesRaw.length}`)
    logger.log(
      `[buildHistorialDiaFromBackend] Visitas: ${Array.isArray(visitasResp?.visitas) ? visitasResp.visitas.length : 0}`,
    )
    console.table(
      (pagosOperativos || []).map((p: PagoParcial) => ({
        tipo: 'PAGO_HISTORIAL',
        id: p.id,
        clienteId: p.clienteId,
        prestamoId: p.prestamoId,
        montoTotal: p.montoTotal,
        fechaPago: p.fechaPago || p.creadoEn,
      })),
    )
  }

  const visitasDesdeObligaciones: VisitaRuta[] = obligacionesRaw.map((item, index: number) => {
    // `cliente` puede llegar como OBJETO o como el nombre en texto: el backend manda
    // una cosa o la otra segun el endpoint, y `build-ruta-hoy-operativa` si lo
    // contempla. Aqui no habia guarda, asi que cuando llegaba texto este `cliente`
    // quedaba siendo un string y todas las lecturas de abajo (`cliente?.id`,
    // `cliente?.nombres`) daban undefined en silencio. Con `any` no se veia.
    const clienteCrudo = item?.cliente || item?.visita?.cliente
    // El tipo es `ClienteDeObligacion` y no `Partial<Cliente>` porque es lo que de
    // verdad llego: `Cliente.nivelRiesgo` es un enum y el backend manda texto, que ya
    // nos costo un fallo cuando envio VERDE, un valor que la union no tiene. Forzarlo
    // a `Cliente` aqui seria volver a afirmar algo que no se cumple.
    const cliente: ClienteDeObligacion =
      typeof clienteCrudo === 'object' && clienteCrudo ? clienteCrudo : {}
    const nombreEnTexto = typeof clienteCrudo === 'string' ? clienteCrudo : ''
    // Igual que con el cliente: el tipo es el de lo que llego, no `PrestamoParcial`.
    // Su `cliente` puede venir como texto o no venir, y `PrestamoParcial` lo declara
    // como objeto obligatorio.
    const prestamo: PrestamoDeObligacion = item?.prestamo || {}
    const cuotaObjetivo = item?.cuotaObjetivo || prestamo?.cuotaObjetivo || null
    const prestamoId = String(item?.prestamoId || prestamo?.id || '')
    const clienteId = String(cliente?.id || item?.clienteId || '')
    // El servidor y la lista pueden incluir el mismo pago: no sumar ambos.
    const recaudadoDelDia = Math.max(
      pagosByPrestamo.get(prestamoId) || 0,
      Number(item?.recaudadoDelDia || 0),
    )
    const regularizadoDespues = prestamoId ? Number(regularizadoPorPrestamo[prestamoId] || 0) : 0
    const montoMetaPendiente = Number(
      item?.montoMetaOperativaPendiente ??
        prestamo?.montoMetaOperativaPendiente ??
        cuotaObjetivo?.saldoExigibleEnFechaOperativa ??
        0,
    )
    const cuotaNormal = Number(
      cuotaObjetivo?.montoCuotaNormal ??
        cuotaObjetivo?.montoNominal ??
        prestamo?.proximaCuota?.montoNominal ??
        prestamo?.montoCuotaNormal ??
        cuotaObjetivo?.montoCuota ??
        cuotaObjetivo?.monto ??
        prestamo?.proximaCuota?.monto ??
        prestamo?.montoCuota ??
        // Último recurso: lo que el backend dejó por cobrar en esa obligación.
        // Una obligación que llega sin cuota objetivo —un crédito recién
        // asignado, por ejemplo— se quedaba con la cuota en cero y la tarjeta
        // salía sin monto, aunque el backend sí había dicho cuánto se le debe.
        montoMetaPendiente ??
        0,
    )
    const saldoTotal = Number(
      prestamo?.saldoPendiente ?? item?.saldoTotal ?? montoMetaPendiente ?? 0,
    )
    const keyExist = prestamoId
      ? `loan-${prestamoId}`
      : clienteId
        ? `client-${clienteId}`
        : `obl-${index}`
    existentes.add(keyExist)

    // No confiar en estadoGestion crudo si no hay pago asignado por obligación
    const pagoCompletaCuota =
      recaudadoDelDia > 0 && cuotaNormal > 0 && recaudadoDelDia >= cuotaNormal
    const estadoBase = resolveEstadoHistorialFromGestion(
      item?.estadoGestion,
      cuotaObjetivo,
      regularizadoDespues,
    )
    const estado = pagoCompletaCuota ? 'pagado' : estadoBase

    // Calcular riesgo histórico con datos de la fecha
    const montoVencidoHistorico = Number(
      item?.montoVencidoAcumuladoEnFecha ??
        item?.montoVencidoAcumulado ??
        item?.saldoVencidoAcumulado ??
        item?.montoMoraAcumulada ??
        cuotaObjetivo?.montoVencidoAcumuladoEnFecha ??
        cuotaObjetivo?.saldoVencidoAcumulado ??
        cuotaObjetivo?.montoMoraAcumulada ??
        0,
    )

    const cuotasVencidasHistorico = Number(
      item?.cuotasVencidasEnFecha ??
        item?.cuotasVencidas ??
        cuotaObjetivo?.cuotasVencidasEnFecha ??
        cuotaObjetivo?.cuotasVencidas ??
        0,
    )

    const diasMoraHistorico = Number(
      item?.diasMoraEnFecha ??
        item?.diasMoraOperativos ??
        item?.diasMora ??
        cuotaObjetivo?.diasMoraEnFecha ??
        cuotaObjetivo?.diasMora ??
        0,
    )

    // Usar valores históricos del backend o valores actuales como fallback
    const montoVencidoFinal =
      montoVencidoHistorico > 0
        ? montoVencidoHistorico
        : Number(item?.montoVencidoAcumulado || item?.saldoVencidoAcumulado || 0)
    const cuotasVencidasFinal =
      cuotasVencidasHistorico > 0 ? cuotasVencidasHistorico : Number(item?.cuotasVencidas || 0)
    const diasMoraFinal = diasMoraHistorico > 0 ? diasMoraHistorico : Number(item?.diasMora || 0)

    return {
      id: `${item?.asignacionId || `hist-obligacion-${fechaClave}-${index}`}-${prestamoId || clienteId || index}`,
      cliente:
        `${cliente?.nombres || ''} ${cliente?.apellidos || ''}`.trim() || 'Cliente Sin Nombre',
      direccion: cliente?.direccion || 'Sin dirección',
      telefono: cliente?.telefono || '',
      horaSugerida: '08:00 AM',
      montoCuota: cuotaNormal,
      montoCuotaNormal: cuotaNormal,
      montoMetaOperativaPendiente: montoMetaPendiente,
      saldoTotal,
      estado,
      estadoVisita: item?.estadoVisita || prestamo?.estadoVisita || undefined,
      notasVisita: item?.notasVisita || prestamo?.notasVisita || undefined,
      proximaVisita:
        cuotaObjetivo?.fechaEfectiva ||
        cuotaObjetivo?.fechaVencimiento ||
        prestamo?.proximaCuota?.fechaVencimiento ||
        item?.visita?.proximaVisita ||
        fechaClave,
      ordenVisita: Number(item?.ordenVisita || item?.visita?.ordenVisita || index + 1),
      cobradorId: '',
      periodoRuta: frecuenciaToPeriodoRuta(
        prestamo?.frecuenciaRuta || prestamo?.frecuenciaPago || prestamo?.frecuencia || 'DIA',
      ),
      clienteId,
      prestamoId,
      cuotaActual: cuotaObjetivo?.numeroCuota || prestamo?.proximaCuota?.numeroCuota,
      // `?? undefined` porque el campo destino no admite null y el backend si puede
      // mandarlo: ausente y null significan lo mismo aqui.
      cuotasTotales: prestamo?.cantidadCuotas ?? undefined,
      tipoPrestamo: normalizarTipoCredito(prestamo?.tipoPrestamo, prestamo?.tipo),
      articuloNombre:
        normalizarTipoCredito(prestamo?.tipoPrestamo, prestamo?.tipo) === 'ARTICULO'
          ? prestamo?.articulo || prestamo?.descripcionArticulo || 'Artículo'
          : 'Préstamo',
      recaudadoDelDia: recaudadoDelDia,
      recaudadoRegularizadoDespues: regularizadoDespues,
      diasMora: diasMoraFinal,
      cuotasVencidas: cuotasVencidasFinal,
      montoVencidoAcumulado: montoVencidoFinal,
      saldoVencidoAcumulado: montoVencidoFinal,
      montoMoraAcumulada: montoVencidoFinal,
      pendienteAprobacion:
        Boolean(prestamo?.esProvisional) ||
        String(prestamo?.estadoAprobacion || '').toUpperCase() === 'PENDIENTE',
      esProvisional: Boolean(prestamo?.esProvisional),
      cuotaObjetivo,
    }
  })

  // Calcular riesgo de obligación para todas las visitas
  // El retorno se ANOTA por el mismo motivo que el `flatMap` de abajo: asi cada rama se
  // compara contra `VisitaRuta` y no contra la otra, y los literales no se ensanchan.
  const visitasConRiesgo = visitasDesdeObligaciones.map(
    (visita: VisitaParcial): VisitaRuta => {
    const nivelRiesgoRaw = resolveRiesgoObligacion({
      row: visita,
      prestamo: visita.prestamo || {},
      cuotaObjetivo: visita.cuotaObjetivo,
      estadoCalculado: visita.estado,
      diasMora: visita.diasMora,
      cuotasVencidas: visita.cuotasVencidas,
      esProvisional: visita.esProvisional,
    })
    const nivelRiesgo = normalizeNivelRiesgo(nivelRiesgoRaw)
    // `as const` en los dos literales y el retorno anotado: este map produce la lista de
    // visitas del historial, y sin eso `prioridad` se ensancha a `string` y el spread de
    // `visita` (que es PARCIAL) deja el `id` opcional. Las dos cosas hacian que el
    // resultado no fuera una `VisitaRuta`, y el `any` de antes lo tapaba.
    const prioridad =
      nivelRiesgoRaw === 'ROJO' || nivelRiesgoRaw === 'LISTA_NEGRA'
        ? ('alta' as const)
        : ('media' as const)
    return {
      ...visita,
      id: visita.id || '',
      clienteId: visita.clienteId || '',
      // 'DIA' es el valor por defecto de `PeriodoRuta`, que es la union de la ruta
      // ('DIA' | 'SEMANA' | 'QUINCENA' | 'MES') y no la frecuencia del credito.
      periodoRuta: visita.periodoRuta || 'DIA',
      cobradorId: visita.cobradorId || '',
      ordenVisita: visita.ordenVisita || 0,
      proximaVisita: visita.proximaVisita || '',
      estado: visita.estado || 'pendiente',
      saldoTotal: visita.saldoTotal || 0,
      montoCuota: visita.montoCuota || 0,
      horaSugerida: visita.horaSugerida || '',
      telefono: visita.telefono || '',
      direccion: visita.direccion || '',
      cliente: visita.cliente || '',
      nivelRiesgo,
      prioridad,
      }
    },
  )

  // 3) Mapear visitas del backend a `VisitaRuta` (shape que espera el UI).
  //    Nota: aquí NO aplicamos la lógica pesada de mapeo/asignación del día actual.
  //    Para historial, la mayoría de campos se debe respetar del backend si viene.
  const visitas: VisitaRuta[] =
    visitasConRiesgo.length > 0
      ? visitasConRiesgo
      : (visitasResp?.visitas || []).flatMap((
          item,
          index: number,
        ): VisitaRuta[] => {
          // El retorno se ANOTA: este `flatMap` tiene dos ramas (con creditos y sin
          // ellos) y sin anotacion TypeScript compara una contra la otra en vez de
          // comparar las dos contra `VisitaRuta`, que es lo que importa.
          // `clienteComoObjeto`: el cliente puede llegar como texto con solo el nombre.
          const cliente = clienteComoObjeto(item?.cliente)
          const prestamos = Array.isArray(item?.prestamos) ? item.prestamos : []

          // Si no hay préstamos, caer a una sola visita por cliente como antes.
          if (prestamos.length === 0) {
            const recaudadoDelDia = 0 // Sin prestamoId, no aplicar pagos (evitar contaminación por clienteId)
            const regularizadoDespues = 0
            const keyExist = cliente?.id ? `client-${cliente.id}` : `client-idx-${index}`
            existentes.add(keyExist)
            return [
              {
                id: item?.asignacionId || `hist-${fechaClave}-${index}`,
                cliente:
                  `${cliente?.nombres || ''} ${cliente?.apellidos || ''}`.trim() ||
                  'Cliente Sin Nombre',
                direccion: cliente?.direccion || 'Sin dirección',
                telefono: cliente?.telefono || '',
                horaSugerida: '08:00 AM',
                montoCuota: recaudadoDelDia > 0 ? recaudadoDelDia : 0,
                saldoTotal: Number(item?.saldoTotal ?? 0),
                // `estadoVisitaDeHistorial` porque `item.estado` es texto de la API y el
                // destino una union cerrada.
                estado: item?.estado
                  ? estadoVisitaDeHistorial(item.estado)
                  : recaudadoDelDia > 0 || regularizadoDespues > 0
                    ? ('pagado' as const)
                    : ('pendiente' as const),
                // Preservar estadoVisita del backend (ej: 'ausente') para mostrar el badge correcto
                estadoVisita: item?.estadoVisita || undefined,
                proximaVisita: item?.proximaVisita || fechaClave,
                ordenVisita: item?.ordenVisita || index + 1,
                cobradorId: '',
                periodoRuta: 'DIA',
                clienteId: cliente?.id || '',
                prestamoId: String(item?.prestamoId || ''),
                recaudadoDelDia: recaudadoDelDia,
                recaudadoRegularizadoDespues: regularizadoDespues,
              },
            ]
          }

          const prestamoPreferidoId = String(
            item?.prestamoId ||
              prestamos.find((p: PrestamoDeObligacion) => Number(p?.saldoPendiente || 0) > 0)?.id ||
              '' ||
              prestamos[0]?.id ||
              '',
          )

          const prestamosSeleccionados = prestamoPreferidoId
            ? prestamos.filter((p: PrestamoDeObligacion) => String(p?.id || '') === prestamoPreferidoId)
            : prestamos

          const lista = (
            prestamosSeleccionados.length > 0 ? prestamosSeleccionados : [prestamos[0]]
          ).filter(Boolean)

          return lista.map((p: PrestamoDeObligacion, loanIdx: number) => {
            const prestamoId = String(p?.id || prestamoPreferidoId || '')
            const recaudadoDelDia = pagosByPrestamo.get(prestamoId) || 0
            const regularizadoDespues = prestamoId
              ? Number(regularizadoPorPrestamo[prestamoId] || 0)
              : cliente?.id
                ? Number(regularizadoPorCliente[cliente.id] || 0)
                : 0

            const proximaCuota: CuotaOperativa = p?.proximaCuota || {}
            const montoCuotaBase = Number(p?.montoCuota ?? proximaCuota?.monto ?? 0)
            const montoGestionado = recaudadoDelDia + regularizadoDespues
            const montoCuotaDisplay =
              montoGestionado > 0 ? Math.max(montoCuotaBase, montoGestionado) : montoCuotaBase

            const saldoTotal = Number(p?.saldoPendiente ?? 0)
            const proxEstado = String(proximaCuota?.estado || '').toUpperCase()

            // `EstadoVisita` y no texto suelto: `item.estado` viene de la API como string y
            // el destino es una union cerrada. `normalizeEstadoVisitaHistorial` ya existe en
            // este archivo, pero devuelve TEXTO normalizado, no la union: por eso hace falta
            // `estadoVisitaDeHistorial`, que si la garantiza.
            let estado: EstadoVisita = estadoVisitaDeHistorial(item?.estado)
            if (!item?.estado) {
              if (saldoTotal <= 0) estado = 'pagado'
              else if (proxEstado === 'PAGADA' || proxEstado === 'PAGADO') estado = 'pagado'
              else if (proxEstado === 'VENCIDA' || proxEstado === 'ATRASADA') estado = 'en_mora'
              else if (montoGestionado > 0 && montoGestionado >= montoCuotaBase - 1)
                estado = 'pagado'
            }

            // Si el backend no reporta estado y no hay pago asociado a este préstamo, no marcarlo como pagado
            // por pagos del cliente de otros préstamos.
            if (!item?.estado && montoGestionado <= 0 && estado === 'pagado') estado = 'pendiente'

            const periodoRuta = frecuenciaToPeriodoRuta(
              p?.frecuenciaRuta || p?.frecuenciaPago || p?.frecuencia || 'DIA',
            )

            const keyExist = prestamoId
              ? `loan-${prestamoId}`
              : cliente?.id
                ? `client-${cliente.id}`
                : `client-idx-${index}`
            existentes.add(keyExist)

            // Anotado a proposito: mas abajo se le asignan los campos de mora
            // (`montoVencidoAcumulado`, `diasMora`, ...). Sin el tipo, TypeScript infiere solo
            // las claves del literal y esas asignaciones no compilan, que es lo que el
            // `as any` del final estaba tapando.
            const visitaBase: VisitaRuta = {
              id: `${item?.asignacionId || `hist-${fechaClave}-${index}`}-${prestamoId || loanIdx}`,
              cliente:
                `${cliente?.nombres || ''} ${cliente?.apellidos || ''}`.trim() ||
                'Cliente Sin Nombre',
              direccion: cliente?.direccion || 'Sin dirección',
              telefono: cliente?.telefono || '',
              horaSugerida: '08:00 AM',
              montoCuota: montoCuotaDisplay,
              saldoTotal,
              estado,
              // Preservar estadoVisita del backend (ej: 'ausente') para mostrar el badge correcto
              estadoVisita: item?.estadoVisita || undefined,
              proximaVisita: item?.proximaVisita || proximaCuota?.fechaVencimiento || fechaClave,
              ordenVisita: (item?.ordenVisita ? Number(item.ordenVisita) : index + 1) + loanIdx,
              cobradorId: '',
              periodoRuta,
              clienteId: cliente?.id || '',
              prestamoId,
              recaudadoDelDia: recaudadoDelDia,
              recaudadoRegularizadoDespues: regularizadoDespues,
              pendienteAprobacion:
                Boolean(p?.esProvisional) ||
                String(p?.estadoAprobacion || '').toUpperCase() === 'PENDIENTE',
              esProvisional: Boolean(p?.esProvisional),
            }

            // Calcular riesgo histórico desde campos históricos del backend
            const montoVencidoFinal = Number(
              item?.montoVencidoAcumuladoEnFecha ??
                item?.montoVencidoAcumulado ??
                item?.saldoVencidoAcumulado ??
                item?.montoMoraAcumulada ??
                proximaCuota?.montoVencidoAcumuladoEnFecha ??
                proximaCuota?.saldoVencidoAcumulado ??
                proximaCuota?.montoMoraAcumulada ??
                0,
            )
            const cuotasVencidasFinal = Number(
              item?.cuotasVencidasEnFecha ??
                item?.cuotasVencidas ??
                proximaCuota?.cuotasVencidasEnFecha ??
                proximaCuota?.cuotasVencidas ??
                0,
            )
            const diasMoraFinal = Number(
              item?.diasMoraEnFecha ??
                item?.diasMoraOperativos ??
                item?.diasMora ??
                proximaCuota?.diasMoraEnFecha ??
                proximaCuota?.diasMora ??
                0,
            )

            // Asignar campos de riesgo a la visita base
            visitaBase.montoVencidoAcumulado = montoVencidoFinal
            visitaBase.saldoVencidoAcumulado = montoVencidoFinal
            visitaBase.montoMoraAcumulada = montoVencidoFinal
            visitaBase.cuotasVencidas = cuotasVencidasFinal
            visitaBase.diasMora = diasMoraFinal
            visitaBase.enMoraHistorico = diasMoraFinal > 0 || montoVencidoFinal > 0

            // Calcular riesgo de obligación con datos históricos
            const nivelRiesgoRaw = resolveRiesgoObligacion({
              row: visitaBase,
              prestamo: p,
              cuotaObjetivo: proximaCuota,
              estadoCalculado: estado,
              diasMora: diasMoraFinal,
              cuotasVencidas: cuotasVencidasFinal,
              esProvisional: visitaBase.esProvisional,
            })
            const nivelRiesgo = normalizeNivelRiesgo(nivelRiesgoRaw)
            const prioridad =
              nivelRiesgoRaw === 'ROJO' || nivelRiesgoRaw === 'LISTA_NEGRA'
                ? ('alta' as const)
                : ('media' as const)

            return {
              ...visitaBase,
              nivelRiesgo,
              nivelRiesgoObligacion: nivelRiesgoRaw,
              prioridad,
            }
          })
        })

  const sinteticos = visitasPorPagosSinTarjeta(
    fechaClave, existentes, visitas.length, pagosOperativos, pagosRegularizados,
  )

  const todasVisitas = [...visitas, ...sinteticos].map(normalizeVisitaHistorial)

  // Reconstruir visitas desde pagos si no vienen en obligaciones
  const prestamosEnVisitas = new Set<string>()
  for (const v of todasVisitas) {
    const prestamoId = String(v?.prestamoId || '').trim()
    if (prestamoId) prestamosEnVisitas.add(prestamoId)
  }

  for (const pago of pagosOperativos) {
    const prestamoId = String(pago?.prestamoId || pago?.prestamo?.id || '').trim()
    if (!prestamoId) continue

    const yaExiste = prestamosEnVisitas.has(prestamoId)
    if (yaExiste) continue

    // Buscar préstamo/cuotas si hace falta y agregar visita histórica mínima
    const prestamo = pago?.prestamo || null
    const cliente = pago?.cliente || null

    todasVisitas.push({
      id: `hist-pago-${prestamoId}`,
      cliente: cliente
        ? `${cliente?.nombres || ''} ${cliente?.apellidos || ''}`.trim()
        : 'Cliente',
      direccion: cliente?.direccion || '',
      telefono: cliente?.telefono || '',
      horaSugerida: '08:00 AM',
      montoCuota: Number(pago?.montoCuotaEsperado || pago?.montoTotal || 0),
      montoCuotaNormal: Number(pago?.montoCuotaEsperado || pago?.montoTotal || 0),
      saldoTotal: Number(prestamo?.saldoPendiente ?? 0),
      estado: 'pagado',
      proximaVisita: fechaClave,
      ordenVisita: todasVisitas.length + 1,
      prioridad: 'media',
      nivelRiesgo: mapNivelRiesgo(cliente?.nivelRiesgo),
      cobradorId: '',
      periodoRuta: frecuenciaToPeriodoRuta(
        prestamo?.frecuenciaRuta || prestamo?.frecuenciaPago || 'DIA',
      ),
      clienteId: pago?.clienteId || cliente?.id || '',
      prestamoId,
      cuotaActual: pago?.cuota?.numeroCuota,
      cuotasTotales: prestamo?.cantidadCuotas,
      tipoPrestamo: normalizarTipoCredito(prestamo?.tipoPrestamo, prestamo?.tipo),
      articuloNombre:
        normalizarTipoCredito(prestamo?.tipoPrestamo, prestamo?.tipo) === 'ARTICULO'
          ? prestamo?.articulo || prestamo?.descripcionArticulo || 'Artículo'
          : 'Préstamo',
      recaudadoDelDia: Number(pago?.montoTotal || 0),
      recaudadoRegularizadoDespues: 0,
    })
  }

  // LOGS DE AUDITORÍA: Ver las visitas finales
  if (process.env.NODE_ENV !== 'production') {
    console.table(
      todasVisitas.map((v: VisitaParcial) => ({
        tipo: 'VISITA_HISTORIAL',
        cliente: v.cliente,
        clienteId: v.clienteId,
        prestamoId: v.prestamoId,
        cuotaId: v.cuotaId,
        cuotaActual: v.cuotaActual,
        montoCuota: v.montoCuota,
        montoCuotaNormal: v.montoCuotaNormal,
        saldoTotal: v.saldoTotal,
        recaudadoDelDia: v.recaudadoDelDia,
        estado: v.estado,
        montoVencidoAcumulado: v.montoVencidoAcumulado,
        saldoVencidoAcumulado: v.saldoVencidoAcumulado,
        cuotasVencidas: v.cuotasVencidas,
        diasMora: v.diasMora,
        nivelRiesgo: v.nivelRiesgo,
        nivelRiesgoObligacion: v.nivelRiesgoObligacion,
      })),
    )
  }

  // El estado del crédito por sí solo no demuestra que hubo gestión en esta jornada.
  const filteredVisitas = todasVisitas.filter((v: VisitaParcial) => {
    const isSaldado =
      String(v.estado || '').toLowerCase() === 'pagado' && Number(v.saldoTotal || 0) <= 0
    return !(isSaldado && !hasGestionHistorial(v))
  })

  const resumenFinal = resumirHistorial(filteredVisitas, pagosRegularizados, visitasResp?.resumen ?? {})
  // Logs de validación para historial final
  if (process.env.NODE_ENV !== 'production') {
    console.table(
      filteredVisitas.map((v: VisitaParcial) => ({
        tipo: 'HISTORIAL_FINAL',
        cliente: v.cliente,
        prestamoId: v.prestamoId,
        estado: v.estado,
        montoCuotaNormal: v.montoCuotaNormal,
        recaudadoDelDia: v.recaudadoDelDia,
        montoVencidoAcumulado: v.montoVencidoAcumulado,
        cuotasVencidas: v.cuotasVencidas,
        diasMora: v.diasMora,
        nivelRiesgo: v.nivelRiesgo,
        nivelRiesgoObligacion: v.nivelRiesgoObligacion,
      })),
    )
    logger.log('[HISTORIAL_RESUMEN_FINAL]', resumenFinal)
  }

  return { resumen: resumenFinal, visitas: filteredVisitas }
}
