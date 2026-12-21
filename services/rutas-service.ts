import { logger } from '@/lib/logger'

import { apiRequest } from '@/lib/api/api'

import { syncService } from '@/lib/offline/syncService'
import { esErrorDeRed } from '@/lib/offline/conRespaldoOffline'
import { offlineStore, type OfflineRuta } from '@/lib/offline/offlineDb'
import type { Cliente, PrestamoParcial } from '@/types/domain'
import type { CuotaOperativa } from '@/lib/types/cobranza'

import type { ObligacionDeJornada } from '@/types/obligacion-jornada'

export interface AsignacionCliente {
  id: string

  clienteId: string

  cobradorId: string

  ordenVisita?: number | null

  estado?: string | null

  horaSugerida?: string | null

  /**
   * El detalle de la ruta trae el cliente ENTERO, con sus creditos activos y
   * las cuotas de cada uno: en routes.service la asignacion lleva
   * `include: { cliente: { include: { prestamos: { include: { cuotas } } } } }`,
   * que es un include, no un select. Declararlo con cuatro campos obligaba a
   * tratar toda la pantalla de la ruta como `any` para poder leer el resto.
   */
  cliente?: Partial<Cliente> & {
    prestamos?: Array<PrestamoParcial & { cuotas?: CuotaOperativa[] }>
  }

  /**
   * NO existe en el modelo AsignacionRuta. Se lee como
   * `asig.prioridad?.toLowerCase() || (en mora ? alta : media)`, asi que
   * siempre resuelve por el respaldo, que es el que decide de verdad.
   */
  prioridad?: string | null
}

export interface RutasMeta {
  total: number

  page: number

  limit: number

  totalPages: number
}

export interface VisitaDelDia {
  clienteId: string

  clienteNombre: string

  direccion?: string

  telefono?: string

  montoCuota?: number

  saldoTotal?: number

  ordenVisita?: number

  estado?: string
}

export interface DailyVisitsResponse {
  fecha: string

  rutaId: string

  totalVisitas: number

  resumen: {
    recaudo: number

    recaudoOperativo?: number

    recaudoContable?: number

    recaudoRegularizado?: number

    recaudoEfectivo?: number

    recaudoTransferencia?: number

    recaudoContableEfectivo?: number

    recaudoContableTransferencia?: number

    recaudoRegularizadoEfectivo?: number

    recaudoRegularizadoTransferencia?: number

    jornadaId?: string | null

    jornadaEstado?: string | null

    jornadaCerradaEn?: string | null

    jornadaRegularizadaEn?: string | null

    meta: number

    gastos: number

    netoEfectivoRuta?: number

    efectividad: number

    visitados: number

    total: number
  }

  /**
   * Las visitas del dia.
   *
   * `ObligacionDeJornada[]`, igual que `obligaciones` de abajo: son la MISMA fila con dos
   * nombres —`obligaciones` es la forma nueva y `visitas` la anterior— y los mapeadores
   * las leen en cascada. Con `any[]` esa igualdad no se veia.
   */
  visitas: ObligacionDeJornada[]

  obligaciones?: ObligacionDeJornada[]
}

export interface ReordenarClientesResult {
  exito: boolean

  mensaje?: string
}

export interface HistorialVisitaCliente {
  id: string

  rutaId: string

  clienteId: string

  prestamoId?: string | null

  cobradorId: string

  fechaVisita: string

  estadoVisita: string

  notas?: string | null

  creadoEn: string

  ruta?: {
    id: string

    nombre: string

    codigo: string
  } | null

  cobrador?: {
    id: string

    nombre: string
  } | null
}

/**
 * La entidad ruta cruda, sin las cifras del dia.
 *
 * La forma canonica es `Ruta` / `RutaDeLista` en `types/domain.ts`, sacada de lo
 * que los endpoints devuelven de verdad. Este tipo se conserva porque lo usan
 * muchas firmas de este servicio, pero describe el mismo concepto.
 *
 * Ojo con lo que NO esta aqui: `cobrador`. Los dos endpoints de rutas lo mandan,
 * como NOMBRE ya armado (no como objeto). Ver la nota en `types/domain.ts`.
 */
export interface Ruta {
  id: string

  codigo: string

  nombre: string

  descripcion: string | null

  zona: string

  activa: boolean

  cobradorId: string

  supervisorId: string | null

  coordinadorId: string | null

  creadoEn: string

  actualizadoEn: string

  eliminadoEn: string | null

  asignaciones?: AsignacionCliente[]
}

/**
 * Las cifras del dia de una ruta.
 *
 * Es el objeto que `RoutesService` arma en los dos endpoints. Ojo con donde
 * aparece, porque NO es igual en los dos (ver `RutaDeListado` y `RutaDeDetalle`).
 */
export interface EstadisticasDeRuta {
  clientesAsignados?: number
  clientesNuevos?: number
  cobranzaDelDia?: number
  metaDelDia?: number
  totalDeuda?: number
  prestamosActivos?: number
  /** Porcentaje de avance: `cobranzaDelDia / metaDelDia * 100`, ya redondeado. */
  avanceDiario?: number
  /** Solo lo manda el detalle. */
  efectivoEntregado?: number
}

/**
 * Lo que devuelve `GET /routes` (el listado).
 *
 * Aqui las estadisticas van PLANAS: `findAll` hace `{ ...ruta, ...estadisticas }` y
 * ademas fija `cobranzaDelDia` y `metaDelDia` en la raiz
 * (`routes.service.ts:1661-1677`), y su prueba lo afirma asi
 * (`routes.service.spec.ts:327-328`: `ruta.metaDelDia`). O sea que en el listado
 * NO existe una clave `estadisticas`: leerla siempre da `undefined`.
 */
export interface RutaDeListado extends Ruta {
  cobranzaDelDia?: number
  metaDelDia?: number
  avanceDiario?: number
  clientesAsignados?: number
  clientesNuevos?: number
  recaudoRegularizadoHoy?: number
  recaudoContableHoy?: number
  nivelRiesgo?: string
  porcentajeMora?: number
  /** Nombre ya armado, no un objeto. Ver la nota de `cobrador` arriba. */
  cobrador?: string
  estado?: string
  /** Si la ruta abrio jornada hoy; `estado` solo dice si esta habilitada. */
  activadaHoy?: boolean
  diaNoLaboral?: boolean
  frecuenciaVisita?: string
}

/**
 * Lo que devuelve `GET /routes/:id` (el detalle).
 *
 * Al contrario del listado, aqui las estadisticas van ANIDADAS bajo
 * `estadisticas` (`routes.service.ts:2413-2422`) y NO hay `metaDelDia` en la
 * raiz: leerlo ahi siempre da `undefined`.
 *
 * `estadisticas`, `nivelRiesgo` y `porcentajeMora` son OPCIONALES porque
 * `obtenerRutaPorId` tiene respaldo offline (ver su comentario): sin conexión
 * devuelve la identidad de la ruta desde la copia local, y esas tres cifras NO
 * estan en la copia. Van `undefined`, nunca cero: un cero seria una cifra falsa
 * ("dato desconocido ≠ cero real").
 *
 * `supervisor` si es opcional de verdad: `findOne` solo lo pone si la ruta tiene
 * `supervisorId` (`routes.service.ts:2434-2436`).
 */
export interface RutaDeDetalle extends Ruta {
  estadisticas?: EstadisticasDeRuta
  nivelRiesgo?: string
  porcentajeMora?: number
  /** Nombre ya armado, no un objeto. */
  cobrador: string
  supervisor?: string
}

export interface CrearRutaDto {
  codigo: string

  nombre: string

  descripcion?: string

  zona: string

  cobradorId: string

  supervisorId?: string

  coordinadorId?: string
}

export interface ActualizarRutaDto {
  codigo?: string

  nombre?: string

  descripcion?: string

  zona?: string

  cobradorId?: string

  supervisorId?: string

  coordinadorId?: string

  activa?: boolean
}

export interface FiltrosRutas {
  page?: number

  limit?: number

  search?: string

  activa?: boolean

  cobradorId?: string

  supervisorId?: string

  coordinadorId?: string
}

export interface EstadisticasRutas {
  totalRutas: number

  rutasActivas: number

  rutasInactivas: number

  totalClientes: number

  totalCobradores: number
}

/**
 * Lo que devuelve `GET /routes/cobradores`, que NO es la fila del usuario.
 *
 * `getCobradores` compone el nombre y devuelve solo cuatro campos:
 * `{ id, nombre, correo, telefono }`. Este tipo declaraba `nombres` y `apellidos`
 * —que no llegan— y no declaraba `nombre`, que si: o sea que los dos unicos nombres
 * que conocia eran los que nunca vienen.
 *
 * No manda `rutasAsignadas`, `clientesTotales` ni `capacidadMaxima`: la pantalla de
 * asignacion las lee y por eso muestra 0, 0 y 120 en todos los cobradores. Si se
 * quieren de verdad hay que calcularlas en el backend.
 */
export interface Cobrador {
  id: string
  /** El nombre ya compuesto. */
  nombre: string
  correo: string
  telefono?: string | null
  /**
   * Cuánta carga lleva. Van OPCIONALES a propósito: los cuenta
   * `GET /routes/cobradores`, y este mismo tipo lo devuelve también
   * `GET /routes/supervisores`, que no los manda. Declararlos obligatorios
   * haría que un `supervisor.clientesTotales` compilara y valiera `undefined`,
   * que es el error que ya costó varias pantallas en este proyecto.
   */
  rutasAsignadas?: number
  clientesTotales?: number
}

export interface CreditosAsignadosResponse {
  cobradorId: string

  total: number

  /**
   * Las filas del endpoint antiguo de creditos asignados.
   *
   * Es la misma forma que una obligacion de jornada: `VistaCobrador` las mapea con el
   * mismo codigo (linea 866 en adelante, leyendo `row.cliente` y `row.prestamo`).
   */
  data: ObligacionDeJornada[]
}

/**
 * El detalle de una ruta, armado SOLO con lo que la copia offline guarda.
 *
 * La copia (`OfflineRuta`) tiene seis campos, ni uno mas: identidad de la ruta.
 * NO trae `estadisticas`, `nivelRiesgo` ni `porcentajeMora` —son cifras del
 * servidor del dia— ni el nombre del cobrador armado, y esas tres cifras se
 * dejan AUSENTES (`undefined`), nunca en cero: un cero se leeria como "no hay
 * nada que cobrar hoy". El nombre del cobrador si se puede armar, porque el
 * almacen `usuarios` de la copia si guarda `nombres`/`apellidos`.
 *
 * Los campos que `Ruta` (la base) exige y que la copia no guarda
 * (`descripcion`, `coordinadorId`, `creadoEn`, `actualizadoEn`) se dejan en su
 * valor vacio: ninguna pantalla los lee del detalle.
 */
async function detalleDesdeLaCopiaOffline(id: string): Promise<RutaDeDetalle | null> {
  const ruta = await offlineStore.getById<OfflineRuta>('rutas', id)
  if (!ruta) return null

  let cobrador = ''
  const usuario = await offlineStore.getById<{ nombres?: string; apellidos?: string }>(
    'usuarios',
    ruta.cobradorId,
  )
  if (usuario) cobrador = `${usuario.nombres || ''} ${usuario.apellidos || ''}`.trim()

  return {
    id: ruta.id,
    codigo: ruta.codigo,
    nombre: ruta.nombre,
    descripcion: null,
    zona: ruta.zona,
    activa: ruta.activa,
    cobradorId: ruta.cobradorId,
    supervisorId: ruta.supervisorId,
    coordinadorId: null,
    creadoEn: '',
    actualizadoEn: '',
    eliminadoEn: null,
    cobrador,
    // Ausentes a proposito: la copia offline no las tiene y fabricarlas romperia
    // "dato desconocido ≠ cero real".
    estadisticas: undefined,
    nivelRiesgo: undefined,
    porcentajeMora: undefined,
  }
}

export const rutasService = {
  /**

   * Obtener todas las rutas con filtros

   */

  async obtenerRutas(filtros?: FiltrosRutas): Promise<RutaDeListado[]> {
    const params = new URLSearchParams()

    if (filtros?.page) params.append('page', filtros.page.toString())

    if (filtros?.limit) params.append('limit', filtros.limit.toString())

    if (filtros?.search) params.append('search', filtros.search)

    if (filtros?.activa !== undefined) params.append('activa', filtros.activa.toString())

    if (filtros?.cobradorId) params.append('cobradorId', filtros.cobradorId)

    if (filtros?.supervisorId) params.append('supervisorId', filtros.supervisorId)

    const query = params.toString()

    const endpoint = query ? `/routes?${query}` : '/routes'

    const response = await apiRequest<{ data: Ruta[]; meta: RutasMeta }>('GET', endpoint)

    return response.data || []
  },

  /**

   * Obtener estadisticas de rutas

   */

  async obtenerEstadisticas(): Promise<EstadisticasRutas> {
    return apiRequest<EstadisticasRutas>('GET', '/routes/statistics')
  },

  /**

   * Obtener lista de cobradores

   */

  async obtenerCobradores(): Promise<Cobrador[]> {
    return apiRequest<Cobrador[]>('GET', '/routes/cobradores')
  },

  /**

   * Obtener lista de supervisores

   */

  async obtenerSupervisores(): Promise<Cobrador[]> {
    return apiRequest<Cobrador[]>('GET', '/routes/supervisores')
  },

  /**

   * Obtener los coordinadores activos, para asignar el de la ruta

   */

  async obtenerCoordinadores(): Promise<Cobrador[]> {
    return apiRequest<Cobrador[]>('GET', '/routes/coordinadores')
  },

  /**

   * Obtener una ruta por ID.

   *

   * Respaldado sin conexión: si el servidor no responde y NO hay red, devuelve

   * desde la copia local lo que la copia SI tiene —identidad de la ruta y el

   * nombre del cobrador— y deja `estadisticas`/`nivelRiesgo`/`porcentajeMora`

   * ausentes (ver `detalleDesdeLaCopiaOffline`). Es un "parcial honesto": mejor

   * que la pantalla pinte la ruta que la deje en blanco, pero nunca inventando

   * las cifras del dia, que sin servidor no se conocen.

   *

   * `VistaCobrador` NO usa este respaldo para armar la jornada: al recibir el

   * detalle sin `estadisticas` lanza y reconstruye desde IndexedDB, que es mas

   * completo. Ver el comentario en esa pantalla.

   */

  async obtenerRutaPorId(id: string): Promise<RutaDeDetalle> {
    try {
      return await apiRequest<RutaDeDetalle>('GET', `/routes/${id}`, undefined, { cacheTTL: 0 })
    } catch (error) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const copia = await detalleDesdeLaCopiaOffline(id)

        if (copia) {
          logger.log('[Offline Mode] Detalle de ruta ' + id + ' leido de la copia local...')

          return copia
        }
      }

      throw error
    }
  },

  async obtenerCreditosAsignadosACobrador(cobradorId: string): Promise<CreditosAsignadosResponse> {
    return apiRequest<CreditosAsignadosResponse>(
      'GET',

      `/routes/cobradores/${cobradorId}/creditos-asignados`,

      undefined,

      { cacheTTL: 0 },
    )
  },

  /**

   * Obtener todas las rutas

   */

  async getAll(): Promise<Ruta[]> {
    return this.obtenerRutas()
  },

  /**

   * Crear una nueva ruta

   */

  /**
   * Sin conexión devuelve `null`, no el registro de la cola.
   *
   * Antes devolvía `enqueueOperation(...)`: un objeto con `endpoint` y
   * `method` disfrazado de `Ruta`. Ninguno de los sitios que llaman aquí usa el
   * resultado —hacen `await` y recargan la lista—, asi que se dice la verdad en vez
   * de fabricar una ruta que nadie lee.
   */
  async crearRuta(data: CrearRutaDto): Promise<Ruta | null> {
    try {
      return await apiRequest<Ruta>('POST', '/routes', data)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando creacion de ruta en cola...')

        await syncService.enqueueOperation(
          'ruta_crear',

          '/routes',

          'POST',

          data,

          'Crear ruta: ' + data.nombre,
        )
        return null
      }

      throw error
    }
  },

  /**

   * Actualizar una ruta existente

   */

  /** Sin conexión devuelve `null`; ver la nota de `crearRuta`. */
  async actualizarRuta(id: string, data: ActualizarRutaDto): Promise<Ruta | null> {
    try {
      return await apiRequest<Ruta>('PATCH', `/routes/${id}`, data)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando actualizacion de ruta en cola...')

        await syncService.enqueueOperation(
          'ruta_actualizar',

          `/routes/${id}`,

          'PATCH',

          data,

          'Actualizar ruta ID: ' + id,
        )
        return null
      }

      throw error
    }
  },

  /**

   * Eliminar una ruta (soft delete)

   */

  async eliminarRuta(id: string): Promise<void> {
    try {
      return await apiRequest<void>('DELETE', `/routes/${id}`)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando eliminacion de ruta en cola...')

        await syncService.enqueueOperation(
          'ruta_eliminar',

          `/routes/${id}`,

          'DELETE',

          null,

          'Eliminar ruta ID: ' + id,
        )

        return
      }

      throw error
    }
  },

  /**

   * Activar o desactivar una ruta

   */

  /** Sin conexión devuelve `null`; ver la nota de `crearRuta`. */
  async toggleActiva(id: string): Promise<Ruta | null> {
    try {
      return await apiRequest<Ruta>('PATCH', `/routes/${id}/toggle-active`)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando cambio de estado de ruta en cola...')

        await syncService.enqueueOperation(
          'ruta_toggle_activa',

          `/routes/${id}/toggle-active`,

          'PATCH',

          null,

          'Alternar estado activo de ruta ID: ' + id,
        )
        return null
      }

      throw error
    }
  },

  /**

   * Asignar cliente a una ruta

   */

  async asignarCliente(rutaId: string, clienteId: string, cobradorId: string): Promise<void> {
    try {
      return await apiRequest<void>('POST', `/routes/${rutaId}/assign-client`, {
        clienteId,

        cobradorId,
      })
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando asignacion de cliente a ruta en cola...')

        await syncService.enqueueOperation(
          'ruta_asignar_cliente',

          `/routes/${rutaId}/assign-client`,

          'POST',

          { clienteId, cobradorId },

          `Asignar cliente ${clienteId} a ruta: ${rutaId}`,
        )

        return
      }

      throw error
    }
  },

  /**

   * Remover cliente de una ruta

   */

  async removerCliente(rutaId: string, clienteId: string): Promise<void> {
    try {
      return await apiRequest<void>('DELETE', `/routes/${rutaId}/remove-client/${clienteId}`)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando remocion de cliente de ruta en cola...')

        await syncService.enqueueOperation(
          'ruta_remover_cliente',

          `/routes/${rutaId}/remove-client/${clienteId}`,

          'DELETE',

          null,

          `Remover cliente ${clienteId} de ruta: ${rutaId}`,
        )

        return
      }

      throw error
    }
  },

  /**

   * Mover cliente entre rutas

   */

  async moverCliente(clienteId: string, fromRutaId: string, toRutaId: string): Promise<void> {
    try {
      return await apiRequest<void>('POST', '/routes/move-client', {
        clienteId,

        fromRutaId,

        toRutaId,
      })
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando movimiento de cliente entre rutas en cola...')

        await syncService.enqueueOperation(
          'ruta_mover_cliente',

          '/routes/move-client',

          'POST',

          { clienteId, fromRutaId, toRutaId },

          `Mover cliente ${clienteId} de ruta ${fromRutaId} a ${toRutaId}`,
        )

        return
      }

      throw error
    }
  },

  /**

   * Obtener visitas del día para una ruta (agenda de cobro)

   */

  async obtenerVisitasDelDia(rutaId: string, fecha?: string): Promise<DailyVisitsResponse> {
    const params = fecha ? `?fecha=${fecha}` : ''

    return apiRequest<DailyVisitsResponse>('GET', `/routes/${rutaId}/daily-visits${params}`)
  },

  async obtenerVisitasDelDiaEnLote(
    rutaIds: string[],
    fecha: string,
  ): Promise<Record<string, DailyVisitsResponse>> {
    return apiRequest<Record<string, DailyVisitsResponse>>(
      'POST',
      '/routes/daily-visits/batch',
      { rutaIds, fecha },
    )
  },

  /**

   * Consultar si la ruta tiene una jornada anterior pendiente de cierre

   */

  async getCierrePendiente(rutaId: string): Promise<unknown> {
    return apiRequest('GET', `/routes/${rutaId}/cierre-pendiente`)
  },

  /**

   * Actualizar orden de clientes en una ruta (drag & drop)

   */

  async actualizarOrdenClientes(
    rutaId: string,
    orden: Array<{ clienteId: string; orden: number }>,
  ): Promise<ReordenarClientesResult> {
    try {
      return await apiRequest('PATCH', `/routes/${rutaId}/reorder`, { orden })
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando reordenamiento de clientes en cola...')

        await syncService.enqueueOperation(
          'ruta_reorder_clientes',

          `/routes/${rutaId}/reorder`,

          'PATCH',

          { orden },

          `Reordenar clientes en ruta: ${rutaId}`,
        )

        // Aqui si se construye el resultado, y no es inventarlo: el reorden
        // QUEDA hecho, encolado, asi que `exito` es cierto. El mensaje dice de
        // donde viene, que es lo que la pantalla necesita saber.
        return {
          exito: true,
          mensaje: 'El orden se guardó sin conexión y se enviará al sincronizar.',
        }
      }

      throw error
    }
  },
  /**
   * Obtener historial de visitas de un cliente
   */
  async obtenerHistorialVisitasCliente(
    clienteId: string,
    params?: { estadoVisita?: string; limit?: number },
  ): Promise<HistorialVisitaCliente[]> {
    const query = new URLSearchParams()

    if (params?.estadoVisita) {
      query.set('estadoVisita', params.estadoVisita)
    }

    if (params?.limit) {
      query.set('limit', String(params.limit))
    }

    const suffix = query.toString() ? `?${query.toString()}` : ''

    return apiRequest<HistorialVisitaCliente[]>(
      'GET',
      `/routes/clientes/${clienteId}/visitas${suffix}`,
    )
  },

  /**
   * Marcar visita como ausente (o cualquier otro estado) con notas
   */
  async marcarVisitaAusente(
    rutaId: string,
    clienteId: string,
    payload: {
      estadoVisita: string
      notas: string
      fechaOperativa?: string
      origenGestion?: string
    },
  ): Promise<void> {
    try {
      await apiRequest<void>('POST', `/routes/${rutaId}/clientes/${clienteId}/visita`, payload)
    } catch (error) {
      if (esErrorDeRed(error)) {
        logger.log('[Offline Mode] Guardando registro de visita en cola...')
        await syncService.enqueueOperation(
          'ruta_registrar_visita',
          `/routes/${rutaId}/clientes/${clienteId}/visita`,
          'POST',
          payload,
          `Registrar visita ${payload.estadoVisita} para cliente: ${clienteId}`,
        )
        return
      }
      throw error
    }
  },

  async getCierrePendienteDetalle(rutaId: string) {
    return apiRequest('GET', `/routes/${rutaId}/cierre-pendiente/detalle`)
  },
}
