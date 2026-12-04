export interface CursorCartera {
  desde: string
  id: string
  hasta?: string
}

const SOLAPAMIENTO_MS = 60_000

export function abrirVentana(guardado?: CursorCartera): CursorCartera {
  if (guardado?.hasta) return guardado
  return {
    desde: new Date(guardado ? Math.max(0, Date.parse(guardado.desde) - SOLAPAMIENTO_MS) : 0).toISOString(),
    id: '',
  }
}

type FilaDelta = { id?: string | null; actualizadoEn?: string | null }

export function avanzarVentana(cursor: CursorCartera, hasta: string, filas: FilaDelta[], limite: number): CursorCartera {
  const fin = Date.parse(hasta)
  const inicio = Date.parse(cursor.desde)
  if (!Number.isFinite(fin) || fin < inicio || (cursor.hasta && cursor.hasta !== hasta) || filas.length > limite) {
    throw new Error('Ventana de sincronizacion no valida')
  }
  const ids = new Set<string>()
  let anterior = inicio
  for (const fila of filas) {
    const marca = Date.parse(fila?.actualizadoEn ?? '')
    if (!fila?.id || !Number.isFinite(marca) || marca < anterior || marca > fin ||
      (marca === inicio && fila.id === cursor.id) || ids.has(fila.id)) {
      throw new Error('Pagina de sincronizacion no valida')
    }
    anterior = marca
    ids.add(fila.id)
  }
  const ultima = filas.at(-1)
  return filas.length === limite && ultima?.id && ultima.actualizadoEn
    ? { desde: ultima.actualizadoEn, id: ultima.id, hasta }
    : { desde: hasta, id: '' }
}

export function idsReconciliables(respuesta: { ids?: unknown; total?: unknown } | null): Set<string> | null {
  const ids = respuesta?.ids
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id) ||
    respuesta?.total !== ids.length || new Set(ids).size !== ids.length) return null
  return new Set(ids)
}
