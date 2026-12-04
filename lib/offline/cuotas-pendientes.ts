export const CUOTAS_POR_LOTE = 100

export interface CuotasPendientes {
  id: string
  revision: string
}

export async function descargarCuotasPendientes<T>(
  pendientes: readonly CuotasPendientes[],
  pedir: (ids: string[]) => Promise<Record<string, T[]>>,
  confirmar: (pendiente: CuotasPendientes, cuotas: T[]) => Promise<boolean>,
) {
  const unicos = [...new Map(pendientes.map(p => [p.id, p])).values()]
  let confirmados = 0
  let cuotas = 0
  for (let i = 0; i < unicos.length; i += CUOTAS_POR_LOTE) {
    const lote = unicos.slice(i, i + CUOTAS_POR_LOTE)
    const respuesta = await pedir(lote.map(p => p.id))
    for (const pendiente of lote) {
      const filas = respuesta?.[pendiente.id]
      if (!Array.isArray(filas)) continue
      if (await confirmar(pendiente, filas)) {
        confirmados++
        cuotas += filas.length
      }
    }
  }
  return { confirmados, cuotas }
}
