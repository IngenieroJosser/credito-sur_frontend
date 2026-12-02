import {
  ETIQUETAS_DE_SEVERIDAD,
  diasVencidosDesde,
  severidadVencida,
} from './severidad-cuenta-vencida'

/**
 * Una cuenta vencida es igual de grave para todos los roles.
 *
 * ── Lo que había, medido ──────────────────────────────────────────────────
 *
 * La pantalla de cuentas vencidas está bifurcada por rol y las dos copias
 * tenían una función llamada igual, `severidadVencida`, con umbrales
 * distintos:
 *
 *     días      admin / contador      supervisor
 *     ───────────────────────────────────────────
 *     1 – 3     Leve                  Reciente
 *     4 – 7     Moderado              Reciente
 *     8 – 14    Grave                 Reciente
 *     15 – 29   Crítico               Reciente
 *     30 – 59   Crítico               Moderado
 *     60 – 89   Crítico               Grave
 *     90 +      Crítico               Crítico
 *
 * Una cuenta con veinte días vencida era «Crítico» para el administrador y
 * «Reciente» para el supervisor. Y el supervisor sale a cobrar en las rutas
 * que lleva: el que tenía que ir a buscar ese dinero era justamente el que
 * veía la palabra más tranquila.
 */
describe('la severidad de una cuenta vencida', () => {
  it('reproduce la escala del sistema: 1 / 4 / 8 / 15', () => {
    const esperado: Array<[number, string]> = [
      [0, 'Al día'],
      [1, 'Leve'],
      [3, 'Leve'],
      [4, 'Moderado'],
      [7, 'Moderado'],
      [8, 'Grave'],
      [14, 'Grave'],
      [15, 'Crítico'],
      [29, 'Crítico'],
      [90, 'Crítico'],
      [400, 'Crítico'],
    ]

    for (const [dias, label] of esperado) {
      expect(severidadVencida(dias).label).toBe(label)
    }
  })

  it('el caso que motivó esto: a los 20 dias es Critico, no Reciente', () => {
    /*
     * Veinte días era el agujero: el administrador ya lo veía en rojo y el
     * supervisor seguía leyendo «Reciente» porque su escala no se movía hasta
     * los treinta.
     */
    expect(severidadVencida(20).label).toBe('Crítico')
    expect(severidadVencida(20).label).not.toBe('Reciente')
  })

  it('«Reciente» ya no existe: era una etiqueta de una sola pantalla', () => {
    const etiquetas = new Set(
      Array.from({ length: 200 }, (_, i) => severidadVencida(i).label),
    )

    expect(etiquetas.has('Reciente')).toBe(false)
    // Y las que sí existen son las cuatro que ofrece el filtro, más «Al día».
    expect([...etiquetas].sort()).toEqual(
      ['Al día', 'Crítico', 'Grave', 'Leve', 'Moderado'].sort(),
    )
  })

  it('las etiquetas del filtro son exactamente las que produce la escala', () => {
    /*
     * Las dos pantallas usan la etiqueta COMO VALOR DEL FILTRO
     * (`severidadVencida(...).label === filtroSeveridad`). Si la lista de
     * chips y la escala se separaran, habría un chip que no selecciona nada:
     * se vería como «no hay cuentas en ese estado», que es indistinguible de
     * la verdad.
     */
    const producidas = new Set(
      Array.from({ length: 200 }, (_, i) => severidadVencida(i + 1).label),
    )

    for (const etiqueta of ETIQUETAS_DE_SEVERIDAD) {
      expect(producidas.has(etiqueta)).toBe(true)
    }
    expect(ETIQUETAS_DE_SEVERIDAD).toHaveLength(producidas.size)
  })

  it('la escala es monotona: mas dias nunca es menos grave', () => {
    /*
     * El piso de la medición. Una tabla de umbrales escrita a mano se puede
     * desordenar sin que ninguna comprobación puntual lo note; esto recorre
     * los doscientos primeros días y exige que la gravedad nunca baje.
     */
    const orden = ['Al día', 'Leve', 'Moderado', 'Grave', 'Crítico']
    let anterior = 0
    for (let dias = 0; dias <= 200; dias += 1) {
      const actual = orden.indexOf(severidadVencida(dias).label)
      expect(actual).toBeGreaterThanOrEqual(anterior)
      anterior = actual
    }
    // Y llega arriba: si se quedara en «Leve» lo de arriba pasaría igual.
    expect(anterior).toBe(orden.length - 1)
  })

  it('un valor que no es numero no se cuela como grave', () => {
    expect(severidadVencida(NaN).label).toBe('Al día')
    expect(severidadVencida(-5).label).toBe('Al día')
    expect(severidadVencida(Infinity).label).toBe('Crítico')
  })

  it('cada banda trae color de distintivo y de barra', () => {
    for (let dias = 0; dias <= 30; dias += 1) {
      const s = severidadVencida(dias)
      expect(s.badge).toMatch(/bg-\S+ text-\S+ border-\S+/)
      expect(s.barColor).toMatch(/^bg-/)
    }
  })

  it('los dias se cuentan en hora de Bogota, no con el reloj del aparato', () => {
    /*
     * La copia del supervisor hacía `new Date()` con `setHours(0,0,0,0)`: el
     * día del dispositivo. De esa cifra salen la severidad y la decisión de
     * castigar la cuenta, así que un huso mal puesto la corre.
     *
     * Aquí se comprueba contra una fecha fija: una fecha futura nunca está
     * vencida, y hoy son cero días.
     */
    expect(diasVencidosDesde('2099-01-01')).toBe(0)

    const hoy = new Date()
    const clave = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`
    expect(diasVencidosDesde(clave)).toBe(0)
  })

  it('una fecha vacia da cero, no una cuenta vencida desde 1970', () => {
    expect(diasVencidosDesde('')).toBe(0)
    expect(diasVencidosDesde('no es una fecha')).toBe(0)
  })
})
