import type { OfflineQueueItem } from '@/lib/offline/offlineDb'

/**
 * La purga de la copia local no puede tirar una operación sin enviar.
 *
 * ── El hallazgo (A.14) ──────────────────────────────────────────────────────
 *
 * `offlineStore.clearAll()` borra la copia de datos del servidor cuando cambia
 * la cuenta o vence la purga diferida del cierre de sesión. Lo que NO puede
 * borrar es la cola offline (`offline-queue`): ahí van los pagos, créditos y
 * visitas hechos sin red, sellados con su usuario, a la espera de subir. Tirar
 * uno de esos es perder dinero registrado.
 *
 * Lo único que sí sobra en la cola es el historial YA `completed`: operaciones
 * que el servidor aceptó, que `syncManager` borra a los 3 s y que solo quedan
 * si la app se cerró antes. `clearCompleted` limpia solo las de la sesión
 * actual y `countCompleted` las cuenta TODAS, así que al cambiar de usuario se
 * iban acumulando. La purga ahora retira solo esas.
 *
 * IndexedDB no existe en jsdom, así que se dobla `openDB` de `idb` con un
 * almacén en memoria que implementa lo que `clearAll` usa: `clear()` y un
 * cursor que borra.
 */

import { openDB } from 'idb'
import { offlineStore } from '@/lib/offline/offlineDb'

jest.mock('idb', () => ({ openDB: jest.fn() }))

type Valor = Record<string, unknown>

interface CursorFalso {
  value: Valor
  delete: () => Promise<void>
  continue: () => Promise<CursorFalso | null>
}

/** Un almacén en memoria con lo mínimo que usa `clearAll`. */
class AlmacenFalso {
  filas = new Map<string, unknown>()

  constructor(private readonly keyPath: string) {}

  async clear(): Promise<void> {
    this.filas.clear()
  }

  async openCursor(): Promise<CursorFalso | null> {
    // Foto de los valores al abrir el cursor, como hace IndexedDB. Los borrados
    // van por clave, así que quitar uno no descuadra el recorrido.
    const valores = [...this.filas.values()]
    let i = 0
    const siguiente = (): CursorFalso | null => {
      if (i >= valores.length) return null
      const valor = valores[i++] as Valor
      return {
        value: valor,
        delete: async () => {
          this.filas.delete(String(valor[this.keyPath]))
        },
        continue: async () => siguiente(),
      }
    }
    return siguiente()
  }
}

const almacenes: Record<string, AlmacenFalso> = {
  clientes: new AlmacenFalso('id'),
  prestamos: new AlmacenFalso('id'),
  cuotas: new AlmacenFalso('id'),
  rutas: new AlmacenFalso('id'),
  productos: new AlmacenFalso('id'),
  cajas: new AlmacenFalso('id'),
  usuarios: new AlmacenFalso('id'),
  'sync-meta': new AlmacenFalso('key'),
  'offline-queue': new AlmacenFalso('id'),
}

const dbFalsa = {
  transaction(nombres: string | string[]) {
    const lista = Array.isArray(nombres) ? nombres : [nombres]
    return {
      objectStore: (nombre: string) => {
        const a = almacenes[nombre]
        if (!a) throw new Error(`almacén inexistente: ${nombre}`)
        return a
      },
      store: almacenes[lista[0]],
      done: Promise.resolve(),
    }
  },
}

;(openDB as unknown as jest.Mock).mockResolvedValue(dbFalsa)

function enCola(extra: Partial<OfflineQueueItem>): OfflineQueueItem {
  return {
    id: 'op',
    type: 'pago',
    endpoint: '/payments',
    method: 'POST',
    data: {},
    description: 'pago',
    createdAt: '2026-12-20T10:00:00-05:00',
    status: 'pending',
    retries: 0,
    priority: 'high',
    userId: 'cobrador-a',
    ...extra,
  }
}

describe('la purga de la copia local conserva lo que no ha llegado al servidor', () => {
  beforeEach(() => {
    for (const almacen of Object.values(almacenes)) almacen.filas.clear()

    // Algo de la copia del servidor, para comprobar que sí se borra.
    almacenes.clientes.filas.set('cli-1', { id: 'cli-1' })
    almacenes.rutas.filas.set('ruta-1', { id: 'ruta-1' })
    almacenes['sync-meta'].filas.set('__sync__', { key: '__sync__' })

    // La cola con las cuatro combinaciones que importan.
    almacenes['offline-queue'].filas.set(
      'a-pend',
      enCola({ id: 'a-pend', status: 'pending', userId: 'cobrador-a' }),
    )
    almacenes['offline-queue'].filas.set(
      'a-comp',
      enCola({ id: 'a-comp', status: 'completed', userId: 'cobrador-a' }),
    )
    almacenes['offline-queue'].filas.set(
      'b-fail',
      enCola({ id: 'b-fail', status: 'failed', userId: 'cobrador-b' }),
    )
    almacenes['offline-queue'].filas.set(
      'b-comp',
      enCola({ id: 'b-comp', status: 'completed', userId: 'cobrador-b' }),
    )
  })

  it('borra la copia de datos del servidor', async () => {
    await offlineStore.clearAll()

    expect(almacenes.clientes.filas.size).toBe(0)
    expect(almacenes.rutas.filas.size).toBe(0)
    expect(almacenes['sync-meta'].filas.size).toBe(0)
  })

  it('deja intactas las operaciones sin enviar, de esta cuenta y de la otra', async () => {
    await offlineStore.clearAll()

    expect([...almacenes['offline-queue'].filas.keys()].sort()).toEqual([
      'a-pend',
      'b-fail',
    ])
  })

  it('retira solo el historial ya completado', async () => {
    await offlineStore.clearAll()

    expect(almacenes['offline-queue'].filas.has('a-comp')).toBe(false)
    expect(almacenes['offline-queue'].filas.has('b-comp')).toBe(false)
  })
})
