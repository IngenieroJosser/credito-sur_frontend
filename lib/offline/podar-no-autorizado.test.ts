import { podarLoNoAutorizado } from './podar-no-autorizado'

/**
 * El cliente reasignado tiene que SALIR del teléfono.
 *
 * El delta no sabe comunicarlo: un cliente que cambia de ruta no cambió ni se
 * borró, simplemente dejó de estar en el alcance del cobrador anterior, así
 * que no vuelve a aparecer en ninguna respuesta y su copia local sobrevive
 * para siempre. Estas pruebas fijan las dos mitades del arreglo: que se borre
 * lo que ya no corresponde, y —más importante— que NO se borre nada cuando la
 * orden no es de fiar.
 */

function deps(over: Partial<Parameters<typeof podarLoNoAutorizado>[0]> = {}) {
  const borrados: Record<string, string[]> = {}
  const base = {
    pedirIds: async () => ({ ids: ['c1'], total: 1, generadoEn: 'x' }),
    idsLocales: async () => ['c1', 'c2', 'c3'],
    prestamosLocales: async () => [
      { id: 'p1', clienteId: 'c1' },
      { id: 'p2', clienteId: 'c2' },
      { id: 'p3', clienteId: 'c3' },
      { id: 'p4', clienteId: null },
    ],
    borrar: async (store: 'clientes' | 'prestamos', ids: string[]) => {
      borrados[store] = [...(borrados[store] ?? []), ...ids]
    },
    ...over,
  }
  return { base, borrados }
}

describe('podar lo que dejó de estar autorizado', () => {
  it('borra los clientes que ya no corresponden y sus créditos', async () => {
    const { base, borrados } = deps()

    const r = await podarLoNoAutorizado(base)

    expect(r.podados).toBe(2)
    expect(borrados.clientes.sort()).toEqual(['c2', 'c3'])
    expect(borrados.prestamos.sort()).toEqual(['p2', 'p3'])
  })

  it('no toca el crédito del cliente que SÍ sigue autorizado', async () => {
    const { base, borrados } = deps()

    await podarLoNoAutorizado(base)

    expect(borrados.prestamos).not.toContain('p1')
    // Ni el crédito sin cliente: sin saber de quién es, borrarlo sería
    // decidir por suposición.
    expect(borrados.prestamos).not.toContain('p4')
  })

  it('quita el crédito revocado aunque la descarga parcial ya no tenga su cliente', async () => {
    const { base, borrados } = deps({ idsLocales: async () => ['c1'] })
    const r = await podarLoNoAutorizado(base)
    expect(r.podados).toBe(0)
    expect(borrados.prestamos).toEqual(['p2', 'p3'])
  })

  it('si no se pudo pedir la lista, no se borra a ciegas', async () => {
    const { base, borrados } = deps({ pedirIds: async () => null })

    const r = await podarLoNoAutorizado(base)

    expect(r.podados).toBe(0)
    expect(borrados.clientes).toBeUndefined()
  })

  it('una respuesta estropeada no borra nada', async () => {
    const { base, borrados } = deps({
      pedirIds: async () => ({ total: 3 }) as { total: number },
    })

    const r = await podarLoNoAutorizado(base)

    expect(r.motivo).toContain('lista de ids')
    expect(borrados.clientes).toBeUndefined()
  })

  it('un total que no cuadra con los ids tampoco', async () => {
    /*
     * La señal de una respuesta truncada por el camino: llegaron 1 id pero el
     * servidor decía 900. Borrar con eso vaciaría el teléfono.
     */
    const { base, borrados } = deps({
      pedirIds: async () => ({ ids: ['c1'], total: 900 }),
    })

    const r = await podarLoNoAutorizado(base)

    expect(r.motivo).toContain('no cuadra')
    expect(borrados.clientes).toBeUndefined()
  })

  it('una lista VACÍA sí es una orden válida: a quien le quitaron la ruta no le toca nada', async () => {
    const { base, borrados } = deps({
      pedirIds: async () => ({ ids: [], total: 0 }),
    })

    const r = await podarLoNoAutorizado(base)

    expect(r.podados).toBe(3)
    expect(borrados.clientes.sort()).toEqual(['c1', 'c2', 'c3'])
  })

  it('sin nada que sobrar no escribe en la base local', async () => {
    const { base, borrados } = deps({
      pedirIds: async () => ({ ids: ['c1', 'c2', 'c3'], total: 3 }),
    })

    const r = await podarLoNoAutorizado(base)

    expect(r.podados).toBe(0)
    expect(r.motivo).toBeUndefined()
    expect(borrados).toEqual({})
  })

  it('los ids que no son cadenas se rechazan en vez de interpretarse', async () => {
    const { base, borrados } = deps({
      pedirIds: async () => ({ ids: ['c1', 42] as unknown[], total: 2 }),
    })

    const r = await podarLoNoAutorizado(base)

    expect(r.motivo).toContain('lista de ids')
    expect(borrados.clientes).toBeUndefined()
  })

  it('no borra con una lista que no acredita su totalidad', async () => {
    const { base, borrados } = deps({ pedirIds: async () => ({ ids: [] }) })
    expect((await podarLoNoAutorizado(base)).motivo).toContain('no cuadra')
    expect(borrados).toEqual({})
  })
})
