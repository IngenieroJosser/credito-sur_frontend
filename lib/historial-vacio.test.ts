import { mensajeDeHistorialVacio } from './historial-vacio';

/**
 * Un historial vacío tiene que decir POR QUÉ está vacío.
 *
 * El caso que lo originó: el modal de «Historial de Ingresos» salía en blanco
 * mientras el de Egresos mostraba sus filas, y las dos situaciones posibles
 * —no hubo ingresos, o llegaron y el filtro los descartó— daban exactamente
 * el mismo texto. La segunda es un defecto y el aviso la escondía.
 */
describe('el aviso de historial vacío', () => {
  it('cuando no llegó nada, dice que el rango está vacío', () => {
    const aviso = mensajeDeHistorialVacio({
      recibidos: 0,
      detalleTipo: 'INGRESOS',
    });

    expect(aviso).toBe('No hay ingresos contables en el rango.');
    // Y no insinúa un problema donde no lo hay.
    expect(aviso).not.toMatch(/clasificad|descart/);
  });

  it('cuando llegaron movimientos y ninguno se muestra, lo dice con el número', () => {
    const aviso = mensajeDeHistorialVacio({
      recibidos: 199,
      detalleTipo: 'INGRESOS',
    });

    /*
     * Lo que importa de este texto: el 199. Es la diferencia entre «hoy no
     * se cobró nada» y «llegaron 199 asientos y la vista los tiró».
     */
    expect(aviso).toContain('199');
    expect(aviso).toContain('ingreso contable');
    // Y nombra la regla, para saber dónde mirar.
    expect(aviso).toContain('3.x');
  });

  it('distingue el singular', () => {
    expect(mensajeDeHistorialVacio({ recibidos: 1, detalleTipo: 'EGRESOS' }))
      .toContain('Llegó 1 movimiento');
  });

  it('dentro de una caja el filtro es el signo, no la cuenta', () => {
    expect(
      mensajeDeHistorialVacio({
        recibidos: 40,
        detalleTipo: 'CAJA_TODOS',
        movimientosDeCaja: true,
        detalleCajaFocus: 'RECAUDO',
      }),
    ).toBe('No hay entradas de caja en el rango.');

    expect(
      mensajeDeHistorialVacio({
        recibidos: 40,
        detalleTipo: 'CAJA_TODOS',
        movimientosDeCaja: true,
        detalleCajaFocus: 'GASTOS',
      }),
    ).toBe('No hay salidas de caja en el rango.');
  });

  it('un historial sin regla propia no se queda sin aviso', () => {
    const aviso = mensajeDeHistorialVacio({
      recibidos: 5,
      detalleTipo: 'CAJA_TODOS',
    });

    expect(aviso).toContain('5');
    expect(aviso.length).toBeGreaterThan(20);
  });

  it('nunca devuelve una cadena vacía', () => {
    /*
     * El piso: este helper alimenta el único texto que ve quien abre un modal
     * vacío. Si devolviera '' para alguna combinación, la pantalla volvería a
     * quedarse muda, que es justo lo que se vino a arreglar.
     */
    const tipos = [
      undefined,
      null,
      '',
      'INGRESOS',
      'EGRESOS',
      'CUOTAS_INICIALES',
      'UTILIDAD',
      'CIERRES',
      'CIERRES_RUTA',
      'CAJA_TODOS',
      'ALGO_QUE_NO_EXISTE',
    ];
    for (const detalleTipo of tipos) {
      for (const recibidos of [0, 1, 7]) {
        for (const movimientosDeCaja of [false, true]) {
          for (const detalleCajaFocus of [
            null,
            'RECAUDO' as const,
            'GASTOS' as const,
          ]) {
            const aviso = mensajeDeHistorialVacio({
              recibidos,
              detalleTipo,
              movimientosDeCaja,
              detalleCajaFocus,
            });
            expect(aviso.trim().length).toBeGreaterThan(10);
            expect(aviso).toMatch(/\.$/);
          }
        }
      }
    }
  });
});
