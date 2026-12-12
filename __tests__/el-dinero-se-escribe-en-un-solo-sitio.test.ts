import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative, sep } from 'path'

import { formatCurrency } from '@/lib/utils'

/**
 * El formateador de pesos es uno: `formatCurrency` de `lib/utils.ts`.
 *
 * `ImpactoCajaPreview` tenía su propia copia y divergía en cinco casos, dos de
 * ellos errores de dinero en una previsualización de impacto en CAJA (medido el
 * 09-12-2026): la copia REDONDEABA donde el canónico trunca, así que
 * `1.000,6` salía `$ 1.001` —un peso inventado— y `999.999,5` salía
 * `$ 1.000.000`; y sin la guarda del cero negativo, `-0,4` salía `-$ 0`.
 */
describe('el canonico trunca y no inventa pesos', () => {
  it.each([
    [0, '$ 0'],
    [-0.4, '$ 0'],
    [1000.6, '$ 1.000'],
    [999999.5, '$ 999.999'],
    [NaN, '$ 0'],
    [Infinity, '$ 0'],
  ])('%p se escribe %s', (valor, esperado) => {
    expect(formatCurrency(valor as number).replace(/\u00a0/g, ' ')).toBe(esperado)
  })
})

/**
 * Centinela: que no reaparezca una copia. Busca un `toLocaleString` con
 * `currency` en el código de producción fuera de `lib/utils.ts`.
 *
 * Comprobada al revés devolviendo la copia a `ImpactoCajaPreview`: falla y
 * nombra el archivo y la línea.
 */
describe('centinela: ninguna copia nueva del formateo de pesos', () => {
  const RAIZ = join(__dirname, '..')
  const EXCLUIDOS = new Set(['node_modules', '.next', '__tests__', 'e2e', 'coverage', '.git'])
  const PERMITIDOS = new Set([join('lib', 'utils.ts')])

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

  it('solo lib/utils.ts arma el formato de moneda', () => {
    const lista = archivos(RAIZ)
    // Piso medido: 09-12-2026 el recorrido veía 299 archivos de producción.
    expect(lista.length).toBeGreaterThan(200)

    const hallazgos: string[] = []
    for (const archivo of lista) {
      const corto = relative(RAIZ, archivo)
      if (PERMITIDOS.has(corto)) continue
      const texto = readFileSync(archivo, 'utf8')
      texto.split('\n').forEach((linea, i) => {
        const codigo = linea.replace(/\r+$/, '')
        if (/^\s*(\/\/|\*|\/\*)/.test(codigo)) return
        if (/currency:\s*'COP'/.test(codigo)) {
          hallazgos.push(`${corto.split(sep).join('/')}:${i + 1}  ${codigo.trim().slice(0, 80)}`)
        }
      })
    }

    expect(hallazgos).toEqual([])
  })
})
