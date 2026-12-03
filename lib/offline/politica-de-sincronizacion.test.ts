import { bajaLaCopiaPesadaSola, porqueDeLaPolitica } from './politica-de-sincronizacion'

/**
 * Quién se baja la cartera entera al entrar, y quién no.
 *
 * Lo que estas pruebas protegen no es el ahorro: es que los tres roles que
 * trabajan sin señal NO pierdan la descarga automática. Un cobrador sin copia
 * local no puede cobrar en la calle, y ese fallo no se ve en la oficina.
 */

describe('política de sincronización por rol', () => {
  it('los tres roles que salen a cobrar la bajan solos', () => {
    // El supervisor y el coordinador también registran pagos en ruta, no son
    // roles de consulta: si se les quita, se quedan sin poder cobrar.
    for (const rol of ['COBRADOR', 'SUPERVISOR', 'COORDINADOR']) {
      expect(bajaLaCopiaPesadaSola(rol)).toBe(true)
    }
  })

  it('los roles de oficina no, y cada uno dice por qué', () => {
    for (const rol of ['ADMIN', 'SUPER_ADMINISTRADOR', 'CONTADOR', 'PUNTO_DE_VENTA']) {
      expect(bajaLaCopiaPesadaSola(rol)).toBe(false)
      expect(porqueDeLaPolitica(rol).length).toBeGreaterThan(20)
    }
  })

  it('un rol desconocido baja todo, no se queda sin datos', () => {
    /*
     * A propósito. Si mañana se agrega un rol y nadie toca la tabla, el error
     * debe ser «bajó más de lo necesario» y no «alguien se quedó sin datos en
     * la calle y nadie se enteró».
     */
    expect(bajaLaCopiaPesadaSola('ROL_QUE_NO_EXISTE')).toBe(true)
    expect(bajaLaCopiaPesadaSola(undefined)).toBe(true)
    expect(bajaLaCopiaPesadaSola(null)).toBe(true)
    expect(bajaLaCopiaPesadaSola('')).toBe(true)
  })

  it('no distingue mayúsculas: el rol llega como lo mande el backend', () => {
    expect(bajaLaCopiaPesadaSola('cobrador')).toBe(true)
    expect(bajaLaCopiaPesadaSola('Admin')).toBe(false)
  })

  it('los siete roles del sistema están decididos', () => {
    /*
     * El piso de la tabla. Sin esto, un rol que falte se comportaría como
     * «desconocido» —bajando todo— sin que ninguna prueba lo dijera, y la
     * política quedaría a medias sin avisar.
     */
    const losSiete = [
      'COBRADOR',
      'SUPERVISOR',
      'COORDINADOR',
      'ADMIN',
      'SUPER_ADMINISTRADOR',
      'CONTADOR',
      'PUNTO_DE_VENTA',
    ]
    for (const rol of losSiete) {
      expect(porqueDeLaPolitica(rol)).not.toBe('')
    }
  })
})
