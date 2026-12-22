import { logger } from '@/lib/logger'
import { apiRequest } from '@/lib/api/api'
import { syncService } from '@/lib/offline/syncService'
import { conRespaldoOffline, esErrorDeRed } from '@/lib/offline/conRespaldoOffline'
import { EstadoPrestamo, FrecuenciaPago, EstadoCuota, TipoAmortizacion } from '@/types/enums'
import type { Prestamo } from '@/types/domain'
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'
import type { PrestamoDelListado } from '@/types/domain'
import type { PrestamoCreado } from '@/lib/creditos/prestamo-creado'

export interface CondicionesArticuloHistorico {
  precio: number
  inicial: number
  abonosPosterioresALaInicial: number
  notas?: string
  calendario?: Pick<CambiosPlanAdministrativo, 'plazoMeses' | 'cantidadCuotas' | 'frecuenciaPago' | 'fechaInicio' | 'fechaPrimerCobro' | 'fechaSiguienteCuota'>
  version?: number
}

interface ImportesArticuloHistorico {
  precio: number | null
  inicial: number
  monto: number
  saldo: number
  pagado: number
}

interface CuotaArticuloHistorico {
  id: string
  numero: number
  monto: number
  pagado: number
  vence: string
}

export interface RevisionArticuloHistorico {
  huella: string
  estadoAnterior: string
  estadoNuevo: EstadoPrestamo
  propuestaCalendario?: { conservadas: number; futuras: CuotaSimuladaEdicion[] } | null
  plan: {
    antes: ImportesArticuloHistorico
    despues: ImportesArticuloHistorico
    abonadoHistoricoAntes: number
    abonadoHistoricoDespues: number
    pagosPosterioresConservados: number
    cambios: { antes: CuotaArticuloHistorico; despues: CuotaArticuloHistorico }[]
  }
}

const generarIdempotencyKey = (prefix: string) => {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12)
  return `${prefix}-${Date.now()}-${random}`
}

export type { EstadoPrestamo, FrecuenciaPago, EstadoCuota, Prestamo }

export interface Cuota {
  id: string
  prestamoId: string
  numeroCuota: number
  fechaVencimiento: string
  monto: number
  montoCapital: number
  montoInteres: number
  montoInteresMora: number
  estado: EstadoCuota
  montoPagado: number
  /** Desglose de lo pagado en la cuota (real + abonado supuesto de
   *  importados). Solo lo calcula el backend en créditos históricos. */
  capitalPagado?: number
  interesPagado?: number
  interesMoraPagado?: number
  excedenteEnviado?: number
  excedentesEnviados?: Array<{
    numeroCuotaDestino: number | null
    monto: number
    tratamiento: string
  }>
  excedenteRecibido?: number
  excedentesRecibidos?: Array<{
    numeroCuotaOrigen: number | null
    monto: number
    tratamiento: string
  }>
  fechaPago: string | null
  extensionId?: string | null
  cargoProrroga?: number
  fechaVencimientoProrroga: string | null
  /** Gestión de ruta de esa fecha: la trae `GET /loans/:id/cuotas`. */
  estadoVisita?: string | null
  notasVisita?: string | null
  fechaVisita?: string | null
  rutaVisita?: { id: string; nombre: string; codigo?: string | null } | null
  cobradorVisita?: string | null
  /** Quien registro la gestion; puede ser oficina/supervisor, no el cobrador. */
  registradoPorVisita?: string | null
  /** `GET /loans/:id/cuotas` lo incluye: DetallePago real detrás de la cuota. */
  _count?: { detallesPago: number }
  /**
   * `GET /loans/:id/cuotas` lo calcula: la cuota tiene DetallePago con
   * Transacción de caja detrás. Los detalles de correcciones administrativas
   * no la tienen y la fecha del abono sí se puede corregir aquí.
   */
  tienePagoReal?: boolean
  creadoEn: string
  actualizadoEn: string
}

export interface CrearPrestamoDto {
  /**
   * Clave de idempotencia para el modo offline.
   *
   * La cola trata esta operación como idempotente (ver `idempotentTypes` en
   * `syncService`), así que esta clave es lo que evita que una creación encolada se
   * aplique dos veces si el sync reintenta. El servicio ya la ponía —y la leía con
   * un `as any`, porque la interfaz no la declaraba—; ahora está declarada.
   */
  idempotencyKey?: string
  clienteId: string
  productoId?: string
  /**
   * Cuántas unidades del artículo se financian.
   *
   * Declarado y no `as any`: el backend valida con DTO, y lo que no está
   * declarado allí lo descarta `whitelist` sin avisar. Aquí pasaba lo mismo al
   * revés —la pantalla lo mandaba y el tipo no lo tenía—, y sin este campo el
   * backend recalcula el monto con el precio de UNA unidad.
   */
  cantidadProducto?: number
  precioProductoId?: string
  tipoPrestamo: string
  monto: number
  tasaInteres: number
  tasaInteresMora: number
  plazoMeses: number
  cantidadCuotas?: number
  frecuenciaPago: FrecuenciaPago
  tipoAmortizacion?: TipoAmortizacion
  fechaInicio: string
  fechaPrimerCobro?: string
  creadoPorId: string
  cuotaInicial?: number
  esCarteraPrevia?: boolean
  notas?: string
  garantia?: string
  /**
   * Ruta destino del crédito. El backend la valida contra las rutas del
   * creador (cobrador/supervisor/coordinador solo las suyas) y la usa tanto
   * para `Prestamo.rutaId` como para asignar al cliente si aún no está en
   * ella. Sin ella, se usa la ruta activa del cliente o falla si no tiene.
   */
  rutaId?: string
}

/**
 * Un adjunto del credito, espejo de `ArchivoPrestamoDto` del backend
 * (update-loan.dto.ts:30-73). Solo `tipoContenido` y `tipoArchivo` son obligatorios
 * alli; el resto es opcional.
 */
export interface ArchivoDePrestamo {
  tipoContenido: string
  tipoArchivo: string
  nombreOriginal?: string
  nombreAlmacenamiento?: string
  ruta?: string
  url?: string
  tamanoBytes?: number
  formato?: string
}

export interface CambiosPrestamo {
  monto?: number
  tasaInteres?: number
  plazoMeses?: number
  cantidadCuotas?: number
  frecuenciaPago?: string
  notas?: string
  tasaInteresMora?: number
  cuotaInicial?: number
  fechaInicio?: string
  garantia?: string
  tipoAmortizacion?: TipoAmortizacion
  archivos?: ArchivoDePrestamo[]
  version?: number
}

export type CuotaSimuladaEdicion = Pick<Cuota, 'numeroCuota' | 'fechaVencimiento' | 'monto' | 'montoCapital' | 'montoInteres'>
  & Partial<Pick<Cuota, 'montoPagado' | 'fechaVencimientoProrroga'>>

export interface SimulacionEdicionPrestamo {
  devolucion?: { cajaId: string; nombre: string } | null
  interesTotal: number
  totalFinal: number
  cuotaProyectada: number | null
  plazoInteresMeses: number | null
  cuotas: CuotaSimuladaEdicion[]
  huella?: string
  cuotasConservadas?: number
  saldoPendiente?: number
  pagado?: number
  abonosHistoricos?: number
  pagosPosteriores?: number
  estadoPropuesto?: EstadoPrestamo
  ajusteCartera?: { diferenciaCapital: number } | null
  ajusteVenta?: {
    precioAnterior: number
    precioNuevo: number
    inicialAnterior: number
    inicialNueva: number
  } | null
  cambioArticulo?: {
    productoAnteriorId: string | null
    productoNuevoId: string
    nombreAnterior: string | null
    nombreNuevo: string
    unidades: number
    costoAnterior: number
    costoNuevo: number
  } | null
  ajusteCorreccion?: {
    tipo: 'EFECTIVO' | 'ARTICULO'
    diferenciaCapital: number
    precioAnterior: number | null
    precioNuevo: number | null
  } | null
  correccionesCuotas?: Array<{
    cuotaId: string
    numeroCuota: number
    antes: { monto: number; montoCapital: number; montoInteres: number; montoInteresMora: number; montoPagado: number }
    despues: { monto: number; montoCapital: number; montoInteres: number; montoInteresMora: number; montoPagado: number }
  }>
  excedente?: {
    total: number
    tratamiento: 'VENCIDAS' | 'CAPITAL' | 'SALDO_FAVOR' | 'DEVOLUCION' | null
    aplicaciones: Array<{
      origenCuotaId: string
      numeroCuota: number
      monto: number
      montoCapital: number
      montoInteres: number
      montoInteresMora: number
      tratamiento: string
    }>
    remanentes: Array<{
      origenCuotaId: string
      numeroCuota: number
      monto: number
      montoCapital: number
      montoInteres: number
      montoInteresMora: number
    }>
    interesCondonadoAdicional: number
    saldoAFavor: number
  } | null
}

export interface CorreccionCuotaObligacion {
  cuotaId: string
  montoCapital: number
  montoInteres: number
  montoInteresMora?: number
  /**
   * Abonado registrado corregido. Solo cuotas de cartera histórica
   * importada (sin pagos reales detrás); el backend lo rechaza en el resto.
   */
  montoPagado?: number
}

export type TratamientoExcedente = 'VENCIDAS' | 'CAPITAL' | 'SALDO_FAVOR' | 'DEVOLUCION'

export interface CambiosPlanAdministrativo extends CambiosPrestamo {
  precioPactado?: string
  productoId?: string
  fechaPrimerCobro?: string
  fechaSiguienteCuota?: string
  correccionesCuotas?: CorreccionCuotaObligacion[]
  tratamientoExcedente?: TratamientoExcedente
  /** Solo créditos de carga histórica: reescribe únicamente los vencimientos. */
  soloCalendario?: boolean
  /** Solo cartera histórica sin pagos reales: reemplaza el plan completo de cuotas. */
  reconstruirPlan?: boolean
}

export type TipoCambioPlan = 'CORRECCION' | 'ACUERDO'

export interface FiltrosPrestamos {
  estado?: string
  ruta?: string
  search?: string
  tipo?: string
  page?: number
  limit?: number
  /** Estados a excluir de los resultados */
  excluirEstados?: string[]
  /**
   * Solo los créditos de este cliente.
   *
   * Es un id, no texto. `search` compara contra el número de préstamo, el
   * nombre, el apellido, la cédula y el producto: mandarle un UUID no
   * encuentra nada nunca, que es lo que le pasaba a la pantalla de cobrar en
   * la oficina.
   */
  clienteId?: string
  /**
   * Frecuencia de pago del crédito: `DIARIO` | `SEMANAL` | `QUINCENAL` |
   * `MENSUAL`. Se resuelve en el backend sobre el campo del préstamo, así que
   * el listado, la paginación y el total salen del mismo criterio.
   */
  frecuencia?: string
}

export interface EstadisticasPrestamos {
  total: number
  activos: number
  atrasados: number
  morosos: number
  pagados: number
  cancelados: number
  montoTotal: number
  montoPrestado?: number
  interesTotal?: number
  montoPendiente: number
  moraTotal: number
}

export interface RespuestaPrestamos {
  /**
   * Ojo: NO son modelos `Prestamo`. GET /loans devuelve una vista ya
   * calculada, con otro vocabulario -`montoTotal`, `montoPendiente`,
   * `cuotasTotales`- y el cliente y la ruta aplanados a texto. Decir aqui
   * `Prestamo[]` hacia que las pantallas del listado tuvieran que tratar cada
   * fila como `any` para poder leerla.
   */
  prestamos: PrestamoDelListado[]
  estadisticas: EstadisticasPrestamos
  paginacion: {
    total: number
    pagina: number
    limite: number
    totalPaginas: number
  }
}

export type OrigenGestionReprogramacion = 'CIERRE_PENDIENTE'

export type ReprogramacionContextoPayload = {
  fechaOperativaRuta?: string
  origenGestion?: OrigenGestionReprogramacion
  idempotencyKey?: string
}

export type SolicitarReprogramacionCuotaPayload = {
  prestamoId: string
  cuotaId: string
  nuevaFecha: string
  motivo: string
} & ReprogramacionContextoPayload

export type ReprogramarPrestamoPayload = {
  fecha: string
  motivo: string
  cobradorId: string
} & ReprogramacionContextoPayload

export function buildReprogramacionCierrePendienteKey({
  rutaId,
  fechaOperativa,
  clienteId,
  prestamoId,
  cuotaId,
  nuevaFecha,
}: {
  rutaId?: string
  fechaOperativa?: string
  clienteId?: string
  prestamoId?: string
  cuotaId?: string
  nuevaFecha?: string
}) {
  return [
    'REPROGRAMACION_CIERRE_PENDIENTE',
    rutaId || 'SIN_RUTA',
    fechaOperativa || 'SIN_FECHA_OPERATIVA',
    clienteId || 'SIN_CLIENTE',
    prestamoId || 'SIN_PRESTAMO',
    cuotaId || 'SIN_CUOTA',
    nuevaFecha || 'SIN_NUEVA_FECHA',
  ].join(':')
}

export const prestamosService = {
  /**
   * Obtener todos los préstamos con filtros
   */
  async obtenerPrestamos(filtros?: FiltrosPrestamos, opciones?: { sinCache?: boolean }): Promise<RespuestaPrestamos> {
    const params = new URLSearchParams()

    if (filtros?.estado) params.append('estado', filtros.estado)
    if (filtros?.ruta) params.append('ruta', filtros.ruta)
    if (filtros?.search) params.append('search', filtros.search)
    if (filtros?.tipo) params.append('tipo', filtros.tipo)
    if (filtros?.page) params.append('page', filtros.page.toString())
    if (filtros?.limit) params.append('limit', filtros.limit.toString())
    if (filtros?.clienteId) params.append('clienteId', filtros.clienteId)
    if (filtros?.frecuencia) params.append('frecuencia', filtros.frecuencia)
    // Exclusiones: cada estado se envía como parámetro repetido al backend
    if (filtros?.excluirEstados?.length) {
      filtros.excluirEstados.forEach((e) => params.append('excluirEstado', e))
    }

    const query = params.toString()
    const endpoint = query ? `/loans?${query}` : '/loans'

    return apiRequest<RespuestaPrestamos>('GET', endpoint, undefined, opciones?.sinCache ? { cacheTTL: 0 } : undefined)
  },

  /**
   * Obtener un préstamo por ID
   */
  async obtenerPrestamoPorId(id: string): Promise<Prestamo> {
    return apiRequest<Prestamo>('GET', `/loans/${id}`)
  },

  async obtenerPrestamoArchivadoPorId(id: string): Promise<Prestamo> {
    return apiRequest<Prestamo>('GET', `/loans/${id}/archived`)
  },

  /**
   * Restaurar un préstamo eliminado
   */
  async restaurarPrestamo(id: string, motivo?: string): Promise<Prestamo> {
    return conRespaldoOffline(
      () => apiRequest<Prestamo>('PATCH', `/loans/${id}/restore`, { motivo }),
      {
        type: 'prestamo_restaurar',
        endpoint: `/loans/${id}/restore`,
        method: 'PATCH',
        data: { motivo },
        description: `Restaurar préstamo ${id}`,
      },
      { id } as Prestamo,
    )
  },

  /**
   * Reabrir un crédito cerrado (pagado o incumplido) para corregirlo.
   * Operación administrativa en línea: no se encola offline.
   */
  async reabrirCreditoCerrado(id: string, motivo: string): Promise<unknown> {
    return apiRequest('PATCH', `/loans/${id}/reabrir-cerrado`, { motivo })
  },

  /**
   * Archivar préstamo como pérdida y agregar cliente a blacklist
   */
  async archivarPrestamo(prestamoId: string, data: { motivo: string; notas?: string }) {
    try {
      return await apiRequest('POST', `/loans/${prestamoId}/archive`, data)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando archivado de prestamo en cola...')
        await syncService.enqueueOperation(
          'prestamo_archivar',
          `/loans/${prestamoId}/archive`,
          'POST',
          data,
          `Archivar préstamo ID: ${prestamoId}`,
        )
        return { esOffline: true }
      }
      throw error
    }
  },

  /**
   * Crear un nuevo préstamo (con soporte Offline)
   */
  async crearPrestamo(data: CrearPrestamoDto): Promise<PrestamoCreado> {
    const payload = {
      ...data,
      idempotencyKey: data.idempotencyKey || generarIdempotencyKey('prestamo'),
    }

    try {
      return await apiRequest<PrestamoCreado>('POST', '/loans', payload)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando creacion de préstamo en cola...')
        const tempId = `temp-loan-${Date.now()}`

        await syncService.enqueueOperation(
          'prestamo_create',
          '/loans',
          'POST',
          payload,
          `Nuevo Préstamo (Offline): $${payload.monto}`,
          undefined,
          tempId,
        )

        // Retornar objeto temporal
        return {
          id: tempId,
          numeroPrestamo: 'OFFLINE',
          clienteId: payload.clienteId,
          monto: payload.monto,
          tasaInteres: payload.tasaInteres,
          plazoMeses: payload.plazoMeses,
          fechaInicio: payload.fechaInicio,
          // 'PENDIENTE' no es un estado de prestamo: la union EstadoPrestamo no
          // lo tiene. Un prestamo que espera aprobacion es PENDIENTE_APROBACION,
          // que es el que pone el backend (loans.service, estadoInicial).
          estado: 'PENDIENTE_APROBACION',
          esOffline: true,
        }
      }
      throw error
    }
  },

  /**
   * Eliminar un préstamo
   */
  async eliminarPrestamo(id: string, userId: string): Promise<void> {
    try {
      return await apiRequest<void>('DELETE', `/loans/${id}`, { userId })
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando eliminacion de prestamo en cola...')
        await syncService.enqueueOperation(
          'prestamo_eliminar',
          `/loans/${id}`,
          'DELETE',
          { userId },
          `Eliminar préstamo ID: ${id}`,
        )
        return
      }
      throw error
    }
  },

  /**
   * Obtener cuotas de un préstamo
   */
  async obtenerCuotas(prestamoId: string): Promise<Cuota[]> {
    return apiRequest<Cuota[]>('GET', `/loans/${prestamoId}/cuotas`)
  },

  /**
   * Las cuotas de VARIOS créditos en una sola petición.
   *
   * Existe porque pedirlas de una en una dentro de un bucle era el patrón más caro de la
   * app: el tablero operativo recorría rutas, dentro de cada ruta sus asignaciones y
   * dentro de cada asignación sus préstamos, llamando a `obtenerCuotas` en el nivel más
   * hondo. Cien préstamos eran cien peticiones.
   *
   * Devuelve un objeto indexado por id de préstamo. Los ids que no existan o que el rol
   * no pueda ver simplemente no aparecen: el backend filtra por alcance, así que un
   * cobrador no ve las cuotas de una ruta ajena ni aunque mande el id.
   *
   * El backend rechaza más de 300 ids de golpe, así que se trocea aquí.
   */
  async obtenerCuotasDeVarios(prestamoIds: string[]): Promise<Record<string, Cuota[]>> {
    const ids = [...new Set(prestamoIds.filter(Boolean))]
    if (ids.length === 0) return {}

    const TAMANO_LOTE = 200
    const lotes: string[][] = []
    for (let i = 0; i < ids.length; i += TAMANO_LOTE) {
      lotes.push(ids.slice(i, i + TAMANO_LOTE))
    }

    const respuestas = await Promise.all(
      lotes.map((lote) =>
        apiRequest<Record<string, Cuota[]>>(
          'GET',
          `/loans/cuotas?ids=${lote.map(encodeURIComponent).join(',')}`,
        ).catch(() => ({}) as Record<string, Cuota[]>),
      ),
    )

    return Object.assign({}, ...respuestas) as Record<string, Cuota[]>
  },

  async simularEdicion(id: string, cambios: CambiosPrestamo): Promise<SimulacionEdicionPrestamo> {
    return apiRequest('POST', `/loans/${id}/simular-edicion`, cambios)
  },

  async simularCorreccionArticuloHistorico(id: string, datos: CondicionesArticuloHistorico): Promise<RevisionArticuloHistorico> {
    return apiRequest('POST', `/loans/${id}/correccion-articulo-historico/simular`, datos)
  },

  async confirmarCorreccionArticuloHistorico(
    id: string, datos: CondicionesArticuloHistorico & { motivo: string; huella: string; tipoCambio?: 'CORRECCION' },
  ): Promise<RevisionArticuloHistorico> {
    return apiRequest('PATCH', `/loans/${id}/correccion-articulo-historico`, datos)
  },

  async reversarCargoProrroga(id: string, extensionId: string, motivo: string): Promise<{ montoReversado: number }> {
    return apiRequest('POST', `/loans/${id}/prorrogas/${extensionId}/reversar-cargo`, { motivo })
  },

  async corregirFechaCuota(
    prestamoId: string,
    cuotaId: string,
    datos: { nuevaFechaVencimiento?: string; nuevaFechaPago?: string; motivo: string },
  ): Promise<{ cuota: Cuota; estadoPrestamo: string }> {
    return apiRequest('PATCH', `/loans/${prestamoId}/cuotas/${cuotaId}`, datos)
  },

  async simularPlanAdministrativo(id: string, datos: CambiosPlanAdministrativo): Promise<SimulacionEdicionPrestamo> {
    return apiRequest('POST', `/loans/${id}/plan-administrativo/simular`, datos)
  },

  async confirmarPlanAdministrativo(
    id: string, datos: CambiosPlanAdministrativo & {
      motivo: string; huella: string; tipoCambio: TipoCambioPlan; autorizaAjusteCartera?: boolean
    },
  ): Promise<SimulacionEdicionPrestamo> {
    return apiRequest('PATCH', `/loans/${id}/plan-administrativo`, datos)
  },

  /**
   * Registrar un pago o abono
   */
  async registrarPago(data: {
    prestamoId: string
    clienteId?: string
    monto: number
    metodoPago: 'EFECTIVO' | 'TRANSFERENCIA'
    comprobante?: File | null
    esAbono?: boolean
    cobradorId?: string
    fecha?: string
  }): Promise<unknown> {
    try {
      const formData = new FormData()
      formData.append('prestamoId', data.prestamoId)
      if (data.clienteId) formData.append('clienteId', data.clienteId)
      formData.append('montoTotal', data.monto.toString())
      formData.append('metodoPago', data.metodoPago)

      if (data.esAbono) formData.append('tipo', 'ABONO')
      else formData.append('tipo', 'PAGO')

      if (data.cobradorId) formData.append('cobradorId', data.cobradorId)
      if (data.fecha) formData.append('fechaPago', data.fecha)

      if (data.comprobante) {
        formData.append('comprobante', data.comprobante)
      }

      return await apiRequest('POST', '/payments', formData)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando pago en cola...')

        const payload = {
          prestamoId: data.prestamoId,
          clienteId: data.clienteId,
          montoTotal: data.monto,
          metodoPago: data.metodoPago,
          tipo: data.esAbono ? 'ABONO' : 'PAGO',
          cobradorId: data.cobradorId,
          fechaPago: data.fecha || toBogotaDateTimeOffsetIso(new Date()),
        }

        await syncService.enqueueOperation(
          'pago',
          '/payments',
          'POST',
          payload,
          `Pago $${data.monto.toLocaleString()} - ${data.prestamoId}`,
          data.comprobante || undefined,
        )

        return {
          id: `temp-pago-${Date.now()}`,
          estado: 'PENDIENTE',
          montoTotal: data.monto,
          esOffline: true,
          mensaje: 'Almacenado localmente para sincronizar',
        }
      }
      throw error
    }
  },

  /**
   * Reprogramar la próxima cuota de un préstamo
   */
  async reprogramarPrestamo(
    prestamoId: string,
    data: ReprogramarPrestamoPayload,
  ): Promise<unknown> {
    const payload = {
      nuevaFecha: data.fecha,
      motivo: data.motivo,
      solicitadoPorId: data.cobradorId,
      fechaOperativaRuta: data.fechaOperativaRuta,
      origenGestion: data.origenGestion,
      idempotencyKey: data.idempotencyKey,
    }
    try {
      return await apiRequest('POST', `/loans/${prestamoId}/reprogramacion`, payload)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando reprogramacion de prestamo en cola...')
        await syncService.enqueueOperation(
          'prestamo_reprogramar',
          `/loans/${prestamoId}/reprogramacion`,
          'POST',
          payload,
          `Reprogramar préstamo ID: ${prestamoId}`,
        )
        return { esOffline: true }
      }
      throw error
    }
  },

  /**
   * Actualizar un préstamo existente
   */
  async actualizarPrestamo(id: string, data: CambiosPrestamo): Promise<Prestamo | null> {
    try {
      return await apiRequest<Prestamo>('PATCH', `/loans/${id}`, data)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando actualizacion de prestamo en cola...')
        await syncService.enqueueOperation(
          'prestamo_actualizar',
          `/loans/${id}`,
          'PATCH',
          data,
          `Actualizar préstamo ID: ${id}`,
        )
        return null
      }
      throw error
    }
  },

  /**
   * Solicitar reprogramación de cuota al supervisor/admin para aprobación.
   */
  async solicitarReprogramacionCuota(data: SolicitarReprogramacionCuotaPayload): Promise<unknown> {
    const payload = {
      cuotaId: data.cuotaId,
      nuevaFecha: data.nuevaFecha,
      motivo: data.motivo,
      fechaOperativaRuta: data.fechaOperativaRuta,
      origenGestion: data.origenGestion,
      idempotencyKey: data.idempotencyKey,
    }
    try {
      return await apiRequest('POST', `/loans/${data.prestamoId}/reprogramacion`, payload)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando solicitud de reprogramacion de cuota en cola...')
        await syncService.enqueueOperation(
          'reprogramacion_cuota_solicitar',
          `/loans/${data.prestamoId}/reprogramacion`,
          'POST',
          payload,
          `Solicitar reprogramación de cuota (préstamo ${data.prestamoId})`,
        )
        return { esOffline: true }
      }
      throw error
    }
  },

  /**
   * Listar solicitudes de reprogramación (módulo de revisiones para admin/supervisor).
   */
  async listarReprogramacionesPendientes(estado?: string): Promise<unknown[]> {
    const endpoint = estado
      ? `/loans/reprogramaciones-pendientes?estado=${estado}`
      : '/loans/reprogramaciones-pendientes'
    return apiRequest('GET', endpoint)
  },

  /**
   * Aprobar una solicitud de reprogramación.
   */
  async aprobarReprogramacion(aprobacionId: string): Promise<unknown> {
    return conRespaldoOffline(
      () => apiRequest('PATCH', `/loans/reprogramaciones/${aprobacionId}/aprobar`, {}),
      {
        type: 'reprogramacion_aprobar',
        endpoint: `/loans/reprogramaciones/${aprobacionId}/aprobar`,
        method: 'PATCH',
        data: {},
        description: `Aprobar reprogramación ${aprobacionId}`,
      },
      { esOffline: true },
    )
  },

  /**
   * Rechazar una solicitud de reprogramación.
   */
  async rechazarReprogramacion(aprobacionId: string, comentarios?: string): Promise<unknown> {
    return conRespaldoOffline(
      () =>
        apiRequest('PATCH', `/loans/reprogramaciones/${aprobacionId}/rechazar`, { comentarios }),
      {
        type: 'reprogramacion_rechazar',
        endpoint: `/loans/reprogramaciones/${aprobacionId}/rechazar`,
        method: 'PATCH',
        data: { comentarios },
        description: `Rechazar reprogramación ${aprobacionId}`,
      },
      { esOffline: true },
    )
  },
}
