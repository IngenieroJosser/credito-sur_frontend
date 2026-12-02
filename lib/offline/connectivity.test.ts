/**
 * El ping de conectividad no se pregunta tres veces.
 *
 * ── Lo medido ─────────────────────────────────────────────────────────────
 *
 * Con Playwright sobre un `build` de producción, contando las peticiones de la
 * pantalla de inicio de los SIETE roles: `GET /health` salía 3 veces en cada
 * uno. Siempre tres, en los siete. La caché de 10 segundos existía, pero
 * marcaba `lastCheckAt` DESPUÉS del `await`, así que tres componentes que
 * montan en el mismo tick veían las tres la caché vencida.
 *
 * El límite del backend es de 300 peticiones por minuto y POR IP, que en una
 * oficina es la IP de todos.
 */

const mockFetch = jest.fn()

describe('checkRealConnectivity', () => {
  let connectivity: typeof import('./connectivity')

  beforeEach(async () => {
    jest.resetModules()
    mockFetch.mockReset()
    mockFetch.mockResolvedValue({ ok: true })
    global.fetch = mockFetch as unknown as typeof fetch
    Object.defineProperty(globalThis.navigator, 'onLine', {
      value: true,
      configurable: true,
    })
    connectivity = await import('./connectivity')
  })

  it('tres llamadas en el mismo tick hacen UN solo fetch', async () => {
    /*
     * La comprobación del defecto. Sin promesa compartida esto da 3.
     */
    const [a, b, c] = await Promise.all([
      connectivity.checkRealConnectivity(),
      connectivity.checkRealConnectivity(),
      connectivity.checkRealConnectivity(),
    ])

    expect(mockFetch).toHaveBeenCalledTimes(1)
    // Y las tres reciben la misma respuesta, que es lo que la hace válida.
    expect([a, b, c]).toEqual([true, true, true])
  })

  it('la respuesta compartida es la de verdad, no un valor por defecto', async () => {
    mockFetch.mockResolvedValue({ ok: false })

    const resultados = await Promise.all([
      connectivity.checkRealConnectivity(),
      connectivity.checkRealConnectivity(),
    ])

    expect(resultados).toEqual([false, false])
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('un fallo de red se comparte como «sin conexion», no revienta', async () => {
    mockFetch.mockRejectedValue(new Error('ERR_INTERNET_DISCONNECTED'))

    const resultados = await Promise.all([
      connectivity.checkRealConnectivity(),
      connectivity.checkRealConnectivity(),
    ])

    expect(resultados).toEqual([false, false])
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('despues de contestar, la cache de 10 s sigue valiendo', async () => {
    await connectivity.checkRealConnectivity()
    await connectivity.checkRealConnectivity()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('el ping en vuelo NO deja clavada la puerta', async () => {
    /*
     * Al revés: si la promesa compartida no se soltara al terminar, el primer
     * resultado quedaría congelado para siempre. Aquí se invalida la caché a
     * mano y tiene que volver a preguntar.
     */
    await connectivity.checkRealConnectivity()
    mockFetch.mockResolvedValue({ ok: false })
    const despues = await connectivity.checkRealConnectivityForce()

    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(despues).toBe(false)
  })

  it('forzar durante un ping en vuelo pregunta de nuevo', async () => {
    /*
     * Quien fuerza al reconectar quiere una respuesta nueva: la del ping que
     * empezó cuando no había red no le sirve.
     */
    const enVuelo = connectivity.checkRealConnectivity()
    const forzado = connectivity.checkRealConnectivityForce()
    await Promise.all([enVuelo, forzado])

    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('sin red declarada por el navegador no se pide nada', async () => {
    Object.defineProperty(globalThis.navigator, 'onLine', {
      value: false,
      configurable: true,
    })

    await expect(connectivity.checkRealConnectivity()).resolves.toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
