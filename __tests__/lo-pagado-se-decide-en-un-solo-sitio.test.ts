import { readFileSync } from 'fs'
import { join } from 'path'
import { shouldMarkVisitaAsPagado } from '@/lib/rutas-core'

/**
 * Quién decide que un cliente «ya pagó», y con qué cifra.
 *
 * ── Lo que se encontró ──────────────────────────────────────────────────────
 *
 * El 18 de abril de 2026, el commit `1208fe63` («mostrar cuota restante con
 * pagos parciales») quitó A PROPÓSITO la tolerancia de un peso de la regla
 * compartida: pasó de `recaudadoHoy >= cuota - 1` a `recaudadoHoy >= cuota`,
 * precisamente para que un pago parcial dejara de aparecer como pagado.
 *
 * El detalle de ruta del coordinador no usaba la regla compartida: tenía su
 * propia copia dentro del componente, y esa copia **se quedó con la tolerancia
 * vieja**. Resultado medido: un cliente que abona $49.999 de una cuota de
 * $50.000 salía PAGADO para el coordinador y PENDIENTE para el cobrador y el
 * administrador, sobre la misma visita y el mismo día.
 *
 * No es una diferencia de criterio entre pantallas: es una decisión que ya se
 * tomó y que una de las tres copias no recibió.
 *
 * ── Qué vigila esta prueba ──────────────────────────────────────────────────
 *
 * El comportamiento de la regla, caso por caso, y que ninguna pantalla de ruta
 * se vuelva a escribir la suya.
 */
describe('lo pagado se decide en un solo sitio', () => {
  describe('la regla compartida', () => {
    it('un saldo en cero es pagado, aunque no se haya recaudado nada hoy', () => {
      expect(
        shouldMarkVisitaAsPagado({ saldoTotal: 0, recaudadoHoy: 0, montoCuotaExigible: 50000 }),
      ).toBe(true)
    })

    it('cubrir la cuota exacta es pagado', () => {
      expect(
        shouldMarkVisitaAsPagado({
          saldoTotal: 500000,
          recaudadoHoy: 50000,
          montoCuotaExigible: 50000,
        }),
      ).toBe(true)
    })

    it('un peso de menos NO es pagado: es la decisión de 1208fe63', () => {
      expect(
        shouldMarkVisitaAsPagado({
          saldoTotal: 500000,
          recaudadoHoy: 49999,
          montoCuotaExigible: 50000,
        }),
      ).toBe(false)
    })

    it('no recaudar nada no es pagado', () => {
      expect(
        shouldMarkVisitaAsPagado({
          saldoTotal: 500000,
          recaudadoHoy: 0,
          montoCuotaExigible: 50000,
        }),
      ).toBe(false)
    })

    it('sin cuota exigible no se puede dar por pagado', () => {
      expect(
        shouldMarkVisitaAsPagado({
          saldoTotal: 500000,
          recaudadoHoy: 90000,
          montoCuotaExigible: 0,
        }),
      ).toBe(false)
    })
  })

  /**
   * ── El inventario de la tolerancia que se quitó ───────────────────────────
   *
   * La decisión de `1208fe63` llegó a la regla compartida y **a ninguna otra
   * parte**. Buscando `>= … - 1` en las cuatro pantallas de ruta salen SEIS
   * sitios vivos, en tres pantallas distintas, que siguen dando por pagado un
   * peso antes:
   *
   *   SupervisorCobroView.tsx     2 sitios  (lineas 1714 y 1743)
   *   admin/rutas/[id]            1 sitio   (linea 562)
   *   coordinador/rutas/[id]      3 sitios  (lineas 616, 624 y 920)
   *
   * No se tocan aquí, y la razón es explícita: cambiarlos mueve lo que ven tres
   * pantallas que **ninguna prueba renderiza todavía**, y eso es precisamente la
   * forma de romper algo sin que nada avise. Lo que sí se puede hacer sin
   * riesgo es fijar la lista: si aparece un sexto sitio, esta prueba falla; si
   * alguien arregla uno, también, y entonces se baja el número a mano, con el
   * commit que lo explique.
   */
  describe('la tolerancia de un peso que se quitó en abril', () => {
    const PANTALLAS = [
      'components/dashboards/VistaCobrador.tsx',
      'components/dashboards/SupervisorCobroView.tsx',
      'app/admin/rutas/[id]/ruta-client.tsx',
      'app/coordinador/rutas/[id]/page.tsx',
    ]

    /**
     * Comprobado al revés, y hizo falta DOS veces. El patrón pedía primero un
     * identificador pegado al `>=`, y luego prohibía el paréntesis en medio: las
     * dos versiones daban por limpia una pantalla con
     * `Number(x || 0) >= Number(y || 0) - 1` metido a mano. Solo se prohíben
     * ahora el `;` y las llaves, que son los límites de la sentencia. Con este
     * patrón, inyectar esa línea en `VistaCobrador.tsx` sí la hace fallar.
     */
    const TOLERANCIA_A_MANO = />=[^;{}]*-\s*1\b/

    function sitiosConTolerancia(ruta: string) {
      const fuente = readFileSync(join(process.cwd(), ruta), 'utf8')
      // Piso medido: si una ruta cambia de nombre, la centinela pasaría leyendo
      // un archivo vacío y nadie se enteraría.
      expect(fuente.length).toBeGreaterThan(20000)
      return fuente
        .split('\n')
        .map((linea, indice) => ({ linea: linea.trim(), numero: indice + 1 }))
        .filter(({ linea }) => TOLERANCIA_A_MANO.test(linea))
        .filter(({ linea }) => !linea.startsWith('*') && !linea.startsWith('//'))
        .map(({ numero }) => `${ruta}:${numero}`)
    }

    it('no queda ninguna en ninguna de las cuatro pantallas', () => {
      // Eran seis, en tres pantallas: SupervisorCobroView 1714 y 1743,
      // ruta-client de admin 562, y la de coordinador 616, 624 y 920. Las seis
      // se sustituyeron por `shouldMarkVisitaAsPagado`. Esta lista vacia es la
      // que impide que vuelvan: si alguien escribe otra vez un `>= cuota - 1`,
      // esta prueba se pone roja y dice en que archivo y en que linea.
      expect(PANTALLAS.flatMap(sitiosConTolerancia)).toEqual([])
    })

    it('las cuatro pantallas usan la regla compartida', () => {
      for (const pantalla of PANTALLAS) {
        const fuente = readFileSync(join(process.cwd(), pantalla), 'utf8')
        expect(fuente).toContain('shouldMarkVisitaAsPagado')
      }
    })
  })

  /**
   * ── La misma tolerancia, escondida en un modal ────────────────────────────
   *
   * El centinela de arriba solo mira un `>= … - 1` escrito a mano. El modal de
   * estado de cuenta tenía la tolerancia en otra forma: una constante local
   * (`COP_TOLERANCE = 1`) restada en una comparación `<`, para etiquetar una
   * fila de pago como «Pago» o «Abono». El patrón de `>= … - 1` no la veía, así
   * que ese archivo quedaba fuera del radar.
   *
   * El modal no decide «ya pagó» (eso es `shouldMarkVisitaAsPagado`), decide
   * cómo rotular la fila: cualquier monto menor a la cuota exigible es un abono,
   * sin tolerancia. Lo que vigila esta prueba es que no vuelva a restar una
   * constante de un peso para que un abono parezca pago completo.
   */
  describe('el modal de estado de cuenta no reintroduce la tolerancia', () => {
    const MODAL = 'components/cobranza/EstadoCuentaModal.tsx'

    it('compara contra la cuota completa, sin restar una constante', () => {
      const fuente = readFileSync(join(process.cwd(), MODAL), 'utf8')
      // Piso medido: si el archivo cambia de nombre, sin esto la centinela
      // pasaría leyendo un archivo vacío.
      expect(fuente.length).toBeGreaterThan(5000)
      expect(fuente).not.toMatch(/COP_TOLERANCE/)
      expect(fuente).not.toMatch(/montoCuota\s*-/)
      expect(fuente).toMatch(/monto\s*<\s*montoCuota/)
    })
  })
})
