import { apiRequest } from '@/lib/api/api';
import { conRespaldoOffline } from '@/lib/offline/conRespaldoOffline';

/**
 * Un valor tal como viene de una columna JSON de la base.
 *
 * Los bloques de auditoria —lo que habia antes, lo que quedo, los cambios y la
 * metadata— son JSON arbitrario: no tienen una forma fija porque guardan la fila de
 * cualquier tabla. `any` renunciaba a describirlos; esto los describe tan bien como
 * se pueden describir, y obliga a comprobar antes de leerles un campo.
 */
export type ValorJson =
  | string
  | number
  | boolean
  | null
  | ValorJson[]
  | { [clave: string]: ValorJson };

export interface RegistroAuditoria {
  id: string;
  // Nullable: los procesos automaticos (mora, sincronizacion) no tienen
  // usuario detras; sin usuarioId el evento es una operacion del sistema.
  usuarioId: string | null;
  rolUsuario?: string | null;
  usuario?: {
    nombres: string;
    apellidos: string;
    correo: string;
    rol: string;
  } | null;
  accion: string;
  /** La accion en español, resuelta en el backend (actividad-legible). */
  frase?: string;
  tipo?: 'in' | 'out' | 'neutral';
  entidad: string;
  entidadId: string | null;
  /** Nombre legible de la entidad afectada, resuelto en el backend. */
  entidadNombre?: string | null;
  valoresAnteriores?: ValorJson | null;
  valoresNuevos?: ValorJson | null;
  cambios?: ValorJson | null;
  direccionIP?: string | null;
  agenteUsuario?: string | null;
  endpoint?: string | null;
  creadoEn: string;
}

export interface CrearAuditoriaDto {
  usuarioId: string;
  accion: string;
  entidad: string;
  entidadId: string;
  datosAnteriores?: ValorJson;
  datosNuevos?: ValorJson;
  metadata?: ValorJson;
}

export interface RegistroAuditoriaPaginado {
  registros: RegistroAuditoria[];
  total: number;
  /** Eventos del día operativo (America/Bogota) sobre el historial completo,
   *  calculado por el backend: la página visible no alcanza para contar. */
  totalHoy?: number;
  pagina: number;
  limite: number;
  totalPaginas: number;
}

export interface ArchivadoOcultoKey {
  entidad: string;
  entidadId: string;
}

export const auditoriaService = {
  /**
   * Obtener todos los registros de auditoria (hasta 100, sin paginar)
   */
  async obtenerRegistros(): Promise<RegistroAuditoria[]> {
    return apiRequest<RegistroAuditoria[]>('GET', '/audit');
  },

  /**
   * Obtener registros de auditoría con paginación real del backend
   */
  async obtenerRegistrosPaginados(
    pagina: number = 1, limite: number = 50,
    filtros: { search?: string; nivel?: string; rutaId?: string } = {},
  ): Promise<RegistroAuditoriaPaginado> {
    const params = new URLSearchParams({ pagina: String(pagina), limite: String(limite) });
    if (filtros.search) params.set('search', filtros.search);
    if (filtros.nivel && filtros.nivel !== 'TODOS') params.set('nivel', filtros.nivel);
    if (filtros.rutaId && filtros.rutaId !== 'Todas') params.set('rutaId', filtros.rutaId);
    return apiRequest<RegistroAuditoriaPaginado>('GET', `/audit?${params}`);
  },

  /**
   * Obtener un registro por ID
   */
  async obtenerPorId(id: string): Promise<RegistroAuditoria> {
    return apiRequest<RegistroAuditoria>('GET', `/audit/${id}`);
  },

  /**
   * Crear un registro de auditoria
   */
  async crear(data: CrearAuditoriaDto): Promise<RegistroAuditoria> {
    const tempId = `temp-${Date.now()}`;
    return conRespaldoOffline(
      () => apiRequest<RegistroAuditoria>('POST', '/audit', data),
      { type: 'auditoria_crear', endpoint: '/audit', method: 'POST', data, description: `Registro de auditoría`, tempId },
      { id: tempId, ...(data) } as RegistroAuditoria,
    );
  },

  async obtenerOcultosArchivados(): Promise<ArchivadoOcultoKey[]> {
    return apiRequest<ArchivadoOcultoKey[]>('GET', '/audit/hidden-archived');
  },

  async ocultarArchivado(entidad: string, entidadId: string) {
    return conRespaldoOffline(
      () => apiRequest('POST', '/audit/hide-archived', { entidad, entidadId }),
      { type: 'auditoria_ocultar_archivado', endpoint: '/audit/hide-archived', method: 'POST', data: { entidad, entidadId }, description: `Ocultar archivado ${entidad}` },
      { esOffline: true },
    );
  },
};

