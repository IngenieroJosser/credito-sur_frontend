import {
  describirArticuloDelCredito,
  tituloDelCredito,
} from '@/lib/prestamos/articulo-del-credito';

/*
 * El caso que origino esto: el expediente de un TELEVISOR KALLEY 40" GOOGLE
 * importado desde cartera vieja. El credito no cuelga de `Producto` sino de
 * `ArticuloHistorico`, y tres de las cinco pantallas caian en `tipoPrestamo`,
 * asi que la cabecera decia "ARTICULO".
 */
describe('el articulo del credito se nombra, no se codifica', () => {
  it('nombra el producto vivo del catalogo con su codigo comercial', () => {
    const articulo = describirArticuloDelCredito({
      producto: { nombre: 'TELEVISOR KALLEY 40" GOOGLE', codigo: '152' },
    });

    expect(articulo).toEqual({
      nombre: 'TELEVISOR KALLEY 40" GOOGLE',
      codigo: '152',
    });
    expect(tituloDelCredito(true, articulo)).toBe(
      'Crédito de Artículo — TELEVISOR KALLEY 40" GOOGLE',
    );
  });

  it('usa el nombre historico cuando el articulo ya no esta en inventario', () => {
    const articulo = describirArticuloDelCredito({
      articuloHistorico: {
        referencia: 'IMP-11811948-1',
        codigoOrigen: '152',
        descripcion: 'TELEVISOR KALLEY 40" GOOGLE',
      },
    });

    expect(articulo.nombre).toBe('TELEVISOR KALLEY 40" GOOGLE');
    expect(articulo.codigo).toBe('152');
  });

  it('no ensena la referencia de importacion como si fuera el articulo', () => {
    const articulo = describirArticuloDelCredito({
      articuloHistorico: { referencia: 'IMP-11811948-1', codigoOrigen: null, descripcion: null },
    });

    expect(articulo.nombre).toBeNull();
    expect(tituloDelCredito(true, articulo)).toBe('Crédito de Artículo');
  });

  it('descarta el tipo de credito colado como nombre del articulo', () => {
    for (const colado of ['ARTICULO', 'Articulo', 'EFECTIVO', 'Prestamo Personal', 'Error']) {
      expect(describirArticuloDelCredito({ producto: colado }).nombre).toBeNull();
    }
  });

  it('descarta un id tecnico colado como nombre', () => {
    const articulo = describirArticuloDelCredito({
      producto: '9647eeab-973c-40ca-b574-99ef2e937ac0',
    });

    expect(articulo.nombre).toBeNull();
  });

  it('prefiere el catalogo vivo sobre el nombre historico', () => {
    const articulo = describirArticuloDelCredito({
      producto: { nombre: 'TELEVISOR KALLEY 40 GOOGLE (2026)', codigo: 'TV-152' },
      articuloHistorico: { referencia: 'IMP-1', codigoOrigen: '152', descripcion: 'TELEVISOR VIEJO' },
    });

    expect(articulo.nombre).toBe('TELEVISOR KALLEY 40 GOOGLE (2026)');
    expect(articulo.codigo).toBe('TV-152');
  });

  it('un prestamo de efectivo no gana cola de articulo', () => {
    const articulo = describirArticuloDelCredito({ producto: 'TELEVISOR' });

    expect(tituloDelCredito(false, articulo)).toBe('Préstamo de Efectivo');
  });

  it('acepta un codigo numerico sin convertirlo en cero', () => {
    expect(describirArticuloDelCredito({ productoCodigo: '0152' }).codigo).toBe('0152');
    expect(describirArticuloDelCredito({ productoCodigo: '   ' }).codigo).toBeNull();
  });
});
