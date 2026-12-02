import {
  estadoDeLosIndicadores,
  sePuedenMostrarComoGlobales,
} from './estado-de-los-indicadores'

/**
 * Las cifras globales guardadas no se presentan como las de ahora.
 *
 * ── El caso que importa ───────────────────────────────────────────────────
 *
 * Las tarjetas muestran cifras GLOBALES que el servidor calcula sobre todo el
 * alcance autorizado. Sin conexión se usan las del último refresco bueno, y el
 * riesgo es presentar las de OTRA CUENTA: un cobrador que entra en el aparato
 * que antes usó el administrador vería el total de la financiera entera como
 * si fuera su ruta.
 *
 * ── Y por qué el recuento no bastaba ─────────────────────────────────────
 *
 * La comprobación anterior era «mismo usuario y mismo número de registros».
 * Que el número coincida no demuestra que el contenido sea el mismo: una
 * sincronización que borra dos clientes y añade otros dos deja el mismo
 * recuento con un conjunto distinto.
 */
describe('el estado de los indicadores offline', () => {
  const guardadas = {
    usuarioId: 'u-1',
    recordCount: 143,
    generacion: '2026-11-30T10:00:00.000Z',
    parcial: false,
  }

  it('sin cifras guardadas, no hay nada que mostrar', () => {
    expect(
      estadoDeLosIndicadores(null, { registros: 143 }, 'u-1'),
    ).toBe('no-disponible')
    expect(
      estadoDeLosIndicadores(undefined, { registros: 143 }, 'u-1'),
    ).toBe('no-disponible')
  })

  it('las cifras de OTRA cuenta no se muestran, ni como desactualizadas', () => {
    /*
     * El aislamiento por cuenta no admite matices: el alcance autorizado de un
     * cobrador y el de un administrador no son comparables, así que una cifra
     * del uno no vale como aproximación de la del otro.
     */
    const estado = estadoDeLosIndicadores(
      guardadas,
      { registros: 143, generacion: guardadas.generacion },
      'u-2',
    )

    expect(estado).toBe('no-disponible')
    expect(sePuedenMostrarComoGlobales(estado)).toBe(false)
  })

  it('misma generacion: al dia', () => {
    expect(
      estadoDeLosIndicadores(
        guardadas,
        { registros: 143, generacion: guardadas.generacion },
        'u-1',
      ),
    ).toBe('al-dia')
  })

  it('otra generacion con el MISMO recuento: desactualizada', () => {
    /*
     * Este es el caso que el recuento no veía. 143 clientes antes y 143
     * después, pero no son los mismos 143: hubo una descarga en medio.
     */
    const estado = estadoDeLosIndicadores(
      guardadas,
      { registros: 143, generacion: '2026-12-01T08:00:00.000Z' },
      'u-1',
    )

    expect(estado).toBe('desactualizada')
    // Se muestran, pero diciendo de cuándo son.
    expect(sePuedenMostrarComoGlobales(estado)).toBe(true)
  })

  it('una copia truncada es PARCIAL, no desactualizada', () => {
    /*
     * Son dos cosas distintas y antes se veían igual: «desactualizada» es que
     * falta lo nuevo, y «parcial» es que falta parte de lo viejo y no va a
     * llegar por su cuenta. Una cifra de un trozo presentada como global
     * miente sobre el tamaño de la cartera.
     */
    const porElAlmacen = estadoDeLosIndicadores(
      guardadas,
      { registros: 5000, generacion: guardadas.generacion, parcial: true },
      'u-1',
    )
    expect(porElAlmacen).toBe('parcial')
    expect(sePuedenMostrarComoGlobales(porElAlmacen)).toBe(false)

    // Y también si lo truncado fue cuando se guardaron las cifras.
    expect(
      estadoDeLosIndicadores(
        { ...guardadas, parcial: true },
        { registros: 143, generacion: guardadas.generacion },
        'u-1',
      ),
    ).toBe('parcial')
  })

  it('lo parcial manda sobre la generacion', () => {
    /*
     * Aunque las cifras sean de esta misma generación, si la copia está
     * truncada lo que hay guardado no representa el conjunto.
     */
    expect(
      estadoDeLosIndicadores(
        guardadas,
        { registros: 5000, generacion: guardadas.generacion, parcial: true },
        'u-1',
      ),
    ).toBe('parcial')
  })

  it('sin generacion guardada se cae al recuento, que es mejor que nada', () => {
    /*
     * Cifras escritas por una versión anterior del código. Se comparan por
     * recuento: no demuestra el contenido, pero distinguir «parece la misma
     * copia» de «es otra» sigue valiendo más que mostrarlas sin más.
     */
    const sinGeneracion = { usuarioId: 'u-1', recordCount: 143 }

    expect(
      estadoDeLosIndicadores(sinGeneracion, { registros: 143 }, 'u-1'),
    ).toBe('al-dia')
    expect(
      estadoDeLosIndicadores(sinGeneracion, { registros: 90 }, 'u-1'),
    ).toBe('desactualizada')
  })

  it('un usuario sin identificar no hereda las cifras de nadie', () => {
    /*
     * El piso. Si `null === null` dejara pasar, unas cifras guardadas sin
     * usuario -o leídas de un `localStorage` a medias- se mostrarían a
     * cualquiera. Aquí se comprueba el caso concreto que SÍ debe pasar
     * -ambos nulos es la misma situación, no dos cuentas distintas- y el que
     * no.
     */
    expect(
      estadoDeLosIndicadores(
        { usuarioId: null, recordCount: 10, generacion: 'g1' },
        { registros: 10, generacion: 'g1' },
        'u-1',
      ),
    ).toBe('no-disponible')

    expect(
      estadoDeLosIndicadores(
        { usuarioId: 'u-1', recordCount: 10, generacion: 'g1' },
        { registros: 10, generacion: 'g1' },
        null,
      ),
    ).toBe('no-disponible')
  })

  it('los cuatro estados son alcanzables', () => {
    /*
     * Si una rama fuera inalcanzable, el aviso que le corresponde no se
     * mostraría nunca y nadie lo sabría.
     */
    const vistos = new Set([
      estadoDeLosIndicadores(null, { registros: 0 }, 'u-1'),
      estadoDeLosIndicadores(
        guardadas,
        { registros: 143, generacion: guardadas.generacion },
        'u-1',
      ),
      estadoDeLosIndicadores(
        guardadas,
        { registros: 143, generacion: 'otra' },
        'u-1',
      ),
      estadoDeLosIndicadores(
        guardadas,
        { registros: 143, generacion: guardadas.generacion, parcial: true },
        'u-1',
      ),
    ])

    expect([...vistos].sort()).toEqual([
      'al-dia',
      'desactualizada',
      'no-disponible',
      'parcial',
    ])
  })
})
