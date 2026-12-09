import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative, sep } from 'path'

import {
  anchoDeBarraDeEficiencia,
  eficienciaDeLaJornada,
  EFICIENCIA_SIN_META,
  redondearUnDecimal,
  textoDeEficiencia,
} from '@/lib/eficiencia-de-recaudo'

/**
 * La eficiencia de la jornada estaba escrita NUEVE veces y no decían lo mismo.
 * Medido el 09-12-2026: cuatro recortaban el número a 100, cinco inventaban
 * 100 % cuando la meta era cero, una redondeaba a entero y otra a un decimal.
 *
 * El mandato de cierre lo dice expresamente: «No limitar artificialmente la
 * eficiencia al 100 %».
 */
describe('la eficiencia de la jornada no se recorta ni se inventa', () => {
  it('por encima de la meta dice la cifra real, no 100', () => {
    expect(eficienciaDeLaJornada({ recaudo: 150_000, meta: 100_000 })).toBe(150)
    expect(eficienciaDeLaJornada({ recaudo: 1_000_000, meta: 100_000 })).toBe(1000)
  })

  it('sin meta no es 0 % ni 100 %, es «sin meta»', () => {
    expect(eficienciaDeLaJornada({ recaudo: 50_000, meta: 0 })).toBeNull()
    expect(eficienciaDeLaJornada({ recaudo: 0, meta: 0 })).toBeNull()
    expect(eficienciaDeLaJornada({ recaudo: 50_000 })).toBeNull()
    expect(eficienciaDeLaJornada({ recaudo: 50_000, meta: null })).toBeNull()
    expect(textoDeEficiencia(eficienciaDeLaJornada({ recaudo: 50_000, meta: 0 }))).toBe(
      EFICIENCIA_SIN_META,
    )
  })

  it('el caso de referencia del mandato: meta 730.000, recaudo 100.000', () => {
    const valor = eficienciaDeLaJornada({ recaudo: 100_000, meta: 730_000 })
    expect(valor).toBeCloseTo(13.6986, 4)
    expect(textoDeEficiencia(valor)).toBe('13,7%')
  })

  it('no redondea por su cuenta: quien presenta decide los decimales', () => {
    expect(eficienciaDeLaJornada({ recaudo: 1, meta: 3 })).toBeCloseTo(33.3333, 4)
  })

  it('cero recaudado con meta es 0 %, que ahi si es cierto', () => {
    expect(eficienciaDeLaJornada({ recaudo: 0, meta: 100_000 })).toBe(0)
  })

  it('el techo es de la barra y solo de la barra', () => {
    expect(anchoDeBarraDeEficiencia(150)).toBe(100)
    expect(anchoDeBarraDeEficiencia(13.6986)).toBeCloseTo(13.6986, 4)
    expect(anchoDeBarraDeEficiencia(null)).toBe(0)
    expect(anchoDeBarraDeEficiencia(-5)).toBe(0)
  })

  it('un recaudo negativo no sube la cifra', () => {
    expect(eficienciaDeLaJornada({ recaudo: -50_000, meta: 100_000 })).toBe(-50)
    expect(anchoDeBarraDeEficiencia(-50)).toBe(0)
  })
})

/**
 * Centinela: que no reaparezca una décima copia con techo.
 *
 * Recorre el código de producción buscando las dos formas que tenía el defecto
 * y exige que no quede ninguna fuera de `lib/eficiencia-de-recaudo.ts`. Tiene
 * piso medido (`archivos.length > 200`) para que un recorrido vacío falle en
 * vez de dar verde sin mirar, y se comprobó al revés volviendo a poner
 * `Math.min(100, ...)` en `RutaStatsCards`: la prueba falla y nombra el archivo.
 */
describe('centinela: ninguna copia nueva con techo', () => {

  const RAIZ = join(__dirname, '..')
  const EXCLUIDOS = new Set(['node_modules', '.next', '__tests__', 'e2e', 'coverage', '.git'])
  // Donde la regla VIVE, y el único sitio donde el techo es correcto.
  const PERMITIDOS = new Set([
    join('lib', 'eficiencia-de-recaudo.ts'),
    // Decision deliberada y ROTULADA: cuando no hay meta, este modal no
    // escribe un porcentaje a secas, escribe «Jornada ya pagada / sin saldo
    // exigible» o «Sin meta» segun haya recaudo. El 100 va con su explicacion
    // al lado, asi que no miente.
    join('components', 'rutas', 'CierrePendienteDetalleModal.tsx'),
  ])

  function archivos(dir: string): string[] {
    const salida: string[] = []
    for (const entrada of readdirSync(dir)) {
      if (EXCLUIDOS.has(entrada)) continue
      const ruta = join(dir, entrada)
      if (statSync(ruta).isDirectory()) {
        salida.push(...archivos(ruta))
        continue
      }
      if (!/\.(ts|tsx)$/.test(entrada)) continue
      if (/\.test\.(ts|tsx)$/.test(entrada)) continue
      salida.push(ruta)
    }
    return salida
  }

  it('ni Math.min(100, ...) sobre un recaudo ni 100 inventado sin meta', () => {
    const lista = archivos(RAIZ)
    // Piso medido: 09-12-2026 el recorrido veía 299 archivos de producción.
    expect(lista.length).toBeGreaterThan(200)

    const hallazgos: string[] = []
    for (const archivo of lista) {
      const corto = relative(RAIZ, archivo)
      if (PERMITIDOS.has(corto)) continue
      const lineas = readFileSync(archivo, 'utf8').split('\n')
      lineas.forEach((linea, i) => {
        /*
         * Comentarios fuera: estos cambios dejaron escrito el defecto viejo
         * para explicarlo. Dos cosas que se vieron corriendo esta prueba: el
         * retorno de carro hay que quitarlo ANTES, porque con CRLF `.*$` sin
         * la bandera `m` no llega al final de la linea; y una linea que ES
         * comentario se salta entera, porque recortar solo la marca dejaba el
         * cuerpo, y el cuerpo nombra el defecto viejo.
         */
        const codigo = linea.replace(/\r+$/, '')
        if (/^\s*(\/\/|\*|\/\*)/.test(codigo)) return
        const techo = /Math\.min\(\s*100\s*,[^)]*\b(recaudo|meta|eficiencia|efectividad|avance)/i.test(codigo)
        const cienInventado = /\b(recaudo|recaudoDia|recaudado\w*)\b[^;]*>\s*0\s*\?\s*100\b/i.test(codigo)
        if (techo || cienInventado) {
          hallazgos.push(`${corto.split(sep).join('/')}:${i + 1}  ${linea.trim().slice(0, 90)}`)
        }
      })
    }

    expect(hallazgos).toEqual([])
  })
})

describe('redondear no es recortar', () => {
  it('un decimal, y el «sin meta» sobrevive al redondeo', () => {
    expect(redondearUnDecimal(36.508050936575316)).toBe(36.5)
    expect(redondearUnDecimal(67.08089789247434)).toBe(67.1)
    // Lo que importa: redondear NO pone techo.
    expect(redondearUnDecimal(150.04)).toBe(150)
    expect(redondearUnDecimal(1000)).toBe(1000)
    expect(redondearUnDecimal(null)).toBeNull()
  })
})
