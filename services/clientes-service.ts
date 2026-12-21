import { logger } from '@/lib/logger'
import type { CuotaOperativa } from '@/lib/types/cobranza'
import type { ArchivoMultimediaPago } from '@/services/pagos-service'
import { apiRequest } from '@/lib/api/api'
import { syncService } from '@/lib/offline/syncService'
import { conRespaldoOffline, esErrorDeRed } from '@/lib/offline/conRespaldoOffline'
import { NivelRiesgo, EstadoAprobacion } from '@/types/enums'
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'

const generarIdempotencyKey = (prefix: string) => {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12)
  return `${prefix}-${Date.now()}-${random}`
}

export type { NivelRiesgo, EstadoAprobacion }

/**
 * El prestamo y el pago que `GET /clients/:id` trae anidados.
 *
 * Los campos son los que las tres pantallas de detalle de cliente leen; los saco un `grep`
 * de sus accesos. Estaban declarados `Record<string, unknown>[]`, que no miente pero obliga
 * a que cada pantalla los lea con un `any`, y por ese `any` pasaban las cascadas sin
 * comprobar. Las dos notas de arriba (sobre `cuotas` y `detalles`) siguen valiendo: van
 * opcionales justamente porque esa consulta no las trae.
 */
export type SituacionFinancieraCliente = {
  saldoPendiente: number
  saldoVencido: number
  saldoNoVencido: number
  interesesMora: number
  cuotasVencidasPendientes: number
  cuotasPagadasConRetraso: number
  diasAtraso: number
  vencimientoPendienteMasAntiguo: string | null
  nivelRiesgoPorDias: NivelRiesgo
}

export type PrestamoDeCliente = {
  id: string
  tipoPrestamo: string
  producto?: { nombre?: string | null } | null
  estado: string
  monto: number | string
  montoTotal?: number | string | null
  saldoPendiente: number | string
  totalPagado: number | string
  interesTotal: number | string
  interesCondonado?: number | string | null
  situacionFinanciera?: SituacionFinancieraCliente
  interesMoraPagado: number | string
  tasaInteres: number | string
  cantidadCuotas: number
  plazoMeses: number
  frecuenciaPago: string
  fechaInicio: string
  fechaFin: string
  /** Notas/observaciones del credito; el portal las agrupa en Comentarios. */
  notas?: string | null
  cuotas: CuotaOperativa[]
}

export type PagoDeCliente = {
  id: string
  /** El credito al que aplico el pago; agrupa las notas en Comentarios. */
  prestamoId?: string | null
  numeroPago: string | number
  fechaPago: string
  montoTotal: number | string
  metodoPago: string
  /**
   * Los detalles del pago, con la cuota anidada.
   *
   * La nota de arriba dice que `pagos: true` NO los trae, y es cierto: van opcionales por
   * eso. Se declara la forma igual porque las pantallas los leen (`detalles[0].cuota`), y
   * asi se ve que ese acceso es el que siempre acaba en el '1' por defecto.
   */
  detalles: Array<{ cuota?: { id?: string | null; numeroCuota?: number | null } | null }>
  archivos?: ArchivoMultimediaPago[] | null
  /** Nota que quedo al registrar el pago, si la hubo. */
  notas?: string | null
  numeroReferencia?: string | null
}

/** Una nota dejada en una visita de ruta; llega con `GET /clients/:id`. */
export type VisitaConNotaDeCliente = {
  id: string
  prestamoId: string | null
  estadoVisita: string
  notas: string | null
  fechaVisita: string
  creadoEn: string
  cobrador?: { nombres?: string | null; apellidos?: string | null } | null
}

export interface Cliente {
  id: string
  codigo: string
  dni: string
  nombres: string
  apellidos: string
  correo: string | null
  telefono: string
  direccion: string | null
  referencia: string | null
  referencia1Nombre: string | null
  referencia1Telefono: string | null
  referencia2Nombre: string | null
  referencia2Telefono: string | null
  nivelRiesgo: NivelRiesgo
  situacionFinanciera?: SituacionFinancieraCliente
  puntaje: number
  enListaNegra: boolean
  estadoAprobacion: EstadoAprobacion
  razonListaNegra?: string | null
  fechaListaNegra?: string | null
  creadoEn: string
  actualizadoEn: string
  eliminadoEn?: string | null
  // Campos calculados que vienen del backend
  prestamosActivos?: number
  montoTotal?: number
  montoMora?: number
  /**
   * Dias de mora, o `null` cuando el backend no pudo calcularlos.
   *
   * El `null` NO es cero: un cero significa "al dia" y se pinta en verde. Hay
   * que distinguirlos antes de mostrarlo, porque un hueco disfrazado de cero es
   * un cliente con meses de atraso pintado de verde. Pasó: el listado no mandaba
   * este campo y el frontend lo resolvia con un `?? 0`.
   */
  diasMora?: number | null
  ultimoPago?: string
  rutaId?: string
  categoriaId?: string
  /**
   * Version para el control de concurrencia optimista.
   *
   * La cadena completa existe y funciona: la columna es `Cliente.version Int
   * @default(1)` en Prisma, `CreateClientDto` y `UpdateClientDto` la declaran, y
   * `ClientsService` compara la version que manda la pantalla contra la de la base
   * para rechazar una edicion sobre datos desactualizados en vez de sobrescribir.
   *
   * Lo unico que faltaba era declararla aqui: la pantalla la leia y la escribia con
   * `as any`, asi que la funcion estaba escondida detras de un cast.
   */
  version?: number

  /**
   * Los dos los calcula el backend en la fila del LISTADO de clientes
   * (`clients.service.ts:648-649`), no son columnas. `tendencia` compara el puntaje
   * contra su historia y `ultimaVisita` sale del ultimo pago ('Nunca' si no hay).
   */
  tendencia?: 'SUBE' | 'BAJA' | 'ESTABLE'
  ultimaVisita?: string
  /** El puntaje redondeado que calcula el listado (`clients.service.ts:647`). */
  score?: number

  /**
   * Las relaciones que trae SOLO el detalle, `GET /clients/:id`
   * (`clients.service.ts:153`, el `include` de `findOne`). El listado no las manda,
   * de ahi que todas vayan opcionales.
   */
  archivos?: {
    id?: string
    /** Columnas de `model Multimedia`. `url` es nulable; `ruta` siempre viene. */
    url?: string | null
    ruta?: string
    /** No es columna; queda porque varias pantallas lo leen en una cadena `a || b`. */
    path?: string
    tipoArchivo?: string
    tipoContenido?: string
    nombreOriginal?: string
    /** Tambien columna de `Multimedia`: el modal la reenvia al guardar sin cambios. */
    nombreAlmacenamiento?: string
    tamanoBytes?: number
  }[]
  /**
   * La asignacion activa, con la ruta. Solo viene la primera (`take: 1`).
   *
   * El detalle NO la incluia y el portal del cliente la lee de aqui, asi que
   * mostraba "Sin Ruta" en todos. Arreglado en el backend; ver el commit
   * "clientes: el detalle tambien trae la ruta asignada".
   */
  asignacionesRuta?: {
    ruta?: { id?: string; nombre?: string; codigo?: string } | null
  }[]
  /**
   * Los prestamos del cliente, como filas del modelo.
   *
   * OJO: `prestamos: true` NO trae la relacion `cuotas`, asi que `p.cuotas` siempre
   * llega vacio y todo lo que se calcule de ahi (las cuotas pagadas del portal) sale
   * en cero. `cantidadCuotas` si es columna y si llega.
   */
  prestamos?: PrestamoDeCliente[]
  /**
   * Los pagos del cliente.
   *
   * OJO: `pagos: true` NO trae la relacion `detalles`, asi que no se puede saber a
   * que cuota fue cada pago; el portal acaba mostrando "cuota 1" en todos.
   */
  pagos?: PagoDeCliente[]
  /** Visitas de ruta con nota; solo el detalle las trae. */
  registrosVisitas?: VisitaConNotaDeCliente[]
}

export interface CrearClienteDto {
  /**
   * Clave de idempotencia para el modo offline.
   *
   * La cola trata esta operación como idempotente (ver `idempotentTypes` en
   * `syncService`), así que esta clave es lo que evita que una creación encolada se
   * aplique dos veces si el sync reintenta. El servicio ya la ponía —y la leía con
   * un `as any`, porque la interfaz no la declaraba—; ahora está declarada.
   */
  idempotencyKey?: string
  dni: string
  nombres: string
  apellidos: string
  telefono: string
  direccion?: string
  correo?: string
  referencia?: string
  referencia1Nombre?: string
  referencia1Telefono?: string
  referencia2Nombre?: string
  referencia2Telefono?: string
  nivelRiesgo?: NivelRiesgo
  puntaje?: number
  enListaNegra?: boolean
  creadoPorId?: string
  /**
   * OJO: el backend lo DESCARTA al crear y al actualizar.
   *
   * No es un olvido: en este sistema la ruta la lleva el crédito
   * (`Prestamo.rutaId`) y `AsignacionRuta` se deriva de los créditos del
   * cliente —lo hace `sincronizar-asignaciones.ts`—. Un cliente sin crédito
   * no tiene ruta, a propósito.
   *
   * Mandarlo aquí no asigna nada. Para que el cliente entre a una ruta hay
   * que crearle el crédito en esa ruta.
   */
  rutaId?: string
  observaciones?: string
  /**
   * OJO: el backend NO lo acepta todavia.
   *
   * La columna existe (`Cliente.categoriaId`, con su relacion `categoria`), pero
   * `CreateClientDto` y `UpdateClientDto` no la declaran, y el ValidationPipe global
   * va con `whitelist: true` SIN `forbidNonWhitelisted`: un campo que el DTO no
   * declara se descarta EN SILENCIO, sin error ni aviso.
   *
   * Hoy no rompe nada porque ninguna pantalla lo manda (se comprobo: los
   * `categoriaId` del frontend son de articulos y de contabilidad). Si se agrega un
   * selector de categoria al formulario de cliente, hay que declararlo primero en
   * el DTO del backend y usarlo en `ClientsService`, o el valor se pierde sin que
   * nadie se entere.
   */
  categoriaId?: string
  /** Version para el control de concurrencia optimista. Ver la nota en `Cliente`. */
  version?: number
  /**
   * Espejo de `CreateMultimediaDto` del backend (create-client.dto.ts:37-82).
   *
   * Lo que estaba declarado aqui no coincidia: pedia `nombreAlmacenamiento`, `ruta` y
   * `tamanoBytes` obligatorios cuando los tres son `@IsOptional()`, y no declaraba
   * `url`, que el modal SI manda (y el DTO del backend SI acepta).
   */
  archivos?: {
    tipoContenido: string
    tipoArchivo: string
    nombreOriginal: string
    nombreAlmacenamiento?: string
    ruta?: string
    url?: string | null
    tamanoBytes?: number
  }[]
}

export interface ActualizarClienteDto {
  nombres?: string
  apellidos?: string
  telefono?: string
  correo?: string
  direccion?: string
  referencia?: string
  referencia1Nombre?: string
  referencia1Telefono?: string
  referencia2Nombre?: string
  referencia2Telefono?: string
  nivelRiesgo?: NivelRiesgo
  puntaje?: number
  dni?: string // Permitir dni si es editable
  enListaNegra?: boolean
  /** Igual que en `CrearClienteDto`: el backend lo descarta. Ver la nota de allá. */
  rutaId?: string
  /** Igual que en `CrearClienteDto`: el backend lo descarta en silencio. Ver la nota de alla. */
  categoriaId?: string
  /** Version para el control de concurrencia optimista. Ver la nota en `Cliente`. */
  version?: number
  observaciones?: string
}

export interface AgregarListaNegraDto {
  razon: string
  agregadoPorId: string
}

export interface FiltrosClientes {
  nivelRiesgo?: string
  ruta?: string
  search?: string
  /**
   * Cuando es `true`, el backend retorna todos los clientes no bloqueados
   * sin restringir por ruta del cobrador. Úsese solo en selectores de
   * creación de crédito.
   */
  forCredit?: boolean
  /** Página (1-based). Default: 1. */
  page?: number
  /** Registros por página. Default: 100. Máximo: 200. */
  limit?: number
  /**
   * Banda de mora operativa: `minimo` | `leve` | `precaucion` | `moderado` |
   * `critico`, o la agrupación gruesa `sinMora` | `riesgoMedio` |
   * `altoRiesgo`.
   *
   * Viaja al backend a propósito. Antes este criterio se aplicaba en el
   * navegador sobre la página ya cargada —100 clientes—, así que un cliente
   * crítico en la posición 101 no aparecía nunca al filtrar por «Crítico»,
   * mientras la tarjeta de indicadores sí lo contaba porque esa se calcula
   * sobre el scope completo.
   */
  bandaMora?: string
  /**
   * Frecuencia de pago de sus créditos: `DIARIO` | `SEMANAL` | `QUINCENAL` |
   * `MENSUAL`. Se resuelve en el backend con un `prestamos.some`, así que un
   * cliente con varios créditos aparece una sola vez cuando al menos uno
   * coincide, y los conteos y la paginación quedan coherentes.
   */
  frecuencia?: string
  /**
   * Estado de aprobación del cliente: `PENDIENTE` | `APROBADO` | `RECHAZADO`.
   * Viaja al backend para que el filtro «Pendientes» se resuelva en SQL antes
   * de paginar y no sobre la página ya cargada.
   */
  estadoAprobacion?: string
}

/**
 * Respuesta completa de `GET /clients`, incluyendo las estadísticas calculadas
 * en el backend sobre el universo completo de clientes del scope del usuario
 * (no solo la página devuelta).
 */
export interface RespuestaClientes {
  clientes: Cliente[]
  estadisticas: {
    /** Total de clientes no eliminados en el scope del usuario. */
    total: number
    /** Clientes con nivelRiesgo VERDE y puntaje >= 80. */
    buenComportamiento: number
    /** Clientes con nivelRiesgo ROJO o LISTA_NEGRA. */
    enRiesgo: number
    scorePromedio: number
    /**
     * Clientes sin cuota vencida (días de mora ≤ 0), sobre el scope completo.
     * Calculado en SQL en el backend; no depende del tamaño de página.
     */
    sinMora?: number
    /**
     * Clientes con 1-4 días de mora, sobre el scope completo.
     */
    riesgoMedio?: number
    /**
     * Clientes con ≥ 5 días de mora, sobre el scope completo.
     */
    altoRiesgo?: number
  }
  paginacion: {
    total: number
    pagina: number
    limite: number
    totalPaginas: number
  }
}

export const clientesService = {
  /**
   * Obtener todos los clientes (solo el array).
   *
   * Los consumidores que necesitan las estadísticas del backend (total real,
   * buenComportamiento, enRiesgo) deben usar `obtenerConEstadisticas()`.
   */
  async obtenerTodos(filtros?: FiltrosClientes): Promise<Cliente[]> {
    const r = await this.obtenerConEstadisticas(filtros)
    return r.clientes
  },

  /**
   * Obtener todos los clientes junto con las estadísticas calculadas en el
   * backend sobre el universo completo del scope del usuario.
   *
   * `estadisticas.total` es el recuento real de clientes, independiente del
   * tamaño de página. Usar este método en listados que muestran totales.
   */
  async obtenerConEstadisticas(filtros?: FiltrosClientes): Promise<RespuestaClientes> {
    const params = new URLSearchParams()

    if (filtros?.nivelRiesgo) params.append('nivelRiesgo', filtros.nivelRiesgo)
    if (filtros?.ruta) params.append('ruta', filtros.ruta)
    if (filtros?.search) params.append('search', filtros.search)
    if (filtros?.forCredit) params.append('forCredit', 'true')
    if (filtros?.bandaMora) params.append('bandaMora', filtros.bandaMora)
    if (filtros?.frecuencia) params.append('frecuencia', filtros.frecuencia)
    if (filtros?.estadoAprobacion) params.append('estadoAprobacion', filtros.estadoAprobacion)
    params.append('limit', String(filtros?.limit ?? 100))
    if (filtros?.page && filtros.page > 1) params.append('page', String(filtros.page))

    const query = params.toString()
    const endpoint = query ? `/clients?${query}` : '/clients'

    const response = await apiRequest<
      Cliente[] | { clientes: Cliente[]; estadisticas?: RespuestaClientes['estadisticas']; paginacion?: RespuestaClientes['paginacion'] }
    >('GET', endpoint, undefined, { cacheTTL: 0 })

    if (Array.isArray(response)) {
      // Respuesta legada (array directo): sin estadísticas del backend.
      return {
        clientes: response,
        estadisticas: { total: response.length, buenComportamiento: 0, enRiesgo: 0, scorePromedio: 0 },
        paginacion: { total: response.length, pagina: 1, limite: response.length, totalPaginas: 1 },
      }
    }

    return {
      clientes: response.clientes ?? [],
      estadisticas: response.estadisticas ?? {
        total: response.clientes?.length ?? 0,
        buenComportamiento: 0,
        enRiesgo: 0,
        scorePromedio: 0,
      },
      paginacion: response.paginacion ?? {
        total: response.clientes?.length ?? 0,
        pagina: 1,
        limite: filtros?.limit ?? 100,
        totalPaginas: 1,
      },
    }
  },

  /**
   * Buscar clientes por texto, remotamente.
   *
   * Usar en selectores y autocompleters: envía `search=` al backend para que
   * la búsqueda opere sobre el conjunto completo autorizado, no solo la página
   * local. El backend aplica el filtro en SQL (nombre, apellido, DNI, teléfono,
   * código) y devuelve hasta `limit` resultados (default 50).
   *
   * No usar para el listado principal — ese usa `obtenerConEstadisticas`.
   */
  async buscarClientes(texto: string, opciones?: { forCredit?: boolean; limit?: number }): Promise<Cliente[]> {
    return this.obtenerTodos({
      search: texto || undefined,
      forCredit: opciones?.forCredit,
      limit: opciones?.limit ?? 50,
    })
  },

  /**
   * Obtener TODOS los clientes de una ruta, recorriendo las páginas.
   *
   * Caso legítimo de descarga completa: la vista de cobranza del cobrador
   * construye sus visitas del día a partir del conjunto completo de su
   * ruta. Con `obtenerTodos({ruta})` solo llegaba la primera página (100)
   * y una ruta de 120 clientes mostraba 100 visitas.
   */
  async obtenerTodosDeRuta(rutaId: string): Promise<Cliente[]> {
    const LIMITE = 100
    const todos: Cliente[] = []
    let page = 1
    while (true) {
      const r = await this.obtenerConEstadisticas({ ruta: rutaId, limit: LIMITE, page })
      todos.push(...r.clientes)
      if (r.clientes.length < LIMITE) break
      page++
      // Salvaguarda: 20 páginas = 2.000 clientes de una ruta
      if (page > 20) break
    }
    return todos
  },

  /**
   * Obtener un cliente por ID
   */
  async obtenerPorId(id: string): Promise<Cliente> {
    return apiRequest<Cliente>('GET', `/clients/${id}`, undefined, { cacheTTL: 0 })
  },

  /**
   * Crear un nuevo cliente (con soporte Offline)
   */
  async crear(data: CrearClienteDto): Promise<Cliente> {
    const payload = {
      ...data,
      idempotencyKey: data.idempotencyKey || generarIdempotencyKey('cliente'),
    }

    try {
      const result = await apiRequest<Cliente>('POST', '/clients', payload)

      // Feedback visual inmediato en la cola de sync
      const { logSyncActivity } = await import('@/lib/offline/offlineQueue')
      logSyncActivity(`Crear cliente: ${payload.nombres} ${payload.apellidos}`)

      return result
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando creacion de cliente en cola...')
        // Usar un ID temporal
        const tempId = `temp-${Date.now()}`

        await syncService.enqueueOperation(
          'cliente_create',
          '/clients',
          'POST',
          payload,
          `Crear cliente: ${payload.nombres} ${payload.apellidos}`,
          undefined,
          tempId,
        )

        // Retornar objeto temporal para UI optimista
        return {
          id: tempId,
          codigo: 'OFFLINE',
          dni: payload.dni,
          nombres: payload.nombres,
          apellidos: payload.apellidos,
          telefono: payload.telefono,
          direccion: payload.direccion || null,
          referencia: payload.referencia || null,
          referencia1Nombre: payload.referencia1Nombre || null,
          referencia1Telefono: payload.referencia1Telefono || null,
          referencia2Nombre: payload.referencia2Nombre || null,
          referencia2Telefono: payload.referencia2Telefono || null,
          correo: payload.correo || null,
          nivelRiesgo: payload.nivelRiesgo || NivelRiesgo.VERDE,
          puntaje: payload.puntaje || 0,
          enListaNegra: false,
          estadoAprobacion: EstadoAprobacion.PENDIENTE,
          creadoEn: toBogotaDateTimeOffsetIso(new Date()),
          actualizadoEn: toBogotaDateTimeOffsetIso(new Date()),
        }
      }
      throw error
    }
  },

  /**
   * Actualizar un cliente existente (con soporte Offline)
   */
  async actualizar(id: string, data: ActualizarClienteDto): Promise<Cliente | null> {
    try {
      return await apiRequest<Cliente>('PUT', `/clients/${id}`, data)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando actualizacion de cliente en cola...')
        await syncService.enqueueOperation(
          'cliente_update',
          `/clients/${id}`,
          'PUT',
          data,
          `Actualizar cliente: ${id}`,
        )
        // Sin conexion solo conocemos el id y los campos enviados; eso no es un
        // Cliente. Devolver `null` deja que la pantalla siga mostrando lo que ya
        // tenia en lugar de recibir una entidad con huecos.
        return null
      }
      throw error
    }
  },

  /**
   * Eliminar un cliente (con soporte Offline)
   */
  async eliminar(id: string): Promise<void> {
    try {
      return await apiRequest<void>('DELETE', `/clients/${id}`)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando eliminacion de cliente en cola...')
        await syncService.enqueueOperation(
          'cliente_delete',
          `/clients/${id}`,
          'DELETE',
          {},
          `Eliminar cliente: ${id}`,
        )
        return
      }
      throw error
    }
  },

  /**
   * Restaurar un cliente eliminado
   */
  async restaurar(id: string): Promise<Cliente> {
    return conRespaldoOffline(
      () => apiRequest<Cliente>('PATCH', `/clients/${id}/restore`, {}),
      {
        type: 'cliente_restaurar',
        endpoint: `/clients/${id}/restore`,
        method: 'PATCH',
        data: {},
        description: `Restaurar cliente ${id}`,
      },
      { id } as Cliente,
    )
  },

  /**
   * Aprobar un cliente
   */
  async aprobar(
    id: string,
    aprobadoPorId: string,
    datosAprobados?: unknown,
  ): Promise<Cliente | null> {
    try {
      return await apiRequest<Cliente>('POST', `/clients/approve/${id}`, {
        aprobadoPorId,
        datosAprobados,
      })
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando aprobacion de cliente en cola...')
        await syncService.enqueueOperation(
          'cliente_aprobar',
          `/clients/approve/${id}`,
          'POST',
          { aprobadoPorId, datosAprobados },
          `Aprobar cliente: ${id}`,
        )
        // Sin conexion no conocemos la entidad que el backend devolvera, asi que no
        // se fabrica una: el tipo es `| null` y quien llama ya descarta el resultado.
        return null
      }
      throw error
    }
  },

  /**
   * Agregar cliente a lista negra
   */
  async agregarListaNegra(id: string, data: AgregarListaNegraDto): Promise<Cliente | null> {
    try {
      return await apiRequest<Cliente>('POST', `/clients/${id}/blacklist`, data)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando agregar a lista negra en cola...')
        await syncService.enqueueOperation(
          'cliente_blacklist_add',
          `/clients/${id}/blacklist`,
          'POST',
          data,
          `Agregar a lista negra cliente: ${id}`,
        )
        // Sin conexion no conocemos la entidad que el backend devolvera, asi que no
        // se fabrica una: el tipo es `| null` y quien llama ya descarta el resultado.
        return null
      }
      throw error
    }
  },

  /**
   * Remover cliente de lista negra
   */
  async removerListaNegra(id: string): Promise<Cliente | null> {
    try {
      return await apiRequest<Cliente>('DELETE', `/clients/${id}/blacklist`)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando remover de lista negra en cola...')
        await syncService.enqueueOperation(
          'cliente_blacklist_remove',
          `/clients/${id}/blacklist`,
          'DELETE',
          null,
          `Remover de lista negra cliente: ${id}`,
        )
        // Sin conexion no conocemos la entidad que el backend devolvera, asi que no
        // se fabrica una: el tipo es `| null` y quien llama ya descarta el resultado.
        return null
      }
      throw error
    }
  },

  /**
   * Obtener estado de cuenta financiero del cliente
   */
  async obtenerEstadoCuenta(clienteId: string): Promise<unknown> {
    return apiRequest<unknown>('GET', `/clients/${clienteId}/estado-cuenta`, undefined, {
      cacheTTL: 0,
    })
  },

  // Alias para compatibilidad
  obtenerClientes: function (filtros?: FiltrosClientes): Promise<Cliente[]> {
    return this.obtenerTodos(filtros)
  },

  eliminarCliente: function (id: string): Promise<void> {
    return this.eliminar(id)
  },

  // Nota: este alias no tiene consumidores hoy. Hereda el `| null` de `actualizar`.
  actualizarCliente: function (id: string, data: ActualizarClienteDto): Promise<Cliente | null> {
    return this.actualizar(id, data)
  },
}

// MOCK_CLIENTES eliminado - usar clientesService.obtenerTodos() para obtener datos reales
