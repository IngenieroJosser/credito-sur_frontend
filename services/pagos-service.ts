import { logger } from '@/lib/logger'
import { apiRequest } from '@/lib/api/api';
import { syncService } from '@/lib/offline/syncService';
import { MetodoPago } from '@/types/enums';
import type { Cuota } from '@/types/domain';
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'
import { esErrorDeRed } from '@/lib/offline/conRespaldoOffline'

export type { MetodoPago };

export interface DetallePago {
  id: string;
  pagoId: string;
  cuotaId: string;
  monto: number;
  montoCapital: number;
  montoInteres: number;
  montoInteresMora: number;
  montoExcedente?: number;
  /**
   * La cuota a la que se aplico este detalle.
   *
   * SI la mandan los dos endpoints de pagos: el listado la pide con un `select`
   * acotado (payments.service.ts:1677-1689) y el detalle con `cuota: true`
   * (payments.service.ts:1745-1749). Faltaba aqui, y por eso el modal de detalle de pago
   * leia el numero de cuota a traves de un `any`; sin ella mostraba "Cuota 1" por el
   * respaldo del indice.
   */
  cuota?: Pick<Cuota, 'id' | 'numeroCuota' | 'monto' | 'montoPagado' | 'estado'>;
}

export interface ArchivoMultimediaPago {
  id: string;
  tipoContenido: string;        // 'COMPROBANTE_TRANSFERENCIA' | 'RECIBO_PAGO' | etc.
  tipoArchivo: string;          // mimetype
  nombreOriginal: string | null;
  url: string | null;
  ruta: string | null;
  formato: string | null;
  tamanoBytes: number;
  creadoEn: string;
}

export interface Pago {
  id: string;
  numeroPago: string;
  idempotencyKey?: string | null;
  clienteId: string;
  prestamoId: string;
  cobradorId: string;
  fechaPago: string;
  montoTotal: number;
  metodoPago: MetodoPago;
  numeroReferencia: string | null;
  notas: string | null;
  rutaId?: string | null;
  fechaOperativaRuta?: string | null;
  origenGestion?: string | null;
  /**
   * Si el registro fue un pago de cuota o un abono. Es columna del modelo desde la
   * migracion `tipo_registro_pago`: antes solo decidia comportamiento y no se guardaba, por
   * eso la columna `esAbono` del export salia siempre en false. Estaba declarada en el DTO
   * de creacion de este mismo archivo, pero no en el de LECTURA.
   */
  tipoRegistro?: 'PAGO' | 'ABONO' | null;
  reversion?: { revertidoEn: string; monto: number | string; motivo?: string } | null;
  detalles?: DetallePago[];
  archivos?: ArchivoMultimediaPago[];  // Comprobantes de transferencia, etc.
  cliente?: { id: string; nombres: string; apellidos: string; dni?: string };
  cobrador?: { id: string; nombres: string; apellidos: string };
  /**
   * Quien registro el pago de verdad (`Transaccion.creadoPor`). NO es
   * `cobrador`: ese es el cobrador de la ruta —el recaudo y la meta lo
   * cuentan a el— aunque quien digito el pago haya sido oficina. Null si
   * la transaccion contable no tiene actor (datos muy viejos).
   */
  registradoPor?: {
    id: string;
    nombres: string;
    apellidos: string;
    rol?: string;
  } | null;
  /** Quien ejecuto la reversion (`ReversionPago.creadoPor` resuelto). */
  revertidoPor?: { id: string; nombres: string; apellidos: string } | null;
  ruta?: { id: string; nombre: string; codigo?: string | null } | null;
  prestamo?: {
    id: string;
    numeroPrestamo: string;
    saldoPendiente: number;
    tipoPrestamo?: string | null;
    productoId?: string | null;
  };
  creadoEn: string;
  actualizadoEn: string;
}

export interface DescomposicionPago {
  montoTotal: number;
  capitalRecuperado: number;
  interesRecuperado: number;
  saldoAnterior: number;
  saldoNuevo: number;
  cuotasAfectadas: number;
  prestamoQuedaPagado: boolean;
}

/**
 * Lo que de verdad devuelve `POST /payments`.
 *
 * `descomposicion` estaba declarada como obligatoria y no lo es. Rastreado en
 * `PaymentsService`, hay dos respuestas distintas:
 *
 *  1. Pago aplicado: `{ pago, descomposicion }`, con `idempotentReplay` cuando
 *     es un reintento del mismo `idempotencyKey`.
 *  2. Transferencia enviada a revision: `{ pendingVerification, aprobacionId,
 *     message, idempotentReplay }` — SIN desglose, porque el pago todavia no se
 *     aplico a ninguna cuota.
 *
 * Y sin conexion este servicio devuelve el pago optimista con `esOffline`, que
 * tampoco trae desglose: el reparto entre capital, interes y mora lo decide el
 * backend al sincronizar.
 *
 * Por eso el desglose es opcional. `VistaCobrador` ya lo leia con `?.` porque en
 * la practica falta; la pantalla de registrar pago no, y mostraba ceros como si
 * fueran el desglose real.
 */
export interface ResultadoPago {
  pago?: Pago;
  descomposicion?: DescomposicionPago;
  /** Transferencia que quedo pendiente de revision: no se aplico nada aun. */
  pendingVerification?: boolean;
  aprobacionId?: string;
  message?: string;
  /** El pago ya existia: la respuesta es un reintento del mismo idempotencyKey. */
  idempotentReplay?: boolean;
  /** Quedo en la cola: el id es temporal y el desglose todavia no existe. */
  esOffline?: boolean;
}

/** Una transferencia pendiente no debe alterar recaudo, cuotas ni estados locales. */
export const pagoQuedoPendienteRevision = (
  resultado: ResultadoPago | null | undefined,
) => resultado?.pendingVerification === true

export const debeReflejarPagoEnRuta = (
  resultado: ResultadoPago | null | undefined,
  esCierrePendiente: boolean,
) => !esCierrePendiente && !pagoQuedoPendienteRevision(resultado)

export interface PagosResponse {
  pagos: Pago[];
  paginacion: {
    total: number;
    pagina: number;
    limite: number;
    totalPaginas: number;
  };
  /**
   * Totales del conjunto FILTRADO completo (no solo de la página), para
   * los KPIs del historial. `null` en la pestaña de revertidos.
   */
  totales?: {
    cantidad: number;
    montoTotal: number;
    montoEfectivo: number;
    montoTransferencia: number;
    promedio: number;
  } | null;
}

export interface CrearPagoDto {
  clienteId: string;
  prestamoId: string;
  /**
   * Opcional, igual que en el backend (`create-payment.dto.ts:26`).
   *
   * Estaba obligatorio, y el detalle de ruta lo manda desde
   * `initialRuta.cobradorId`, que puede ser `undefined`: de ahi salia un `as any`
   * sobre TODO el cuerpo del pago, que tapaba tambien el desajuste de `metodoPago`.
   *
   * No es que el backend lo ignore. `payments.service.ts:707` PARTE de lo que se le
   * manda; lo pisa con el actor si quien paga es cobrador o supervisor (712, 764);
   * si sigue vacio lo deriva de la asignacion activa de la ruta (783-784); y si ni
   * asi lo resuelve, LANZA (787). Omitirlo solo es seguro cuando existe esa
   * asignacion activa.
   */
  cobradorId?: string;
  fechaPago?: string;
  montoTotal: number;
  metodoPago?: MetodoPago;
  numeroReferencia?: string;
  notas?: string;
  comprobante?: File | null;
  idempotencyKey?: string;
  tipoRegistro?: 'PAGO' | 'ABONO';
  cuotaNumeroEsperada?: number;
  montoCuotaEsperado?: number;
  fechaOperativaRuta?: string;
  origenGestion?: string;
  cuotaId?: string;
  rutaId?: string;
  /**
   * La tarjeta física llevaba una cuota más de las que el plan registra:
   * el pago crea la cuota N+1 (por `valorCuotaAdicional` o el valor de la
   * última del plan) y el dinero se aplica desde ella, sin tocar el saldo
   * de las anteriores. Solo oficina, efectivo y artículos.
   */
  cuotaAdicional?: boolean;
  valorCuotaAdicional?: number;
}

export const pagosService = {
  generarIdempotencyKey(prefix = 'pay') {
    const random =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2, 12);
    return `${prefix}-${Date.now()}-${random}`;
  },

  /**
   * Obtener todos los pagos (con paginación y filtros)
   */
  async obtenerPagos(filtros?: {
    prestamoId?: string;
    clienteId?: string;
    rutaId?: string;
    /** El cobrador de los pagos. */
    cobradorId?: string;
    /**
     * Los pagos de UN día operativo, en hora de Bogotá (YYYY-MM-DD).
     *
     * Es la forma de acotar las pantallas que trabajan por jornada. Acotarlas
     * por `rutaId` NO sirve: esa columna de `Pago` se añadió sin relleno, así
     * que todo pago anterior la tiene en NULL, y `filterPagosDelDiaByRuta`
     * tiene un camino de respaldo por crédito justo para ellos.
     *
     * El servidor cuenta el día igual que `daily-visits`: el pago normal por
     * `fechaPago` y el de cierre pendiente por su `fechaOperativaRuta`.
     */
    fechaOperativa?: string;
    /**
     * Rango de días Bogotá (YYYY-MM-DD) para el historial: el pago normal
     * cuenta por `fechaPago` y el de cierre pendiente por su
     * `fechaOperativaRuta`. Se combina con los demás filtros en el servidor.
     */
    fechaInicio?: string;
    fechaFin?: string;
    metodoPago?: string;
    soloRevertidos?: boolean;
    /** Búsqueda multi-palabra en el servidor (recibo, referencia, crédito, cliente, cobrador). */
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PagosResponse> {
    const requestedLimit = Math.max(1, filtros?.limit || 20);
    const requestedPage = Math.max(1, filtros?.page || 1);
    const backendPageSize = Math.min(requestedLimit, 200);
    const requestedOffset = (requestedPage - 1) * requestedLimit;
    const firstBackendPage = Math.floor(requestedOffset / backendPageSize) + 1;
    const offsetInFirstPage = requestedOffset % backendPageSize;

    const fetchPage = (page: number) => {
      const params = new URLSearchParams();
      if (filtros?.prestamoId) params.set('prestamoId', filtros.prestamoId);
      if (filtros?.clienteId) params.set('clienteId', filtros.clienteId);
      if (filtros?.rutaId) params.set('rutaId', filtros.rutaId);
      if (filtros?.cobradorId) params.set('cobradorId', filtros.cobradorId);
      if (filtros?.fechaOperativa)
        params.set('fechaOperativa', filtros.fechaOperativa);
      if (filtros?.fechaInicio) params.set('fechaInicio', filtros.fechaInicio);
      if (filtros?.fechaFin) params.set('fechaFin', filtros.fechaFin);
      if (filtros?.metodoPago) params.set('metodoPago', filtros.metodoPago);
      if (filtros?.soloRevertidos) params.set('soloRevertidos', 'true');
      if (filtros?.search?.trim()) params.set('search', filtros.search.trim());
      params.set('page', String(page));
      params.set('limit', String(backendPageSize));
      return apiRequest<PagosResponse>('GET', `/payments?${params.toString()}`);
    };

    const first = await fetchPage(firstBackendPage);
    if (requestedLimit <= backendPageSize) return first;

    const total = first.paginacion.total;
    const lastRequestedIndex = Math.min(total, requestedOffset + requestedLimit);
    const lastBackendPage = Math.ceil(lastRequestedIndex / backendPageSize);
    const remainingPages = Array.from(
      { length: Math.max(0, lastBackendPage - firstBackendPage) },
      (_, index) => firstBackendPage + index + 1,
    );
    const responses: PagosResponse[] = [];

    // Evita disparar decenas de peticiones simultáneas sobre Render.
    for (let index = 0; index < remainingPages.length; index += 4) {
      responses.push(
        ...(await Promise.all(remainingPages.slice(index, index + 4).map(fetchPage))),
      );
    }

    const pagos = [
      ...first.pagos.slice(offsetInFirstPage),
      ...responses.flatMap((response) => response.pagos),
    ].slice(0, requestedLimit);

    return {
      pagos,
      paginacion: {
        total,
        pagina: requestedPage,
        limite: requestedLimit,
        totalPaginas: Math.ceil(total / requestedLimit),
      },
      // Los totales describen el conjunto filtrado completo: valen igual
      // sin importar en cuántas páginas del backend se haya repartido.
      totales: first.totales ?? null,
    };
  },

  /**
   * Obtener un pago por ID
   */
  async obtenerPagoPorId(id: string): Promise<Pago> {
    return apiRequest<Pago>('GET', `/payments/${id}`);
  },

  async reversarPago(id: string, motivo: string) {
    return apiRequest<{
      pagoId: string; montoReversado: number; saldoPrestamo: number;
      cuotasAfectadas: number; revertidoEn: string;
    }>('POST', `/payments/repair/revert/${encodeURIComponent(id)}`, { confirmPagoId: id, motivo });
  },

  async corregirFechaPago(id: string, fechaPago: string, motivo: string) {
    return apiRequest<{
      pagoId: string; fechaPago: string; cuotasActualizadas: number;
    }>('PATCH', `/payments/${encodeURIComponent(id)}/fecha`, { fechaPago, motivo });
  },

  /**
   * Registrar un nuevo pago (con soporte Offline)
   * Retorna el pago creado + descomposición capital/interés
   */
  async registrarPago(data: CrearPagoDto): Promise<ResultadoPago> {
    const payload: CrearPagoDto = {
      ...data,
      idempotencyKey: data.idempotencyKey || this.generarIdempotencyKey(),
    };

    try {
      // Si hay un comprobante, debemos usar FormData para el envío de archivos
      if (payload.comprobante || payload.metodoPago === MetodoPago.TRANSFERENCIA) {
        const formData = new FormData();
        formData.append('prestamoId', payload.prestamoId);
        formData.append('clienteId', payload.clienteId);
        // Solo si viene, como los demas opcionales de este bloque. `FormData.append`
        // no ignora `undefined`: lo convierte en la CADENA "undefined", y el backend
        // la aceptaria (`@IsString() @IsOptional()`) para luego arrancar de ese valor
        // como id de cobrador (`payments.service.ts:707`). Pasaba de verdad: un admin
        // registrando un pago por TRANSFERENCIA desde el detalle de una ruta sin
        // `cobradorId` entra por aqui.
        if (payload.cobradorId) formData.append('cobradorId', payload.cobradorId);
        formData.append('montoTotal', payload.montoTotal.toString());
        formData.append('metodoPago', payload.metodoPago || '');
        formData.append('idempotencyKey', payload.idempotencyKey!);
        if (payload.tipoRegistro) formData.append('tipoRegistro', payload.tipoRegistro);
        if (payload.cuotaNumeroEsperada != null) formData.append('cuotaNumeroEsperada', String(payload.cuotaNumeroEsperada));
        if (payload.montoCuotaEsperado != null) formData.append('montoCuotaEsperado', String(payload.montoCuotaEsperado));
        if (payload.cuotaId) formData.append('cuotaId', payload.cuotaId);
        if (payload.rutaId) formData.append('rutaId', payload.rutaId);
        if (payload.numeroReferencia) formData.append('numeroReferencia', payload.numeroReferencia);
        if (payload.notas) formData.append('notas', payload.notas);
        if (payload.fechaPago) formData.append('fechaPago', payload.fechaPago);
        if (payload.fechaOperativaRuta) formData.append('fechaOperativaRuta', payload.fechaOperativaRuta);
        if (payload.origenGestion) formData.append('origenGestion', payload.origenGestion);
        if (payload.cuotaAdicional) formData.append('cuotaAdicional', 'true');
        if (payload.valorCuotaAdicional != null) formData.append('valorCuotaAdicional', String(payload.valorCuotaAdicional));
        
        if (payload.comprobante) {
          formData.append('comprobante', payload.comprobante);
        }
        
        if (process.env.NODE_ENV !== 'production') {
          logger.log('[pagosService.registrarPago] FormData keys:', Array.from((formData).keys()));
          logger.log('[pagosService.registrarPago] Comprobante:', payload.comprobante ? {
            name: payload.comprobante.name,
            size: payload.comprobante.size,
            type: payload.comprobante.type
          } : 'No hay comprobante');
        }

        return await apiRequest<ResultadoPago>('POST', '/payments', formData);
      }

      // Si es efectivo sin archivos, envío JSON normal
      return await apiRequest<ResultadoPago>('POST', '/payments', payload);
    } catch (error) {
       if (esErrorDeRed(error)) {
         logger.log('[Offline Mode] Guardando pago en cola...');

         /**
          * El comprobante va por el parametro `file`, no dentro del cuerpo.
          *
          * Antes el `payload` entero —con el `File` dentro— se pasaba como
          * `payload` y nada como `file`. Al reenviarlo, `syncManager` manda
          * JSON y un `File` no sobrevive a `JSON.stringify`: llegaba como `{}`.
          * Asi que un pago por transferencia hecho sin señal entraba al
          * servidor SIN su soporte, que es justo el que lo justifica.
          *
          * La cola ya sabia hacerlo (`OfflineQueueItem.file` y la rama de
          * FormData de `syncManager`); este camino era el unico que no la
          * usaba. El resto del payload viaja igual, sin el archivo, para no
          * duplicarlo.
          */
         const tempId = `temp-pay-${Date.now()}`;

         const { comprobante, ...pagoSinArchivo } = payload as typeof payload & {
           comprobante?: File | null;
         };

         /**
          * La fecha efectiva se estampa AQUI, no al sincronizar.
          *
          * El payload encolado no llevaba `fechaPago`, asi que el servidor le
          * ponia la del momento en que subio: un cobro del lunes sincronizado
          * el miercoles quedaba con fecha del miercoles. Entraba en el recaudo
          * del dia equivocado y, desde que el abono extraordinario decide por
          * fecha efectiva cuales cuotas son exigibles, tambien cambiaba a que
          * cuotas entra el dinero.
          *
          * El recibo optimista de abajo ya mostraba la hora real al cobrador;
          * lo que faltaba era que el servidor viera la misma.
          */
         const cuerpoEncolado = {
           ...(comprobante ? pagoSinArchivo : payload),
           fechaPago: payload.fechaPago || toBogotaDateTimeOffsetIso(new Date()),
         };

         await syncService.enqueueOperation(
           'pago',
           '/payments',
           'POST',
           cuerpoEncolado,
           `Pago Offline $${payload.montoTotal}`,
           comprobante || undefined,
         );

         // Se devuelve el pago optimista, pero SIN desglose.
         //
         // Antes aqui iba un `descomposicion` con todo en cero y el comentario
         // "No se puede calcular offline". La pantalla de registrar pago lo
         // pintaba tal cual, asi que el cajero veia "Capital recuperado $0,
         // Saldo anterior $0, Saldo nuevo $0" sobre un credito con saldo real.
         // El reparto entre capital, interes y mora lo decide el backend al
         // sincronizar; no hay forma de saberlo aqui, asi que no se inventa.
         return {
            esOffline: true,
            pago: {
                id: tempId,
                numeroPago: 'OFFLINE',
                clienteId: payload.clienteId,
                prestamoId: payload.prestamoId,
                // El pago optimista de la cola: `Pago.cobradorId` es obligatorio y
                // aqui puede no venir. Queda vacio en vez de `undefined` dentro de un
                // campo que promete texto; el backend lo resuelve al sincronizar.
                cobradorId: payload.cobradorId || '',
                fechaPago: toBogotaDateTimeOffsetIso(new Date()),
                montoTotal: payload.montoTotal,
                metodoPago: payload.metodoPago || MetodoPago.EFECTIVO,
                numeroReferencia: payload.numeroReferencia || null,
                notas: payload.notas || 'Pago registrado offline',
                idempotencyKey: payload.idempotencyKey,
                creadoEn: toBogotaDateTimeOffsetIso(new Date()),
                actualizadoEn: toBogotaDateTimeOffsetIso(new Date()),
            },
         };
      }
      throw error;
    }
  },
};


