import { apiRequest } from '@/lib/api/api'
import { syncService } from '@/lib/offline/syncService'
import { conRespaldoOffline, esErrorDeRed } from '@/lib/offline/conRespaldoOffline'
import { logger } from '@/lib/logger'

/**
 * Lo mismo que `RutaDeLista` de `types/domain.ts`, declarado otra vez.
 *
 * Se conserva porque las firmas de este servicio lo usan; la forma canonica, y la
 * explicacion de por que `cobrador` es un string y no un objeto, esta alla.
 */
export interface Route {
  id: string
  codigo: string
  nombre: string
  descripcion?: string
  zona: string
  activa: boolean
  cobradorId: string
  supervisorId?: string
  creadoEn: string
  actualizadoEn: string
  eliminadoEn?: string

  // Aqui habia un `cobrador_` OBLIGATORIO con la forma de la relacion de Prisma.
  // Se busco en todo el backend y ese campo no existe en ninguna respuesta: los
  // dos endpoints de rutas hacen `cobrador: nombres + apellidos`, y este tipo ya
  // lo declara mas abajo como `cobrador: string`. El unico sitio que leia
  // `cobrador_` (FiltroRuta) lo hacia en la rama muerta de un `||`.
  supervisor?: {
    id: string
    nombres: string
    apellidos: string
    correo: string
    telefono?: string
    rol: string
  }
  asignaciones?: Array<{
    id: string
    clienteId: string // Added clienteId based on the instruction's implied structure
    cliente: {
      id: string
      nombres: string
      apellidos: string
      dni: string
      telefono?: string
    }
  }>

  // Estadísticas calculadas
  _count?: {
    asignaciones: number
    gastos: number
  }

  // Propiedades para compatibilidad con el frontend existente
  estado: 'ACTIVA' | 'INACTIVA' | 'PENDIENTE_ACTIVACION'
  cobrador: string // Nombre completo
  clientesAsignados: number
  clientesNuevos: number
  cobranzaDelDia: number
  metaDelDia: number
  frecuenciaVisita: string
}

export interface CreateRouteDto {
  codigo: string
  nombre: string
  descripcion?: string
  zona: string
  cobradorId: string
  supervisorId?: string
  coordinadorId?: string
}

export interface UpdateRouteDto {
  codigo?: string
  nombre?: string
  descripcion?: string
  zona?: string
  cobradorId?: string
  supervisorId?: string
  coordinadorId?: string
  activa?: boolean
}

export interface RouteStatistics {
  totalRutas: number
  rutasActivas: number
  rutasInactivas: number
  totalClientesAsignados: number
  cobranzaHoy: number
  metaHoy: number
  porcentajeAvance: number
  totalSupervisores: number
}

/**
 * El usuario tal como lo devuelven `/routes/cobradores`, `/supervisores` y
 * `/coordinadores`.
 *
 * El nombre llega de DOS formas: ya armado en `nombre`, o partido en `nombres` y
 * `apellidos`, y los tres metodos de abajo lo resuelven con la misma cascada. Eso es lo
 * que el `any[]` escondia, y es el motivo de que exista esa cascada: si se lee mal, el
 * selector de cobradores sale en blanco.
 */
interface UsuarioDeRuta {
  id: string
  correo: string
  telefono?: string
  nombre?: string
  nombres?: string
  apellidos?: string
}

export interface Cobrador {
  id: string
  nombre: string
  correo: string
  telefono?: string
}

export interface Supervisor {
  id: string
  nombre: string
  correo: string
  telefono?: string
  rol: string
}

export interface PaginatedRoutes {
  data: Route[]
  meta: {
    total: number
    skip: number
    take: number
  }
}

export const routesService = {
  // Obtener todas las rutas
  async getAll(options?: {
    page?: number
    limit?: number
    search?: string
    activa?: boolean
    cobradorId?: string
    supervisorId?: string
    includeStats?: boolean
  }) {
    const params = new URLSearchParams()

    if (options?.page) params.append('page', options.page.toString())
    if (options?.limit) params.append('limit', options.limit.toString())
    if (options?.search) params.append('search', options.search)
    if (options?.activa !== undefined) params.append('activa', options.activa.toString())
    if (options?.cobradorId) params.append('cobradorId', options.cobradorId)
    if (options?.supervisorId) params.append('supervisorId', options.supervisorId)
    params.append('includeStats', String(options?.includeStats === true))

    const queryString = params.toString()
    const endpoint = queryString ? `/routes?${queryString}` : '/routes'

    return apiRequest<PaginatedRoutes>('GET', endpoint, undefined, { cacheTTL: 5000 }) // Reducir a 5 segundos para que los totales se vean frescos
  },

  // Obtener una ruta por ID
  async getById(id: string) {
    return apiRequest<Route>('GET', `/routes/${id}`, undefined, { cacheTTL: 0 })
  },

  // Crear una nueva ruta
  async create(data: CreateRouteDto) {
    const tempId = `temp-${Date.now()}`
    return conRespaldoOffline(
      () => apiRequest<Route>('POST', '/routes', data),
      {
        type: 'ruta_crear',
        endpoint: '/routes',
        method: 'POST',
        data,
        description: `Crear ruta`,
        tempId,
      },
      { id: tempId, ...data } as Route,
    )
  },

  // Actualizar una ruta
  async update(id: string, data: UpdateRouteDto) {
    return conRespaldoOffline(
      () => apiRequest<Route>('PATCH', `/routes/${id}`, data),
      {
        type: 'ruta_actualizar',
        endpoint: `/routes/${id}`,
        method: 'PATCH',
        data,
        description: `Actualizar ruta ${id}`,
      },
      { id, ...data } as Route,
    )
  },

  // Eliminar una ruta (soft delete)
  async delete(id: string) {
    return conRespaldoOffline(
      () => apiRequest<void>('DELETE', `/routes/${id}`),
      {
        type: 'ruta_eliminar',
        endpoint: `/routes/${id}`,
        method: 'DELETE',
        description: `Eliminar ruta ${id}`,
      },
      undefined,
    )
  },

  // Activar/desactivar una ruta
  async toggleActive(id: string) {
    return conRespaldoOffline(
      () => apiRequest<Route>('PATCH', `/routes/${id}/toggle-active`),
      {
        type: 'ruta_toggle_activa',
        endpoint: `/routes/${id}/toggle-active`,
        method: 'PATCH',
        description: `Cambiar estado de ruta ${id}`,
      },
      { id } as Route,
    )
  },

  async getActivacionHoy(id: string) {
    return apiRequest<{
      rutaId: string
      activadaHoy: boolean
      operableHoy?: boolean
      diaNoLaboral?: boolean
      activacionId: string | null
      fechaActivacion: string | null
      activadaPorId: string | null
    }>('GET', `/routes/${id}/activacion-hoy`, undefined, { cacheTTL: 0 })
  },

  async activarHoy(id: string) {
    return conRespaldoOffline(
      () =>
        apiRequest<{
          rutaId: string
          activadaHoy: boolean
          operableHoy?: boolean
          diaNoLaboral?: boolean
          message?: string
          /** Solo viene del servidor; su ausencia delata la respuesta optimista encolada. */
          activacionId?: string | null
        }>('POST', `/routes/${id}/activar-hoy`, undefined, { cacheTTL: 0 }),
      {
        type: 'ruta_activar_hoy',
        endpoint: `/routes/${id}/activar-hoy`,
        method: 'POST',
        description: `Activar ruta hoy ${id}`,
      },
      // La respuesta optimista NO trae `activacionId`: es la marca que usa el
      // llamador para distinguir "el servidor lo confirmó" de "quedó encolado".
      { rutaId: id, activadaHoy: true, operableHoy: true, activacionId: null },
    )
  },

  // Obtener estadísticas
  async getStatistics() {
    return apiRequest<RouteStatistics>('GET', '/routes/statistics', undefined, { cacheTTL: 30000 })
  },

  // Obtener cobradores
  async getCobradores() {
    const users = await apiRequest<UsuarioDeRuta[]>('GET', '/routes/cobradores', undefined, {
      cacheTTL: 120000,
    })
    return users.map((u) => ({
      ...u,
      nombre: u.nombre || `${u.nombres || ''} ${u.apellidos || ''}`.trim(),
    })) as Cobrador[]
  },

  // Obtener supervisores
  async getSupervisores() {
    const users = await apiRequest<UsuarioDeRuta[]>('GET', '/routes/supervisores', undefined, {
      cacheTTL: 120000,
    })
    return users.map((u) => ({
      ...u,
      nombre: u.nombre || `${u.nombres || ''} ${u.apellidos || ''}`.trim(),
    })) as Supervisor[]
  },

  // Obtener coordinadores, para asignar el de la ruta
  async getCoordinadores() {
    const users = await apiRequest<UsuarioDeRuta[]>('GET', '/routes/coordinadores', undefined, {
      cacheTTL: 120000,
    })
    return users.map((u) => ({
      ...u,
      nombre: u.nombre || `${u.nombres || ''} ${u.apellidos || ''}`.trim(),
    })) as Supervisor[]
  },

  // Asignar cliente a ruta
  async assignClient(rutaId: string, clienteId: string, cobradorId: string) {
    return conRespaldoOffline(
      () =>
        apiRequest<unknown>('POST', `/routes/${rutaId}/assign-client`, { clienteId, cobradorId }),
      {
        type: 'ruta_asignar_cliente',
        endpoint: `/routes/${rutaId}/assign-client`,
        method: 'POST',
        data: { clienteId, cobradorId },
        description: `Asignar cliente a ruta ${rutaId}`,
      },
      { esOffline: true },
    )
  },

  // Remover cliente de ruta
  async removeClient(rutaId: string, clienteId: string) {
    return conRespaldoOffline(
      () => apiRequest<void>('DELETE', `/routes/${rutaId}/remove-client/${clienteId}`),
      {
        type: 'ruta_remover_cliente',
        endpoint: `/routes/${rutaId}/remove-client/${clienteId}`,
        method: 'DELETE',
        description: `Remover cliente de ruta ${rutaId}`,
      },
      undefined,
    )
  },

  // Mover cliente entre rutas
  async moveClient(clienteId: string, fromRutaId: string, toRutaId: string) {
    return conRespaldoOffline(
      () => apiRequest<unknown>('POST', '/routes/move-client', { clienteId, fromRutaId, toRutaId }),
      {
        type: 'ruta_mover_cliente',
        endpoint: '/routes/move-client',
        method: 'POST',
        data: { clienteId, fromRutaId, toRutaId },
        description: `Mover cliente entre rutas`,
      },
      { esOffline: true },
    )
  },

  // Asignar un crédito específico a otra ruta (agrega el cliente a la ruta destino)
  async moveLoan(prestamoId: string, toRutaId: string) {
    return conRespaldoOffline(
      () => apiRequest<unknown>('POST', '/routes/move-loan', { prestamoId, toRutaId }),
      {
        type: 'ruta_mover_credito',
        endpoint: '/routes/move-loan',
        method: 'POST',
        data: { prestamoId, toRutaId },
        description: `Mover crédito a otra ruta`,
      },
      { esOffline: true },
    )
  },

  // Cerrar una jornada regularizada (cierre pendiente)
  async cerrarJornadaRegularizada(rutaId: string, fechaOperativa: string, observaciones?: string) {
    const endpoint = `/routes/${rutaId}/cierre-pendiente/${fechaOperativa}/cerrar`
    try {
      return await apiRequest<unknown>('POST', endpoint, { observaciones })
    } catch (error) {
      if (esErrorDeRed(error)) {
        // Seguro offline: la cola es cronológica, así que este cierre se
        // sincroniza DESPUÉS de los pagos/gastos del día → el servidor
        // reconcilia con el panorama completo.
        logger.log('[Offline Mode] Guardando cierre de jornada de ruta en cola...')
        await syncService.enqueueOperation(
          'cierre_jornada_ruta',
          endpoint,
          'POST',
          { observaciones },
          `Cierre de jornada de ruta (${fechaOperativa})`,
        )
        return { esOffline: true }
      }
      throw error
    }
  },

  // Anula una ausencia registrada en una jornada pasada (cierre pendiente).
  // Solo oficina: el backend la limita a ADMIN/COORDINADOR/SUPER_ADMIN.
  async anularVisitaAusencia(rutaId: string, clienteId: string, fechaOperativa: string) {
    return apiRequest<unknown>(
      'DELETE',
      `/routes/${rutaId}/clientes/${clienteId}/visita`,
      undefined,
      { params: { fechaOperativa } },
    )
  },
}
