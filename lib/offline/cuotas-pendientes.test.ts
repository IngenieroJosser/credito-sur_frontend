import { descargarCuotasPendientes, type CuotasPendientes } from './cuotas-pendientes'

it.each([1007, 8101])('procesa %i creditos en lotes, sin repetir una revision', async (cantidad) => {
  const registros = Array.from({ length: cantidad }, (_, i) => ({
    id: String(i), revision: 'r1',
  }))
  const pedir = jest.fn(async (ids: string[]) => Object.fromEntries(ids.map(id => [id, []])))
  const confirmar = jest.fn(async () => true)
  const resultado = await descargarCuotasPendientes(
    [...registros, ...registros.slice(0, 693)], pedir, confirmar,
  )
  expect(pedir).toHaveBeenCalledTimes(Math.ceil(cantidad / 100))
  expect(pedir.mock.calls.flatMap(([ids]) => ids)).toHaveLength(cantidad)
  expect(resultado).toEqual({ confirmados: cantidad, cuotas: 0 })
})

it('deja sin confirmar los fallos, las respuestas omitidas y una revision superada', async () => {
  const a = { id: 'a', revision: '1' }
  const b = { id: 'b', revision: '1' }
  const c = { id: 'c', revision: '1' }
  const pendientes = new Map<string, CuotasPendientes>([[a.id, a], [b.id, b], [c.id, c]])
  const confirmar = jest.fn(async (entrada: CuotasPendientes) => {
    if (pendientes.get(entrada.id)?.revision !== entrada.revision) return false
    pendientes.delete(entrada.id)
    return true
  })
  await expect(descargarCuotasPendientes([...pendientes.values()], async () => {
    throw new Error('sin red')
  }, confirmar)).rejects.toThrow('sin red')
  expect(pendientes.size).toBe(3)
  await descargarCuotasPendientes([...pendientes.values()], async () => {
    pendientes.set(b.id, { ...b, revision: '2' })
    return { a: [], b: [] }
  }, confirmar)
  expect([...pendientes.values()]).toEqual([{ ...b, revision: '2' }, c])
  await descargarCuotasPendientes([...pendientes.values()], async () => ({ b: [], c: [] }), confirmar)
  expect(pendientes.size).toBe(0)
})
