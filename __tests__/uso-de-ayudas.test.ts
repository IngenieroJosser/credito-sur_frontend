import { registrarUsoDeAyuda, leerUsoDeAyudas } from '@/lib/ayudas/uso-de-ayudas'

/**
 * El contador de uso de las ayudas contextuales.
 *
 * Es la única forma de saber qué `?` se abren de verdad y cuáles nadie
 * necesita — el diccionario cubre 36 conceptos y «estar puesto» no es «ser
 * leído». Si esto se rompe en silencio, la medición miente sin avisar.
 */
describe('uso de las ayudas contextuales', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('cuenta cada apertura por clave y la ordena de mayor a menor', () => {
    registrarUsoDeAyuda('saldoPendiente')
    registrarUsoDeAyuda('saldoPendiente')
    registrarUsoDeAyuda('interesPorMora')
    registrarUsoDeAyuda('texto')

    expect(leerUsoDeAyudas()).toEqual([
      { clave: 'saldoPendiente', usos: 2 },
      { clave: 'interesPorMora', usos: 1 },
      { clave: 'texto', usos: 1 },
    ])
  })

  it('sin aperturas no hay nada que leer', () => {
    expect(leerUsoDeAyudas()).toEqual([])
  })

  it('un storage corrupto no rompe la lectura ni la escritura', () => {
    localStorage.setItem('credisur.uso-ayudas.v1', '{roto')
    expect(leerUsoDeAyudas()).toEqual([])
    expect(() => registrarUsoDeAyuda('saldoPendiente')).not.toThrow()
    // Y el contador vuelve a funcionar desde cero.
    expect(leerUsoDeAyudas()).toEqual([{ clave: 'saldoPendiente', usos: 1 }])
  })
})
