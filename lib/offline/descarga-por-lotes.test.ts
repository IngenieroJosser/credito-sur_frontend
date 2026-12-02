import {
  descargarPorLotes,
  siguientePaso,
  type FilaSincronizable,
} from './descarga-por-lotes'

/** Una fila con su marca, sin nada más. */
const fila = (iso: string): FilaSincronizable => ({ actualizadoEn: iso })

/** N filas con la misma marca. */
const grupo = (iso: string, n: number) => Array.from({ length: n }, () => fila(iso))

/**
 * La descarga por lotes: reanudable, con memoria acotada y sin perder filas.
 *
 * ── Lo que reemplaza ─────────────────────────────────────────────────────
 *
 * El diseño anterior acumulaba TODAS las páginas en memoria y guardaba una
 * sola vez al final, con un tope de 5.000 créditos y 2.000 clientes. El tope
 * no era una decisión de negocio: era un parche contra el consumo. Y con
 * ~8.000 créditos y 5.024 clientes en los conjuntos de prueba, se alcanzaba.
 *
 * Ahora cada lote se guarda con su cursor en cuanto llega.
 */
describe('la descarga por lotes', () => {
  describe('el paso de cada pagina', () => {
    it('una pagina corta agota la ventana y toma la marca mas alta', () => {
      const paso = siguientePaso(
        [fila('2026-11-30T10:00:00.000Z'), fila('2026-11-30T10:05:00.000Z')],
        200,
        null,
      )

      expect(paso.cursor).toBe('2026-11-30T10:05:00.000Z')
      expect(paso.continuar).toBe(false)
      expect(paso.grupoNoCabe).toBe(false)
    })

    it('una pagina llena deja fuera el ultimo grupo de marcas iguales', () => {
      /*
       * El caso central. El servidor ordena ascendente y la consulta pide lo
       * estrictamente posterior al cursor: si la página acabó en medio de un
       * grupo que comparte marca, poner el cursor en esa marca descartaría
       * las que no cupieron.
       */
      const filas = [
        fila('2026-11-30T10:00:00.000Z'),
        ...grupo('2026-11-30T10:05:00.000Z', 2),
      ]
      const paso = siguientePaso(filas, 3, null)

      expect(paso.cursor).toBe('2026-11-30T10:00:00.000Z')
      expect(paso.continuar).toBe(true)
    })

    it('si TODA la pagina llena comparte una marca, el grupo no cabe', () => {
      const paso = siguientePaso(
        grupo('2026-11-30T10:05:00.000Z', 3),
        3,
        '2026-11-29T00:00:00.000Z',
      )

      expect(paso.grupoNoCabe).toBe(true)
      // Y NO se inventa una marca: un cursor por delante de los datos es la
      // pérdida silenciosa que esto evita.
      expect(paso.cursor).toBe('2026-11-29T00:00:00.000Z')
      expect(paso.continuar).toBe(false)
    })

    it('una pagina vacia no mueve el cursor', () => {
      expect(siguientePaso([], 200, 'c1').cursor).toBe('c1')
      expect(siguientePaso([], 200, null).cursor).toBeNull()
    })

    it('las marcas ilegibles no arrastran el cursor a 1970', () => {
      /*
       * `Date.parse` de una cadena rara da NaN. Si entrara en la lista,
       * `Math.max` daría NaN y el cursor saldría inválido: la petición
       * siguiente pediría la base entera o no pediría nada.
       */
      const paso = siguientePaso(
        [{ actualizadoEn: 'ayer' }, fila('2026-11-30T10:00:00.000Z')],
        200,
        null,
      )
      expect(paso.cursor).toBe('2026-11-30T10:00:00.000Z')
    })

    it('un borrado logico tambien mueve el cursor', () => {
      /*
       * Con cursor, el servidor incluye lo borrado. Esas filas traen
       * `eliminadoEn` y puede que no traigan `actualizadoEn`; si no contaran,
       * una tanda de solo borrados dejaría el cursor quieto y volverían en
       * cada sincronización para siempre.
       */
      const paso = siguientePaso(
        [{ eliminadoEn: '2026-11-30T11:00:00.000Z' }],
        200,
        null,
      )
      expect(paso.cursor).toBe('2026-11-30T11:00:00.000Z')
    })
  })

  describe('el motor completo', () => {
    /** Un servidor de mentira con filas ordenadas por marca ascendente. */
    function servidor(todas: FilaSincronizable[]) {
      const conId = todas.map((f, i) => ({ ...f, id: `f-${i}` }))
      let peticiones = 0
      return {
        get peticiones() {
          return peticiones
        },
        pedir: async (cursor: string | null, limite: number) => {
          peticiones += 1
          const desde = cursor ? Date.parse(cursor) : -Infinity
          return conId
            .filter((f) => Date.parse(f.actualizadoEn || f.eliminadoEn || '') > desde)
            .slice(0, limite)
        },
      }
    }

    /** Un almacén de mentira que registra lo guardado. */
    function almacen() {
      const filas = new Map<string, unknown>()
      const cursores: Array<string | null> = []
      let parcial = false
      return {
        filas,
        cursores,
        get parcial() {
          return parcial
        },
        /*
         * El lote llega tipado como `FilaSincronizable`, que es lo que el
         * motor promete. Declararlo solo como `{ id?: string }` compilaba en
         * apariencia y `tsc` lo rechazaba: dos tipos cuyos campos son todos
         * opcionales y distintos «no tienen ninguna propiedad en comun», asi
         * que el doble no encajaba donde se usa.
         */
        guardar: async (
          lote: Array<FilaSincronizable & { id?: string }>,
          cursor: string | null,
          esParcial: boolean,
        ) => {
          for (const f of lote) if (f.id) filas.set(f.id, f)
          cursores.push(cursor)
          parcial = esParcial
        },
      }
    }

    it('descarga todo en lotes, sin tope de registros', async () => {
      // 1.000 filas con marcas distintas: cinco veces el tope viejo de 200.
      const todas = Array.from({ length: 1000 }, (_, i) =>
        fila(new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString()),
      )
      const srv = servidor(todas)
      const alm = almacen()

      const r = await descargarPorLotes({
        pedirPagina: srv.pedir,
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 200,
      })

      /*
       * Las 1.000 llegan y se guardan. El diseño anterior habría parado en su
       * tope y marcado la copia parcial para siempre.
       */
      expect(alm.filas.size).toBe(1000)
      expect(r.parcial).toBe(false)
      expect(r.lotes).toBeGreaterThan(1)
    })

    it('guarda CADA lote, no solo al final', async () => {
      const todas = Array.from({ length: 500 }, (_, i) =>
        fila(new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString()),
      )
      const alm = almacen()
      await descargarPorLotes({
        pedirPagina: servidor(todas).pedir,
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 100,
      })

      /*
       * Es lo que hace la descarga reanudable: si guardara una vez al final,
       * una interrupción perdería todo el trabajo y la memoria tendría que
       * sostener la cartera entera.
       */
      expect(alm.cursores.length).toBeGreaterThan(1)
    })

    it('una interrupcion deja datos y cursor coherentes, y se reanuda', async () => {
      const todas = Array.from({ length: 500 }, (_, i) =>
        fila(new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString()),
      )
      const alm = almacen()
      const srv = servidor(todas)

      // Primera pasada: se corta al tercer lote.
      let lotes = 0
      await expect(
        descargarPorLotes({
          pedirPagina: async (c, l) => {
            lotes += 1
            if (lotes === 3) throw new Error('se cayo la red')
            return srv.pedir(c, l)
          },
          guardarLote: alm.guardar,
          cursorInicial: null,
          limite: 100,
        }),
      ).rejects.toThrow('se cayo la red')

      const guardadasTrasElCorte = alm.filas.size
      const cursorTrasElCorte = alm.cursores[alm.cursores.length - 1]

      /*
       * 199, no 200, y el número lo explica el diseño: el cursor del primer
       * lote deja fuera su último grupo de marcas iguales —aquí, la fila
       * 100— para no descartarla. El segundo lote la vuelve a pedir y se
       * guarda otra vez, idéntica. Así que tras dos lotes de 100 hay 199
       * filas DISTINTAS y ninguna perdida.
       *
       * Ese solape de una fila por lote es el precio de no perder nada
       * cuando varias comparten marca, y es idempotente: se escribe por id.
       */
      expect(guardadasTrasElCorte).toBe(199)
      expect(cursorTrasElCorte).toBeTruthy()

      // Segunda pasada: continúa desde ese cursor, no desde cero.
      const srv2 = servidor(todas)
      const r = await descargarPorLotes({
        pedirPagina: srv2.pedir,
        guardarLote: alm.guardar,
        cursorInicial: cursorTrasElCorte ?? null,
        limite: 100,
      })

      expect(alm.filas.size).toBe(500)
      expect(r.parcial).toBe(false)
      /*
       * Y no repitió toda la descarga: las filas que ya estaban no se
       * volvieron a pedir. Con 500 filas y páginas de 100, la segunda pasada
       * necesita 3 peticiones más la de cierre, no las 6 de una completa.
       */
      expect(srv2.peticiones).toBeLessThanOrEqual(4)
    })

    it('un grupo que no cabe hace crecer la pagina en vez de colgarse', async () => {
      /*
       * El caso de una importación masiva: miles de filas con el mismo
       * `actualizadoEn` al milisegundo. Con la página original no hay marca
       * anterior, así que el cursor no puede avanzar y el bucle pediría lo
       * mismo para siempre.
       */
      const todas = [
        fila('2026-11-01T00:00:00.000Z'),
        ...grupo('2026-11-01T00:00:01.000Z', 150),
        fila('2026-11-01T00:00:02.000Z'),
      ]
      const srv = servidor(todas)
      const alm = almacen()

      const r = await descargarPorLotes({
        pedirPagina: srv.pedir,
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 50,
        limiteMaximo: 400,
      })

      // Terminó, no se colgó, y trajo todo.
      expect(r.parcial).toBe(false)
      expect(alm.filas.size).toBe(152)
    })

    it('si ni doblando cabe, avanza y lo deja dicho', async () => {
      /*
       * La única salida que no se cuelga. Lo importante es que la copia quede
       * MARCADA como parcial con su motivo, en vez de presentarse completa.
       */
      const todas = grupo('2026-11-01T00:00:01.000Z', 300)
      const alm = almacen()

      const r = await descargarPorLotes({
        pedirPagina: servidor(todas).pedir,
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 10,
        limiteMaximo: 20,
      })

      expect(r.parcial).toBe(true)
      expect(r.motivo).toBe('grupo-no-cabe')
      expect(alm.parcial).toBe(true)
      // Y el cursor avanzó: la próxima vez no se vuelve a atascar aquí.
      expect(r.cursor).toBe('2026-11-01T00:00:01.000Z')
    })

    it('el tope de lotes existe, y no es el tope de registros de antes', async () => {
      /*
       * Salvaguarda contra un servidor que devolviera siempre páginas llenas.
       * Con 200 por lote y 500 lotes son 100.000 filas, no 5.000.
       */
      const alm = almacen()
      let i = 0
      const r = await descargarPorLotes({
        pedirPagina: async (_c, limite) => {
          // Siempre una página llena con marcas crecientes.
          return Array.from({ length: limite }, () =>
            fila(new Date(Date.UTC(2026, 10, 1, 0, 0, i++)).toISOString()),
          )
        },
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 10,
        lotesMaximos: 5,
      })

      expect(r.parcial).toBe(true)
      expect(r.motivo).toBe('tope-de-lotes')
      expect(r.lotes).toBe(5)
    })

    it('informa del progreso en cada lote', async () => {
      const todas = Array.from({ length: 300 }, (_, i) =>
        fila(new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString()),
      )
      const avances: number[] = []

      await descargarPorLotes({
        pedirPagina: servidor(todas).pedir,
        guardarLote: async () => {},
        cursorInicial: null,
        limite: 100,
        alAvanzar: (p) => avances.push(p.recibidas),
      })

      /*
       * Sin esto no se puede pintar «descargando 200 de …»: el encargo pide
       * mostrar el progreso y la completitud real.
       */
      expect(avances.length).toBeGreaterThan(1)
      /*
       * Al menos 300: `recibidas` cuenta filas RECIBIDAS, y el grupo de borde
       * se vuelve a pedir una vez por lote, así que puede pasarse de las 300
       * distintas. Está documentado en el tipo, y para el progreso da igual
       * porque el total no se conoce de antemano: lo honesto en pantalla es
       * «descargando N registros», no «N de M».
       */
      expect(avances[avances.length - 1]).toBeGreaterThanOrEqual(300)
      expect(avances[avances.length - 1]).toBeLessThan(310)
      // Y crece, no se repite.
      expect(avances[1]).toBeGreaterThan(avances[0])
    })

    it('sin filas nuevas no guarda nada ni mueve el cursor', async () => {
      const alm = almacen()
      const r = await descargarPorLotes({
        pedirPagina: async () => [],
        guardarLote: alm.guardar,
        cursorInicial: '2026-11-30T00:00:00.000Z',
        limite: 200,
      })

      expect(r.recibidas).toBe(0)
      expect(r.cursor).toBe('2026-11-30T00:00:00.000Z')
      expect(r.parcial).toBe(false)
    })
  })
  describe('modo paginas: la descarga completa, que no tiene cursor', () => {
    /*
     * La descarga COMPLETA de clientes no puede paginar por cursor: el
     * backend la ordena por `creadoEn desc` y solo acepta `page`. Antes se
     * acumulaba todo en memoria y se cortaba a las 20 paginas -2.000
     * clientes-, asi que con 5.000 la copia local quedaba incompleta.
     *
     * En este modo el cursor no decide que llega: solo se guarda para que la
     * sincronizacion siguiente pida el delta.
     */

    /** El mismo almacen de mentira que arriba, que vive en otro describe. */
    function almacen() {
      const filas = new Map<string, unknown>()
      const cursores: Array<string | null> = []
      return {
        filas,
        cursores,
        guardar: async (
          lote: Array<FilaSincronizable & { id?: string }>,
          cursor: string | null,
        ) => {
          for (const f of lote) {
            // Sin `id` en estas filas: la marca sirve de clave.
            filas.set(String(f.actualizadoEn ?? f.eliminadoEn ?? ''), f)
          }
          cursores.push(cursor)
        },
      }
    }

    /** Un servidor que pagina por numero de pagina, ignorando el cursor. */
    function servidorPorPaginas(todas: FilaSincronizable[]) {
      let pagina = 0
      return {
        get paginasPedidas() {
          return pagina
        },
        pedir: async (_cursor: string | null, limite: number) => {
          const trozo = todas.slice(pagina * limite, (pagina + 1) * limite)
          pagina += 1
          return trozo
        },
      }
    }

    it('trae 5.000 clientes sin cortar a las 20 paginas', async () => {
      const todas = Array.from({ length: 5000 }, (_, i) =>
        fila(new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString()),
      )
      const srv = servidorPorPaginas(todas)
      const alm = almacen()

      const r = await descargarPorLotes({
        pedirPagina: srv.pedir,
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 100,
        modo: 'paginas',
      })

      expect(r.recibidas).toBe(5000)
      expect(alm.filas.size).toBe(5000)
      expect(r.parcial).toBe(false)
      // 50 lotes de 100, mas la pagina corta final que cierra el bucle.
      expect(r.lotes).toBeGreaterThanOrEqual(50)
    })

    it('una pagina entera con la misma marca NO marca la copia como parcial', async () => {
      /*
       * La diferencia con el modo cursor, y el motivo de que el modo exista.
       * Paginando por `skip` ese grupo no pierde nada; tratarlo como «no
       * cabe» marcaria parcial una copia completa.
       */
      const todas = [
        ...grupo('2026-11-01T00:00:00.000Z', 100),
        ...grupo('2026-11-02T00:00:00.000Z', 30),
      ]
      const alm = almacen()

      const r = await descargarPorLotes({
        pedirPagina: servidorPorPaginas(todas).pedir,
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 100,
        modo: 'paginas',
      })

      expect(r.parcial).toBe(false)
      expect(r.motivo).toBeUndefined()
      expect(r.recibidas).toBe(130)
      expect(r.cursor).toBe('2026-11-02T00:00:00.000Z')
    })

    it('AL REVES: ese mismo caso en modo cursor SI es parcial', async () => {
      /*
       * El contraste que prueba que el modo hace algo. Con el mismo juego de
       * datos y el modo por omision, el grupo de 100 marcas iguales no cabe y
       * la copia queda marcada como parcial. Si las dos ramas dieran lo
       * mismo, el `modo` seria decorativo.
       */
      const alm = almacen()
      const r = await descargarPorLotes({
        pedirPagina: async (_c, limite) => grupo('2026-11-01T00:00:00.000Z', limite),
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 100,
        limiteMaximo: 200,
      })

      expect(r.parcial).toBe(true)
      expect(r.motivo).toBe('grupo-no-cabe')
    })

    it('guarda lote a lote, asi que una interrupcion conserva lo traido', async () => {
      /*
       * Lo que hace reanudable la descarga completa: cada pagina se guarda
       * con su cursor. Antes se acumulaba todo y se guardaba una vez al
       * final, asi que un corte a mitad no dejaba nada.
       */
      const todas = Array.from({ length: 450 }, (_, i) =>
        fila(new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString()),
      )
      const alm = almacen()

      await descargarPorLotes({
        pedirPagina: servidorPorPaginas(todas).pedir,
        guardarLote: alm.guardar,
        cursorInicial: null,
        limite: 100,
        modo: 'paginas',
      })

      // Cinco guardados: 4 paginas llenas + la corta final.
      expect(alm.cursores.length).toBe(5)
      expect(alm.cursores.every((c) => c !== null)).toBe(true)
    })
  })

})
