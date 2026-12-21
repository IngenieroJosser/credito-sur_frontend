import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { CLAVE_DUENO, firmaDelAlcance } from './dueno-de-la-copia';
import { getCachedSession } from '@/lib/auth/offlineAuth';
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core';
import type { CuotasPendientes } from './cuotas-pendientes';
import type { CursorCartera } from './cursor-cartera';

const PREFIJO_CUOTAS_PENDIENTES = 'cuota-pendiente:';
const claveCuotas = (id: string) => PREFIJO_CUOTAS_PENDIENTES + id;

export interface IdentidadDescarga {
  usuarioId: string;
  firma: string;
  token: string;
}

export interface PrestamoDeLaPagina {
  prestamo: OfflinePrestamo;
  actualizadoEn: string;
}

// ─── Tipos para los stores offline ───────────────────────────────
export interface OfflineCliente {
  id: string;
  marcaClienteServidor?: string;
  codigo: string;
  dni: string;
  nombres: string;
  apellidos: string;
  telefono: string;
  direccion: string | null;
  correo: string | null;
  nivelRiesgo: string;
  rutaId?: string;
  prestamosActivos?: number;
  montoTotal?: number;
  montoMora?: number;
  // Aqui NO va `[key: string]: unknown`. Lo habia, y era la puerta por la que tres
  // pantallas leian campos que esta copia NO guarda: `offCliente.referencia`,
  // `offPrestamo.totalPagado` y `offPrestamo.montoCuota`, los tres `undefined` siempre.
  // Quitarla cuesta tres sitios y evita que vuelva a pasar.
}

/**
 * La copia local de un prestamo.
 *
 * Dos sitios escriben en este almacen: `mapearPrestamoDescargado` (syncManager, tras
 * cada login) y `ListadoPrestamos`, que guarda las filas del listado tal cual. Los
 * campos de abajo son los que las pantallas offline leen de verdad, y los dos
 * escritores los rellenan.
 *
 * Hay pares que son el mismo dato con dos nombres (`monto`/`montoPrestado`,
 * `saldoPendiente`/`montoPendiente`, `cantidadCuotas`/`cuotasTotales`): el primero es
 * el nombre historico de este almacen y el segundo el que usa `GET /loans`. Se
 * guardan los dos porque hay pantallas leyendo cada uno.
 */
export interface OfflinePrestamo {
  id: string;
  marcaCuotasServidor?: string;
  huellaCuotasServidor?: string;
  numeroPrestamo: string;
  clienteId: string;
  clienteNombre?: string;
  /** El nombre ya compuesto, igual que `clienteNombre`; asi lo llama `GET /loans`. */
  cliente?: string;
  clienteDni?: string;
  clienteTelefono?: string;
  clienteDireccion?: string;

  monto: number;
  montoPrestado?: number;
  montoTotal: number;
  saldoPendiente: number;
  montoPendiente?: number;
  montoPagado?: number;
  interesTotal?: number;
  moraAcumulada?: number;
  cuotaInicial?: number;
  precioVentaArticulo?: number | null;
  valorCuota?: number;

  tasaInteres: number;
  /** `GET /loans` no lo manda: queda en 0 y nadie lo lee de la copia local. */
  plazoMeses: number;
  frecuenciaPago: string;
  estado: string;

  cantidadCuotas: number;
  cuotasTotales?: number;
  cuotasPagadas?: number;
  cuotasVencidas?: number;
  progreso?: number;

  producto?: string;
  tipoProducto?: string;
  tipoPrestamo?: string;
  riesgo?: string;
  ruta?: string;
  rutaNombre?: string;

  fechaInicio: string;
  fechaFin: string;
  creadoEn?: string;
  // Aqui NO va `[key: string]: unknown`. Lo habia, y era la puerta por la que tres
  // pantallas leian campos que esta copia NO guarda: `offCliente.referencia`,
  // `offPrestamo.totalPagado` y `offPrestamo.montoCuota`, los tres `undefined` siempre.
  // Quitarla cuesta tres sitios y evita que vuelva a pasar.
}

export interface OfflineCuota {
  id: string;
  prestamoId: string;
  numeroCuota: number;
  fechaVencimiento: string;
  monto: number;
  montoCapital: number;
  montoInteres: number;
  montoInteresMora: number;
  estado: string;
  montoPagado: number;
  fechaPago: string | null;
  /**
   * De ella depende el distintivo de prorroga que calcula
   * `enrich-ruta-historial-riesgo` sobre las visitas, y ese calculo tambien corre sin
   * conexion. Es columna de `model Cuota`.
   */
  fechaVencimientoProrroga?: string | null;
}

export interface OfflineRuta {
  id: string;
  codigo: string;
  nombre: string;
  zona: string;
  activa: boolean;
  cobradorId: string;
  supervisorId: string | null;
  // Aqui NO va `[key: string]: unknown`. Lo habia, y era la puerta por la que tres
  // pantallas leian campos que esta copia NO guarda: `offCliente.referencia`,
  // `offPrestamo.totalPagado` y `offPrestamo.montoCuota`, los tres `undefined` siempre.
  // Quitarla cuesta tres sitios y evita que vuelva a pasar.
}

export interface OfflineQueueItem {
  id: string;
  type: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  data: unknown;
  file?: Blob;
  fileName?: string;
  description: string;
  amount?: number;
  createdAt: string;
  status: 'pending' | 'syncing' | 'failed' | 'completed';
  retries: number;
  lastError?: string;
  priority: 'high' | 'normal' | 'low';
  userId: string;
  /**
   * Id temporal (`temp-...`) que esta operación de creación genera para la UI.
   * Al sincronizarse con éxito, se mapea al id real del servidor para reescribir
   * las referencias en operaciones dependientes (p. ej. crédito → cliente).
   */
  tempId?: string;
}

export interface SyncMeta {
  key: string;
  lastSyncAt: string;
  recordCount: number;
  cursorPrestamos?: CursorCartera;
  cursorClientes?: CursorCartera;
  alcancePendiente?: boolean;
  revisionCuotas?: string;
  /**
   * La descarga se corto en el tope y la copia esta INCOMPLETA.
   *
   * No es lo mismo que «desactualizada»: desactualizada es que falta lo
   * nuevo, y parcial es que falta parte de lo viejo y no va a llegar por su
   * cuenta. El encargo de estabilizacion pide distinguir los cuatro estados
   * -actualizada, desactualizada, parcial y no disponible- y sin este campo
   * los dos del medio se veian igual.
   */
  parcial?: boolean;
}

// ─── Schema de IndexedDB ─────────────────────────────────────────
/**
 * Las tres copias locales que faltaban por declarar.
 *
 * Los campos son EXACTAMENTE los que `syncManager` guarda en cada almacen
 * (lineas 768-776, 794-801 y 836-842): se sacaron de ahi, no de los modelos del backend,
 * porque la copia local guarda menos. Antes eran `any`, asi que una pantalla offline podia
 * leer un campo que no esta guardado y recibir `undefined` sin que nadie avisara, que es
 * exactamente lo que ya paso con el cliente.
 */
export interface OfflineProducto {
  id: string;
  codigo: string;
  nombre: string;
  descripcion: string;
  categoria: string;
  stock: number;
  costo: number;
  activo: boolean;
}

export interface OfflineCaja {
  id: string;
  codigo: string;
  nombre: string;
  tipo: string;
  responsable: string;
  saldo: number;
  estado: string;
}

export interface OfflineUsuario {
  id: string;
  nombres: string;
  apellidos: string;
  correo: string;
  rol: string;
  estado: string;
}

interface OfflineDB extends DBSchema {
  clientes: {
    key: string;
    value: OfflineCliente;
    indexes: { 'by-rutaId': string; 'by-dni': string };
  };
  prestamos: {
    key: string;
    value: OfflinePrestamo;
    indexes: { 'by-clienteId': string; 'by-estado': string };
  };
  cuotas: {
    key: string;
    value: OfflineCuota;
    indexes: { 'by-prestamoId': string; 'by-estado': string };
  };
  rutas: {
    key: string;
    value: OfflineRuta;
    indexes: { 'by-cobradorId': string };
  };
  productos: {
    key: string;
    value: OfflineProducto;
    indexes: { 'by-categoria': string };
  };
  cajas: {
    key: string;
    value: OfflineCaja;
    indexes: { 'by-tipo': string };
  };
  usuarios: {
    key: string;
    value: OfflineUsuario;
    indexes: { 'by-rol': string };
  };
  'offline-queue': {
    key: string;
    value: OfflineQueueItem;
    indexes: { 'by-status': string; 'by-createdAt': string };
  };
  'sync-meta': {
    key: string;
    value: SyncMeta;
  };
}

const DB_NAME = 'creditsur-offline';

/**
 * Versión del esquema de IndexedDB. Subirla dispara `upgrade` en cada
 * dispositivo la próxima vez que abre la app.
 *
 * OJO al cambiar el esquema: `upgrade` de abajo solo CREA los stores que no
 * existen. Agregar un índice a un store que ya existe, o cambiar su keyPath,
 * no se aplica solo con subir la versión: hay que migrarlo explícitamente
 * usando `oldVersion`, o los celulares que ya tenían la base se quedan con el
 * esquema viejo y las consultas por ese índice fallan.
 */
const DB_VERSION = 2;

function sigueLaSesion(identidad: IdentidadDescarga) {
  const sesion = getCachedSession();
  return sesion?.token === identidad.token && sesion.user.id === identidad.usuarioId &&
    firmaDelAlcance(sesion.user) === identidad.firma;
}

function sigueElDueno(fila: SyncMeta | undefined, identidad: IdentidadDescarga) {
  const dueno = fila as (SyncMeta & { usuarioId?: string; firmaAlcance?: string }) | undefined;
  return dueno?.usuarioId === identidad.usuarioId && dueno.firmaAlcance === identidad.firma &&
    sigueLaSesion(identidad);
}

let dbPromise: Promise<IDBPDatabase<OfflineDB>> | null = null;

function esMismoCursor(a?: CursorCartera, b?: CursorCartera): boolean {
  return a?.desde === b?.desde && a?.id === b?.id && a?.hasta === b?.hasta;
}

function nuevaRevisionCuotas(id: string, marca: string): SyncMeta {
  return {
    key: claveCuotas(id),
    lastSyncAt: marca,
    recordCount: 0,
    revisionCuotas: Array.from(crypto.getRandomValues(new Uint32Array(4))).join(':'),
  };
}

export const getOfflineDb = async (): Promise<IDBPDatabase<OfflineDB>> => {
  if (!dbPromise) {
    dbPromise = openDB<OfflineDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        // Clientes
        if (!db.objectStoreNames.contains('clientes')) {
          const clientesStore = db.createObjectStore('clientes', { keyPath: 'id' });
          clientesStore.createIndex('by-rutaId', 'rutaId');
          clientesStore.createIndex('by-dni', 'dni');
        }

        // Préstamos
        if (!db.objectStoreNames.contains('prestamos')) {
          const prestamosStore = db.createObjectStore('prestamos', { keyPath: 'id' });
          prestamosStore.createIndex('by-clienteId', 'clienteId');
          prestamosStore.createIndex('by-estado', 'estado');
        }

        // Cuotas
        if (!db.objectStoreNames.contains('cuotas')) {
          const cuotasStore = db.createObjectStore('cuotas', { keyPath: 'id' });
          cuotasStore.createIndex('by-prestamoId', 'prestamoId');
          cuotasStore.createIndex('by-estado', 'estado');
        }

        // Rutas
        if (!db.objectStoreNames.contains('rutas')) {
          const rutasStore = db.createObjectStore('rutas', { keyPath: 'id' });
          rutasStore.createIndex('by-cobradorId', 'cobradorId');
        }
        
        // Productos
        if (!db.objectStoreNames.contains('productos')) {
          const productosStore = db.createObjectStore('productos', { keyPath: 'id' });
          productosStore.createIndex('by-categoria', 'categoria');
        }

        // Cajas
        if (!db.objectStoreNames.contains('cajas')) {
          const cajasStore = db.createObjectStore('cajas', { keyPath: 'id' });
          cajasStore.createIndex('by-tipo', 'tipo');
        }

        // Usuarios
        if (!db.objectStoreNames.contains('usuarios')) {
          const usuariosStore = db.createObjectStore('usuarios', { keyPath: 'id' });
          usuariosStore.createIndex('by-rol', 'rol');
        }

        // Cola de operaciones offline
        if (!db.objectStoreNames.contains('offline-queue')) {
          const queueStore = db.createObjectStore('offline-queue', { keyPath: 'id' });
          queueStore.createIndex('by-status', 'status');
          queueStore.createIndex('by-createdAt', 'createdAt');
        }

        // Metadata de sincronización
        if (!db.objectStoreNames.contains('sync-meta')) {
          db.createObjectStore('sync-meta', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
};

// ─── Operaciones genéricas ───────────────────────────────────────

type StoreName = 'clientes' | 'prestamos' | 'cuotas' | 'rutas' | 'productos' | 'cajas' | 'usuarios';

export const offlineStore = {
  // Guardar múltiples registros (bulk upsert o overwrite completo)
  /**
   * El generico va ATADO al almacen: `OfflineDB[K]['value']`.
   *
   * Antes era `<T extends { id: string }>`, o sea que cualquier objeto con id entraba en
   * cualquier almacen: guardar clientes en el almacen de prestamos compilaba. Se pudo
   * cerrar al declarar los tres almacenes que seguian en `any` (productos, cajas y
   * usuarios): mientras uno fuera `any`, la union aceptaba todo.
   */
  async saveMany<K extends StoreName>(
    store: K,
    items: OfflineDB[K]['value'][],
    overwrite = false,
  ): Promise<void> {
    const db = await getOfflineDb();
    
    if (overwrite) {
      await db.clear(store);
      // Si se reemplazan los préstamos también se borran las cuotas: son hijas
      // de los préstamos, y sin esto quedarían cuotas de créditos que ya no
      // están en la copia local.
      if (store === 'prestamos') {
        await db.clear('cuotas');
      }
    }

    const tx = db.transaction(store, 'readwrite');
    for (const item of items) {
      await tx.store.put(item);
    }
    await tx.done;

    // Actualizar metadata de sync
    const metaDb = await getOfflineDb();
    const count = await metaDb.count(store);
    await metaDb.put('sync-meta', {
      key: store,
      lastSyncAt: toBogotaDateTimeOffsetIso(new Date()),
      recordCount: count,
    });
  },

  async guardarClientesCartera(
    identidad: IdentidadDescarga,
    vivos: readonly { cliente: Partial<OfflineCliente> & { id: string }; actualizadoEn: string }[],
    borrados: readonly string[],
    avance?: { esperado: CursorCartera | undefined; siguiente: CursorCartera },
  ): Promise<boolean> {
    const db = await getOfflineDb();
    const tx = db.transaction(['clientes', 'sync-meta'], 'readwrite');
    const meta = tx.objectStore('sync-meta');
    const anterior = await meta.get('clientes');
    const cursor = anterior?.cursorClientes;
    if (!sigueElDueno(await meta.get(CLAVE_DUENO), identidad) ||
      (avance && !esMismoCursor(cursor, avance.esperado))) {
      await tx.done;
      return false;
    }

    const clientes = tx.objectStore('clientes');
    for (const { cliente, actualizadoEn } of vivos) {
      const previo = await clientes.get(cliente.id);
      if ((!avance && previo) ||
        (previo?.marcaClienteServidor === actualizadoEn && previo.rutaId === cliente.rutaId)) continue;
      await clientes.put({ ...previo, ...cliente, marcaClienteServidor: actualizadoEn } as OfflineCliente);
    }
    for (const id of borrados) await clientes.delete(id);
    if (avance) {
      await meta.put({
        ...anterior,
        key: 'clientes',
        lastSyncAt: avance.siguiente.desde,
        recordCount: await clientes.count(),
        cursorClientes: avance.siguiente,
        parcial: Boolean(avance.siguiente.hasta || anterior?.alcancePendiente),
      });
    }
    await tx.done;
    return true;
  },

  /**
   * Quitar varios registros por id.
   *
   * La sincronizacion incremental lo necesita: con `desde`, el servidor manda
   * tambien lo BORRADO, y sin esto una fila borrada se quedaria viva en el
   * aparato para siempre, porque no volveria a aparecer en ninguna respuesta
   * posterior.
   */
  async deleteMany(store: StoreName, ids: string[], identidad?: IdentidadDescarga): Promise<void> {
    if (ids.length === 0) return;
    const db = await getOfflineDb();
    if (store === 'prestamos') {
      const tx = db.transaction(['prestamos', 'cuotas', 'sync-meta'], 'readwrite');
      if (identidad && !sigueElDueno(await tx.objectStore('sync-meta').get(CLAVE_DUENO), identidad)) {
        await tx.done;
        return;
      }
      const cuotas = tx.objectStore('cuotas');
      const porPrestamo = cuotas.index('by-prestamoId');
      for (const id of ids) {
        for (const clave of await porPrestamo.getAllKeys(id)) await cuotas.delete(clave);
        await tx.objectStore('prestamos').delete(id);
        await tx.objectStore('sync-meta').delete(claveCuotas(id));
      }
      await tx.done;
      return;
    }
    const tx = db.transaction([store, 'sync-meta'], 'readwrite');
    if (identidad && !sigueElDueno(await tx.objectStore('sync-meta').get(CLAVE_DUENO), identidad)) {
      await tx.done;
      return;
    }
    for (const id of ids) {
      await tx.objectStore(store).delete(id);
    }
    await tx.done;
  },

  // Obtener todos los registros de un store
  async getAll<T>(store: StoreName): Promise<T[]> {
    if (!(await this.copiaVisibleParaLaSesion())) return [];
    const db = await getOfflineDb();
    return db.getAll(store) as Promise<T[]>;
  },

  // Obtener un registro por ID
  async getById<T>(store: StoreName, id: string): Promise<T | undefined> {
    if (!(await this.copiaVisibleParaLaSesion())) return undefined;
    const db = await getOfflineDb();
    return db.get(store, id) as Promise<T | undefined>;
  },

  // Obtener registros por índice
  /**
   * El cast del nombre del indice es de la firma de idb, no del dato.
   *
   * idb tipa `getAllFromIndex` contra UN almacen concreto; con `store: StoreName` (la
   * union entera) los indices validos son la interseccion de todos, o sea `never`. Se
   * probo hacer la funcion generica sobre el almacen para que idb resolviera los
   * indices de cada uno, y no sirve: los tres llamadores pasan el tipo del resultado
   * explicitamente (`getByIndex<T>(...)`), y cuando se dan algunos argumentos de tipo
   * a mano TypeScript deja de inferir el resto y usa su valor por omision, que vuelve
   * a ser la union entera.
   *
   * Antes el cast era `(db)`, que apagaba la comprobacion de TODA la llamada.
   * Ahora se usa la vista SIN esquema de idb (`IDBPDatabase` a secas), que acepta
   * nombres de almacen e indice como texto: se sigue comprobando que el metodo exista y
   * que los argumentos sean los que pide, en vez de no comprobar nada.
   */
  async getByIndex<T>(store: StoreName, indexName: string, value: string): Promise<T[]> {
    if (!(await this.copiaVisibleParaLaSesion())) return [];
    const db = (await getOfflineDb()) as IDBPDatabase;
    return db.getAllFromIndex(store, indexName, value) as Promise<T[]>;
  },

  // Obtener metadata de sincronización
  async getSyncMeta(store: StoreName): Promise<SyncMeta | undefined> {
    const db = await getOfflineDb();
    return db.get('sync-meta', store);
  },

  async guardarPaginaPrestamos(
    identidad: IdentidadDescarga,
    esperado: CursorCartera | undefined,
    siguiente: CursorCartera | undefined,
    vivos: readonly PrestamoDeLaPagina[],
    borrados: readonly string[],
  ): Promise<boolean> {
    const db = await getOfflineDb();
    const tx = db.transaction(['prestamos', 'cuotas', 'sync-meta'], 'readwrite');
    const meta = tx.objectStore('sync-meta');
    const anterior = await meta.get('prestamos');
    const cursor = anterior?.cursorPrestamos;
    if (!sigueElDueno(await meta.get(CLAVE_DUENO), identidad) ||
      (siguiente && !esMismoCursor(cursor, esperado))) {
      await tx.done;
      return false;
    }

    const prestamos = tx.objectStore('prestamos');
    const cuotas = tx.objectStore('cuotas');
    for (const { prestamo, actualizadoEn } of vivos) {
      const anterior = await prestamos.get(prestamo.id);
      if (!siguiente && anterior) continue;
      if (anterior?.marcaCuotasServidor === actualizadoEn) continue;
      // Una revisión nueva invalida una respuesta de cuotas que siga en vuelo.
      await prestamos.put({ ...anterior, ...prestamo, marcaCuotasServidor: actualizadoEn });
      if (!anterior?.huellaCuotasServidor) {
        await meta.put(nuevaRevisionCuotas(prestamo.id, actualizadoEn));
      }
    }
    for (const id of borrados) {
      for (const clave of await cuotas.index('by-prestamoId').getAllKeys(id)) await cuotas.delete(clave);
      await prestamos.delete(id);
      await meta.delete(claveCuotas(id));
    }
    if (siguiente || anterior) {
      await meta.put({
        ...anterior,
        key: 'prestamos',
        lastSyncAt: siguiente?.desde ?? anterior?.lastSyncAt ?? new Date(0).toISOString(),
        cursorPrestamos: siguiente ?? anterior?.cursorPrestamos,
        recordCount: await prestamos.count(),
        parcial: true,
      });
    }
    await tx.done;
    return true;
  },

  async cuotasPendientes(): Promise<CuotasPendientes[]> {
    const db = await getOfflineDb();
    const filas = await db.getAll('sync-meta', IDBKeyRange.bound(
      PREFIJO_CUOTAS_PENDIENTES, PREFIJO_CUOTAS_PENDIENTES + '\uffff',
    ));
    return filas.flatMap(({ key, revisionCuotas }) => revisionCuotas
      ? [{ id: key.slice(PREFIJO_CUOTAS_PENDIENTES.length), revision: revisionCuotas }] : []);
  },

  async marcarRevisionesDeCuotas(identidad: IdentidadDescarga, revisiones: ReadonlyMap<string, string>): Promise<void> {
    const db = await getOfflineDb();
    const tx = db.transaction(['prestamos', 'sync-meta'], 'readwrite');
    const meta = tx.objectStore('sync-meta');
    if (!sigueElDueno(await meta.get(CLAVE_DUENO), identidad)) {
      await tx.done;
      return;
    }
    const prestamos = tx.objectStore('prestamos');
    let hayPendientes = false;
    for (const [id, huella] of revisiones) {
      const previo = await prestamos.get(id);
      if (!previo || previo.huellaCuotasServidor === huella) continue;
      await prestamos.put({ ...previo, huellaCuotasServidor: huella });
      await meta.put(nuevaRevisionCuotas(id, previo.marcaCuotasServidor ?? new Date(0).toISOString()));
      hayPendientes = true;
    }
    const anterior = await meta.get('prestamos');
    if (hayPendientes && anterior) await meta.put({ ...anterior, parcial: true });
    await tx.done;
  },

  async marcarAlcancePendiente(
    identidad: IdentidadDescarga, store: 'clientes' | 'prestamos', pendiente: boolean,
  ): Promise<void> {
    const db = await getOfflineDb();
    const tx = db.transaction('sync-meta', 'readwrite');
    const meta = await tx.store.get(store);
    if (meta && sigueElDueno(await tx.store.get(CLAVE_DUENO), identidad)) {
      await tx.store.put({
        ...meta,
        alcancePendiente: pendiente,
        parcial: store === 'clientes' ? Boolean(pendiente || meta.cursorClientes?.hasta) : (pendiente || meta.parcial),
      });
    }
    await tx.done;
  },

  async confirmarCuotasPendientes(
    identidad: IdentidadDescarga,
    pendiente: CuotasPendientes,
    filas: readonly OfflineCuota[],
  ): Promise<boolean> {
    const db = await getOfflineDb();
    const tx = db.transaction(['prestamos', 'cuotas', 'sync-meta'], 'readwrite');
    const meta = tx.objectStore('sync-meta');
    const clave = claveCuotas(pendiente.id);
    const actual = await meta.get(clave);
    const prestamo = await tx.objectStore('prestamos').get(pendiente.id);
    if (!prestamo || actual?.revisionCuotas !== pendiente.revision ||
      !sigueElDueno(await meta.get(CLAVE_DUENO), identidad)) {
      await tx.done;
      return false;
    }
    const cuotas = tx.objectStore('cuotas');
    for (const id of await cuotas.index('by-prestamoId').getAllKeys(pendiente.id)) await cuotas.delete(id);
    for (const fila of filas) await cuotas.put(fila);
    await meta.delete(clave);
    await tx.done;
    return true;
  },

  async terminarDescargaPrestamos(
    identidad: IdentidadDescarga,
    esperado: CursorCartera,
  ): Promise<void> {
    const db = await getOfflineDb();
    const tx = db.transaction('sync-meta', 'readwrite');
    const anterior = await tx.store.get('prestamos');
    const cursor = anterior?.cursorPrestamos;
    if (anterior && cursor?.desde === esperado.desde && cursor.id === esperado.id &&
      cursor.hasta === esperado.hasta && !cursor.hasta &&
      sigueElDueno(await tx.store.get(CLAVE_DUENO), identidad)) {
      const pendientes = await tx.store.count(IDBKeyRange.bound(
        PREFIJO_CUOTAS_PENDIENTES, PREFIJO_CUOTAS_PENDIENTES + '\uffff',
      ));
      await tx.store.put({ ...anterior, parcial: pendientes > 0 || Boolean(anterior.alcancePendiente) });
    }
    await tx.done;
  },

  /**
   * De quién es esta copia local, si alguien lo apuntó.
   *
   * Vive en `sync-meta` bajo una clave que no es el nombre de ningún almacén,
   * así que no choca con los cursores. `lastSyncAt` guarda cuándo se marcó,
   * que sirve para diagnosticar; el dato es `usuarioId`.
   */
  async getIdentidadDeLaCopia() {
    const db = await getOfflineDb();
    const fila = (await db.get('sync-meta', CLAVE_DUENO)) as
      | (SyncMeta & { usuarioId?: string; firmaAlcance?: string })
      | undefined;
    return { usuarioId: fila?.usuarioId ?? null, firmaAlcance: fila?.firmaAlcance };
  },

  async getDuenoDeLaCopia(): Promise<string | null> {
    return (await this.getIdentidadDeLaCopia()).usuarioId;
  },

  async copiaVisibleParaLaSesion(): Promise<boolean> {
    const identidad = await this.getIdentidadDeLaCopia();
    const usuario = getCachedSession()?.user;
    return Boolean(usuario && identidad.usuarioId === usuario.id &&
      identidad.firmaAlcance === firmaDelAlcance(usuario));
  },

  /** Apuntar de quién es la copia. */
  async setDuenoDeLaCopia(usuarioId: string, firmaAlcance: string): Promise<void> {
    const db = await getOfflineDb();
    await db.put('sync-meta', {
      key: CLAVE_DUENO,
      lastSyncAt: new Date().toISOString(),
      recordCount: 0,
      usuarioId,
      firmaAlcance,
    } as SyncMeta);
  },

  /**
   * ¿Hay datos del servidor guardados?
   *
   * Para distinguir un estreno de una copia vieja sin dueño: la segunda hay
   * que borrarla, porque no se sabe de quién es.
   */
  async hayDatosGuardados(): Promise<boolean> {
    const db = await getOfflineDb();
    const conteos = await Promise.all([
      db.count('clientes'),
      db.count('prestamos'),
      db.count('rutas'),
    ]);
    return conteos.some((n) => n > 0);
  },

  /**
   * Fija el cursor de sincronización de un store.
   *
   * Lo usa la descarga incremental para avanzar el cursor SOLO hasta el
   * `actualizadoEn` máximo de los registros realmente recibidos, en vez de
   * dejar el "ahora" que escribe saveManyConBorrados. Con "ahora", un registro
   * modificado durante la petición (entre el query del backend y la respuesta)
   * quedaba por debajo del cursor y se perdía para siempre. Con el máximo
   * recibido, ese registro sigue estando por encima y se recoge en el sync
   * siguiente.
   *
   * `count` es opcional: si no se pasa, se lee el conteo actual del store.
   */
  async setSyncMeta(store: StoreName, lastSyncAt: string): Promise<void> {
    const db = await getOfflineDb();
    const prev = await db.get('sync-meta', store);
    const count = await db.count(store);
    await db.put('sync-meta', {
      ...prev,
      key: store,
      lastSyncAt,
      recordCount: count,
    });
  },

  // Limpiar un store completo
  async clear(store: StoreName): Promise<void> {
    const db = await getOfflineDb();
    await db.clear(store);
  },

  /**
   * Borra la copia local de los datos del servidor (clientes, préstamos,
   * cuotas, rutas, productos, cajas, usuarios) y su metadata de sincronización.
   *
   * De la cola offline (`offline-queue`) NO borra las operaciones sin enviar:
   * ahí están los pagos, créditos y visitas hechos sin red, sellados con su
   * usuario, y `syncManager` solo envía las del usuario con sesión. Antes sí
   * vaciaba la cola entera y esas operaciones se perdían sin aviso, aunque los
   * dos llamadores esperan lo contrario: la purga tras cerrar sesión promete
   * conservarla, y "Limpiar caché local" promete una resincronización, que no
   * existe si se tiran operaciones sin enviar.
   *
   * Lo único que sí se retira de la cola es el historial YA `completed` —el de
   * esta cuenta y el de las anteriores—: son operaciones que el servidor ya
   * aceptó (`syncManager` las marca al recibir 2xx y las borra a los 3 s; solo
   * quedan si la app se cerró antes). `clearCompleted` limpia solo las de la
   * sesión actual y `countCompleted` las cuenta todas, así que al cambiar de
   * usuario se iban acumulando. Para vaciar la cola entera a propósito existe
   * `offlineQueue.clearAll()`.
   */
  async clearAll(): Promise<void> {
    const db = await getOfflineDb();
    const stores = ['clientes', 'prestamos', 'cuotas', 'rutas', 'productos', 'cajas', 'usuarios', 'sync-meta'] as const;
    const tx = db.transaction(stores, 'readwrite');
    await Promise.all(stores.map(store => tx.objectStore(store).clear()));
    await tx.done;

    // Paso aparte para la cola: se conserva TODO lo que no llegó al servidor
    // (pendiente, fallido o a medio enviar) y se descarta únicamente el
    // historial ya completado, que no aporta nada y no se puede perder.
    const txCola = db.transaction('offline-queue', 'readwrite');
    let cursor = await txCola.store.openCursor();
    let retiradas = 0;
    while (cursor) {
      if (cursor.value.status === 'completed') {
        await cursor.delete();
        retiradas++;
      }
      cursor = await cursor.continue();
    }
    await txCola.done;
    if (retiradas > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('offline-queue-changed'));
    }
  },

  // Contar registros
  async count(store: StoreName): Promise<number> {
    const db = await getOfflineDb();
    return db.count(store);
  },
};
