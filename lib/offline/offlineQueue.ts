import { getOfflineDb, OfflineQueueItem } from './offlineDb';

import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'

const getCurrentUserId = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    const token = localStorage.getItem('token');
    if (!token) return null;
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    return payload.sub || payload.id || null;
  } catch {
    return null;
  }
};

export function operacionesDeUsuario<T extends Pick<OfflineQueueItem, 'userId'>>(items: T[], usuarioId: string | null) {
  return usuarioId ? items.filter((item) => item.userId === usuarioId) : [];
}

async function porEstado(estado: OfflineQueueItem['status']) {
  const db = await getOfflineDb();
  return operacionesDeUsuario(await db.getAllFromIndex('offline-queue', 'by-status', estado), getCurrentUserId());
}

// ─── Cola de operaciones offline ─────────────────────────────────

export const offlineQueue = {
  /**
   * Guarda una operacion hecha sin red para enviarla despues.
   *
   * Se sella con el usuario de la sesion: en un celular compartido cada cobrador
   * sincroniza solo lo suyo (ver `syncManager.processQueue`). Sin sesion valida no
   * se encola, porque despues no habria a nombre de quien enviarla.
   *
   * Emite `offline-queue-changed` para que el indicador de pendientes se
   * actualice sin tener que consultar la base local.
   */
  async enqueue(item: Omit<OfflineQueueItem, 'id' | 'createdAt' | 'status' | 'retries' | 'userId'>): Promise<OfflineQueueItem> {
    const db = await getOfflineDb();
    const userId = getCurrentUserId();
    if (!userId) throw new Error('No se puede encolar una operación sin sesión válida');
    const queueItem: OfflineQueueItem = {
      ...item,
      userId,
      id: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: toBogotaDateTimeOffsetIso(new Date()),
      status: 'pending',
      retries: 0,
    };
    await db.put('offline-queue', queueItem);
    
    // Notificar cambio
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('offline-queue-changed'));
    }
    
    return queueItem;
  },

  /**
   * Operaciones pendientes, ordenadas por prioridad y despues por fecha.
   *
   * OJO: ese orden sirve para mostrarlas, pero NO es el orden en que se
   * sincronizan. `syncManager.processQueue` las reordena cronologicamente, porque
   * una creacion tiene que subir antes que la operacion que la referencia aunque
   * esta tenga mas prioridad (un pago de un credito creado offline).
   */
  async getPending(): Promise<OfflineQueueItem[]> {
    const all = await porEstado('pending');
    return all.sort((a, b) => {
      // Prioridad: high > normal > low
      const priorityOrder = { high: 0, normal: 1, low: 2 };
      const pDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
      if (pDiff !== 0) return pDiff;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
  },

  // Obtener operaciones fallidas
  async getFailed(): Promise<OfflineQueueItem[]> {
    return porEstado('failed');
  },

  // Obtener todas las operaciones
  async getAll(): Promise<OfflineQueueItem[]> {
    const db = await getOfflineDb();
    const all = await db.getAll('offline-queue');
    return operacionesDeUsuario(all, getCurrentUserId()).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  // Actualizar estado de una operación
  async updateStatus(id: string, status: OfflineQueueItem['status'], lastError?: string, retries?: number): Promise<void> {
    const db = await getOfflineDb();
    const item = await db.get('offline-queue', id);
    if (!item) return;

    item.status = status;
    if (status === 'failed') {
      item.retries = retries != null ? retries : item.retries + 1;
      item.lastError = lastError;
    }
    await db.put('offline-queue', item);

    // Notificar cambio
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('offline-queue-changed'));
    }
  },

  // Eliminar una operación de la cola
  async remove(id: string): Promise<void> {
    const db = await getOfflineDb();
    await db.delete('offline-queue', id);

    // Notificar cambio
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('offline-queue-changed'));
    }
  },

  // Limpiar operaciones completadas (synced)
  async clearCompleted(): Promise<void> {
    const usuario = getCurrentUserId();
    if (!usuario) return;
    const db = await getOfflineDb();
    const tx = db.transaction('offline-queue', 'readwrite');
    let cursor = await tx.store.openCursor();
    while (cursor) {
      if (cursor.value.userId === usuario && cursor.value.status === 'completed') {
        await cursor.delete();
      }
      cursor = await cursor.continue();
    }
    await tx.done;
  },

  // Contar pendientes
  async countPending(): Promise<number> {
    return (await porEstado('pending')).length;
  },

  // Contar fallidos
  async countFailed(): Promise<number> {
    return (await porEstado('failed')).length;
  },

  // Contar en proceso
  async countSyncing(): Promise<number> {
    return (await porEstado('syncing')).length;
  },

  // Contar completados (historial breve)
  async countCompleted(): Promise<number> {
    const db = await getOfflineDb();
    return db.countFromIndex('offline-queue', 'by-status', 'completed');
  },

  async clearAll(): Promise<void> {
    const db = await getOfflineDb();
    await db.clear('offline-queue');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('offline-queue-changed'));
    }
  },

  /**
   * Recupera operaciones interrumpidas por un cierre abrupto (p. ej. apagón
   * mientras sincronizaba): un ítem quedó en 'syncing' pero el proceso nunca
   * terminó. Al arrancar la app las volvemos a 'pending' para que se reintenten.
   * Es seguro llamarlo SOLO al inicio (no hay sync en vuelo recién cargada la app).
   * Devuelve cuántas recuperó.
   */
  async recoverInterrupted(): Promise<number> {
    const db = await getOfflineDb();
    const tx = db.transaction('offline-queue', 'readwrite');
    let recuperadas = 0;
    let cursor = await tx.store.openCursor();
    while (cursor) {
      if (cursor.value.status === 'syncing') {
        await cursor.update({ ...cursor.value, status: 'pending' });
        recuperadas++;
      }
      cursor = await cursor.continue();
    }
    await tx.done;
    if (recuperadas > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('offline-queue-changed'));
    }
    return recuperadas;
  },
};

// ─── Helpers para encolar operaciones específicas ────────────────

export const enqueuePago = async (pagoData: {
  clienteId: string;
  prestamoId: string;
  cobradorId: string;
  montoTotal: number;
  metodoPago?: string;
  notas?: string;
  clienteNombre?: string;
  idempotencyKey?: string;
}) => {
  const idempotencyKey =
    pagoData.idempotencyKey ||
    `offline-payment-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  return offlineQueue.enqueue({
    type: 'pago',
    endpoint: '/payments',
    method: 'POST',
    data: {
      clienteId: pagoData.clienteId,
      prestamoId: pagoData.prestamoId,
      cobradorId: pagoData.cobradorId,
      montoTotal: pagoData.montoTotal,
      metodoPago: pagoData.metodoPago || 'EFECTIVO',
      notas: pagoData.notas || `[Offline] Pago registrado sin conexión`,
      fechaPago: toBogotaDateTimeOffsetIso(new Date()),
      idempotencyKey,
    },
    description: `Pago $${pagoData.montoTotal.toLocaleString()} - ${pagoData.clienteNombre || 'Cliente'}`,
    amount: pagoData.montoTotal,
    priority: 'high',
  });
};

export const enqueueClienteUpdate = async (
  clienteId: string,
  data: Record<string, unknown>,
  clienteNombre?: string
) => {
  return offlineQueue.enqueue({
    type: 'cliente_update',
    endpoint: `/clients/${clienteId}`,
    method: 'PUT',
    data,
    description: `Actualizar cliente: ${clienteNombre || clienteId}`,
    priority: 'normal',
  });
};

export const enqueueClienteCreate = async (
  data: Record<string, unknown>,
  clienteNombre?: string
) => {
  return offlineQueue.enqueue({
    type: 'cliente_create',
    endpoint: '/clients',
    method: 'POST',
    data,
    description: `Crear cliente: ${clienteNombre || 'Nuevo Cliente'}`,
    priority: 'normal',
  });
};

/**
 * Registra una actividad de sincronización instantánea para ser mostrada en el dashboard.
 * Útil para dar feedback cuando se está online pero se quiere feedback visual de la sync.
 */
export const logSyncActivity = (description: string) => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('offline-activity', { 
      detail: { 
        id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        description,
        timestamp: toBogotaDateTimeOffsetIso(new Date()),
        status: 'completed'
      } 
    }));
  }
};
