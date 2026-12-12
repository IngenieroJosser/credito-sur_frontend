import {
  anchoDeBarraDeEficiencia,
  EFICIENCIA_SIN_META,
  nivelDeEficiencia,
  textoDeEficiencia,
} from '@/lib/eficiencia-de-recaudo'

describe('como se escribe la eficiencia', () => {
  it('un decimal, con coma, y entero cuando no hay decimales', () => {
    expect(textoDeEficiencia(13.698630136986301)).toBe('13,7%')
    expect(textoDeEficiencia(100)).toBe('100%')
    expect(textoDeEficiencia(0)).toBe('0%')
    expect(textoDeEficiencia(13.6986)).toBe('13,7%')
  })

  it('no recorta al 100 %: recaudar mas que la meta se dice', () => {
    expect(textoDeEficiencia(150)).toBe('150%')
    expect(textoDeEficiencia(1240.5)).toBe('1240,5%')
  })

  it('sin meta no escribe un cero que miente', () => {
    expect(textoDeEficiencia(null)).toBe(EFICIENCIA_SIN_META)
    expect(textoDeEficiencia(undefined)).toBe(EFICIENCIA_SIN_META)
    expect(textoDeEficiencia(Number.NaN)).toBe(EFICIENCIA_SIN_META)
    expect(textoDeEficiencia(Number.POSITIVE_INFINITY)).toBe(EFICIENCIA_SIN_META)
    expect(textoDeEficiencia(null)).not.toContain('0')
  })
})

describe('el nivel, con los cortes de las pantallas de reporte', () => {
  it('80 y 60 son los limites, y no son los de RutaStatsCards', () => {
    expect(nivelDeEficiencia(80)).toBe('buena')
    expect(nivelDeEficiencia(79.9)).toBe('regular')
    expect(nivelDeEficiencia(60)).toBe('regular')
    expect(nivelDeEficiencia(59.9)).toBe('baja')
    expect(nivelDeEficiencia(0)).toBe('baja')
  })

  it('sin meta es su propio nivel, no «baja»', () => {
    expect(nivelDeEficiencia(null)).toBe('sin-meta')
  })
})

describe('la barra si se recorta, y solo la barra', () => {
  it('nunca se sale del carril', () => {
    expect(anchoDeBarraDeEficiencia(150)).toBe(100)
    expect(anchoDeBarraDeEficiencia(-5)).toBe(0)
    expect(anchoDeBarraDeEficiencia(13.6986)).toBeCloseTo(13.6986, 4)
  })

  it('sin meta la barra esta vacia, no llena', () => {
    expect(anchoDeBarraDeEficiencia(null)).toBe(0)
  })

  it('el numero y la barra pueden discrepar, y es a proposito', () => {
    expect(textoDeEficiencia(150)).toBe('150%')
    expect(anchoDeBarraDeEficiencia(150)).toBe(100)
  })
})
