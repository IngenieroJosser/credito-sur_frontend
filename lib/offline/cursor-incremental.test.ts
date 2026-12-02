import { cursorIncremental } from './syncManager'

/**
 * El cursor de la sincronización incremental nunca se adelanta a los datos.
 *
 * ── El fallo que vigila ───────────────────────────────────────────────────
 *
 * Entre el instante en que el servidor resuelve su consulta y el instante en
 * que la respuesta llega al teléfono pasan segundos. Un registro modificado
 * en ese hueco queda por debajo de un cursor puesto en «ahora»: no viene en
 * esa respuesta ni en ninguna posterior, porque el servidor solo manda lo
 * cambiado DESPUÉS del cursor. Desaparece de la copia local y nada falla a la
 * vista.
 *
 * Préstamos no tenía esta corrección —su cursor avanzaba siempre a «ahora»—,
 * así que un pago registrado mientras la petición viajaba no llegaba nunca a
 * la copia local, y el cobrador abría ese crédito sin señal con una cuota de
 * menos. Clientes sí la tenía, pero en una segunda escritura aparte de la de
 * los registros, con lo que el hueco seguía existiendo si la pestaña se
 * cerraba en medio.
 */
describe('el cursor de la sincronización incremental', () => {
  it('avanza hasta el cambio más reciente recibido, y no más', () => {
    const cursor = cursorIncremental(
      [
        { actualizadoEn: '2026-11-30T10:00:00.000Z' },
        { actualizadoEn: '2026-11-30T10:05:00.000Z' },
        { actualizadoEn: '2026-11-30T09:00:00.000Z' },
      ],
      '2026-11-29T00:00:00.000Z',
    )

    expect(cursor).toBe('2026-11-30T10:05:00.000Z')
  })

  it('no se adelanta a «ahora»: lo cambiado durante la petición sigue pendiente', () => {
    /*
     * Este es el caso del fallo. El servidor resolvió su consulta a las 10:05
     * y alguien registró un pago a las 10:06, mientras la respuesta viajaba.
     * El cursor tiene que quedarse en 10:05 para que ese pago siga por encima
     * y lo recoja el sync siguiente.
     */
    const cursor = cursorIncremental(
      [{ actualizadoEn: '2026-11-30T10:05:00.000Z' }],
      '2026-11-29T00:00:00.000Z',
    )

    const pagoDeLas1006 = Date.parse('2026-11-30T10:06:00.000Z')
    expect(Date.parse(cursor!)).toBeLessThan(pagoDeLas1006)
  })

  it('un borrado también mueve el cursor', () => {
    /*
     * Con `desde`, el servidor incluye lo borrado. Esas filas traen
     * `eliminadoEn` y puede que no traigan `actualizadoEn`; si no contaran
     * para el cursor, una tanda de solo borrados dejaría el cursor quieto y
     * esas mismas filas volverían en cada sync para siempre.
     */
    const cursor = cursorIncremental(
      [{ eliminadoEn: '2026-11-30T11:00:00.000Z' }],
      '2026-11-29T00:00:00.000Z',
    )

    expect(cursor).toBe('2026-11-30T11:00:00.000Z')
  })

  it('sin filas recibidas devuelve el cursor viejo, no «ahora»', () => {
    /*
     * Adelantar el cursor aquí cerraría una ventana que nunca se miró.
     * Devolver el mismo hace que se vuelva a preguntar por ella.
     */
    const previo = '2026-11-29T00:00:00.000Z'
    expect(cursorIncremental([], previo)).toBe(previo)
  })

  it('una primera descarga sin filas no se inventa un cursor', () => {
    expect(cursorIncremental([], null)).toBeNull()
  })

  it('una fecha ilegible no arrastra el cursor a 1970', () => {
    /*
     * `Date.parse` de una cadena rara da NaN. Si se colara como 0, el cursor
     * retrocedería a 1970 y la siguiente tanda pediría la base entera: no
     * pierde datos, pero convierte un sync incremental en una descarga
     * completa sin que nadie sepa por qué.
     */
    const cursor = cursorIncremental(
      [
        { actualizadoEn: 'ayer por la tarde' },
        { actualizadoEn: '2026-11-30T10:00:00.000Z' },
      ],
      '2026-11-29T00:00:00.000Z',
    )

    expect(cursor).toBe('2026-11-30T10:00:00.000Z')
  })

  it('si TODAS las fechas son ilegibles, se queda donde estaba', () => {
    const previo = '2026-11-29T00:00:00.000Z'
    expect(
      cursorIncremental([{ actualizadoEn: 'vaya' }, { eliminadoEn: '' }], previo),
    ).toBe(previo)
  })

  describe('cuando la tanda viene TRUNCADA', () => {
    /*
     * ── Por qué este caso existe ────────────────────────────────────────
     *
     * Las dos descargas tienen un tope: 5.000 créditos y 20 páginas de
     * clientes (2.000). La base de desarrollo tiene unos 8.000 créditos y
     * 5.024 clientes, así que los topes se alcanzan de verdad.
     *
     * Antes, al alcanzarlos se guardaba lo recibido y se avanzaba el cursor
     * igual. La siguiente sincronización preguntaba por lo cambiado DESPUÉS
     * de ese momento, así que lo que no cupo no volvía a pedirse nunca. El
     * aviso del log decía «puede faltar cartera»; en realidad faltaba para
     * siempre.
     */
    it('deja fuera el ultimo grupo de marcas iguales', () => {
      /*
       * El servidor ordena por `actualizadoEn` ascendente. Si la tanda se
       * cortó en medio de un grupo que comparte la misma marca, poner el
       * cursor en esa marca descartaría las del grupo que no cupieron.
       */
      const cursor = cursorIncremental(
        [
          { actualizadoEn: '2026-11-30T10:00:00.000Z' },
          { actualizadoEn: '2026-11-30T10:05:00.000Z' },
          { actualizadoEn: '2026-11-30T10:05:00.000Z' },
          { actualizadoEn: '2026-11-30T10:05:00.000Z' },
        ],
        '2026-11-29T00:00:00.000Z',
        { truncado: true },
      )

      // La marca anterior al último grupo: ese grupo se vuelve a pedir entero.
      expect(cursor).toBe('2026-11-30T10:00:00.000Z')
    })

    it('si TODA la tanda comparte una marca, no avanza', () => {
      /*
       * No se puede avanzar sin perder filas. Se conserva el cursor previo,
       * que repetirá la misma ventana: un estancamiento, pero visible -la
       * copia queda marcada como parcial- y no una pérdida silenciosa.
       */
      const previo = '2026-11-29T00:00:00.000Z'
      const cursor = cursorIncremental(
        [
          { actualizadoEn: '2026-11-30T10:05:00.000Z' },
          { actualizadoEn: '2026-11-30T10:05:00.000Z' },
        ],
        previo,
        { truncado: true },
      )

      expect(cursor).toBe(previo)
    })

    it('repetir el grupo no cuesta nada: guardar es idempotente', () => {
      /*
       * Esto no se comprueba aquí -es cosa de `saveManyConBorrados`, que
       * escribe por id- pero el cursor se apoya en ello: volver a pedir el
       * último grupo reescribe las mismas filas con los mismos datos.
       *
       * Lo que sí se comprueba es que el cursor devuelto sea ANTERIOR al
       * grupo, que es la condición para que ese grupo vuelva a entrar en la
       * consulta siguiente (`actualizadoEn > cursor`).
       */
      const filas = [
        { actualizadoEn: '2026-11-30T09:00:00.000Z' },
        { actualizadoEn: '2026-11-30T10:05:00.000Z' },
        { actualizadoEn: '2026-11-30T10:05:00.000Z' },
      ]
      const cursor = cursorIncremental(filas, null, { truncado: true })

      const delGrupo = Date.parse('2026-11-30T10:05:00.000Z')
      expect(Date.parse(cursor!)).toBeLessThan(delGrupo)
    })

    it('sin truncar, el ultimo grupo SI entra en el cursor', () => {
      /*
       * El contraste. Si una tanda completa se tratara como truncada, cada
       * sincronización volvería a pedir el último grupo para siempre: no
       * perdería datos, pero haría trabajo de más sin que nadie lo notara.
       */
      const filas = [
        { actualizadoEn: '2026-11-30T10:00:00.000Z' },
        { actualizadoEn: '2026-11-30T10:05:00.000Z' },
        { actualizadoEn: '2026-11-30T10:05:00.000Z' },
      ]

      expect(cursorIncremental(filas, null)).toBe('2026-11-30T10:05:00.000Z')
      expect(cursorIncremental(filas, null, { truncado: false })).toBe(
        '2026-11-30T10:05:00.000Z',
      )
    })

    it('una tanda truncada y vacia conserva el cursor', () => {
      const previo = '2026-11-29T00:00:00.000Z'
      expect(cursorIncremental([], previo, { truncado: true })).toBe(previo)
    })

    it('las marcas ilegibles no cuentan para el ultimo grupo', () => {
      /*
       * El piso: si `NaN` entrara en la lista de marcas, `Math.max` daría
       * `NaN` y el cursor saldría inválido, lo que en la petición siguiente
       * se traduciría en pedir la base entera o en no pedir nada.
       */
      const cursor = cursorIncremental(
        [
          { actualizadoEn: 'vaya' },
          { actualizadoEn: '2026-11-30T09:00:00.000Z' },
          { actualizadoEn: '2026-11-30T10:00:00.000Z' },
        ],
        null,
        { truncado: true },
      )

      expect(cursor).toBe('2026-11-30T09:00:00.000Z')
    })
  })
})
