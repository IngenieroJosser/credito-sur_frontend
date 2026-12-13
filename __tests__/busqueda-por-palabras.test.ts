import {
  coincideConBusqueda,
  normalizarBusqueda,
  tokensDeBusqueda,
} from '@/lib/busqueda-por-palabras'

/**
 * La regla de búsqueda del sistema, ahora también en los filtros locales:
 * cada palabra debe aparecer en al menos un campo (AND entre palabras, OR
 * entre campos), sin distinguir mayúsculas y tolerante a tildes.
 */
describe('búsqueda por palabras — filtros locales', () => {
  describe('normalizarBusqueda', () => {
    it('baja a minúsculas, quita tildes y colapsa espacios', () => {
      expect(normalizarBusqueda('  Jesús   Yair  ')).toBe('jesus yair')
      expect(normalizarBusqueda('María José Ñuñez')).toBe('maria jose nunez')
      expect(normalizarBusqueda('PINGÜINO')).toBe('pinguino')
    })
  })

  describe('tokensDeBusqueda', () => {
    it('parte por espacios y descarta vacíos', () => {
      expect(tokensDeBusqueda('  Rivas   Jesús ')).toEqual(['rivas', 'jesus'])
      expect(tokensDeBusqueda('   ')).toEqual([])
      expect(tokensDeBusqueda('')).toEqual([])
    })
  })

  describe('coincideConBusqueda', () => {
    const cliente = {
      nombres: 'Jesús Yair',
      apellidos: 'Rivas Palacios',
      dni: '1020304050',
    }

    it('una palabra encuentra en cualquier campo', () => {
      expect(coincideConBusqueda([cliente.nombres, cliente.apellidos], 'rivas')).toBe(true)
      expect(coincideConBusqueda([cliente.dni], '10203')).toBe(true)
      expect(coincideConBusqueda([cliente.nombres], 'perez')).toBe(false)
    })

    it('el orden de las palabras no importa', () => {
      expect(
        coincideConBusqueda([cliente.nombres, cliente.apellidos], 'Rivas Jesús'),
      ).toBe(true)
      expect(
        coincideConBusqueda([cliente.nombres, cliente.apellidos], 'Palacios Yair'),
      ).toBe(true)
    })

    it('todas las palabras deben coincidir con algún campo', () => {
      expect(
        coincideConBusqueda([cliente.nombres, cliente.apellidos], 'jesus palacios'),
      ).toBe(true)
      // "Rivas" está, "Gómez" no: no devuelve resultados irrelevantes.
      expect(
        coincideConBusqueda([cliente.nombres, cliente.apellidos], 'rivas gomez'),
      ).toBe(false)
    })

    it('tolera tildes en las palabras buscadas y en los datos', () => {
      expect(coincideConBusqueda([cliente.nombres], 'jesus')).toBe(true)
      expect(coincideConBusqueda([cliente.nombres], 'Jesús')).toBe(true)
      expect(coincideConBusqueda(['María Fernanda'], 'maria')).toBe(true)
      expect(coincideConBusqueda(['Nuñez'], 'nunez')).toBe(true)
      expect(coincideConBusqueda(['Pingüino'], 'pinguino')).toBe(true)
    })

    it('búsqueda parcial dentro de un campo', () => {
      expect(coincideConBusqueda([cliente.apellidos], 'palac')).toBe(true)
      expect(coincideConBusqueda([cliente.dni], '0304')).toBe(true)
    })

    it('término vacío o solo espacios coincide con todo', () => {
      expect(coincideConBusqueda([cliente.nombres], '')).toBe(true)
      expect(coincideConBusqueda([cliente.nombres], '   ')).toBe(true)
    })

    it('campos nulos o numéricos no rompen', () => {
      expect(coincideConBusqueda([null, undefined, 10203, 'Rivas'], 'rivas 10203')).toBe(true)
      expect(coincideConBusqueda([null, undefined], 'rivas')).toBe(false)
    })
  })
})
