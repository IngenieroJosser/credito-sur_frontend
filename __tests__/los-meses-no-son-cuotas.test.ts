import * as fs from 'fs'
import * as path from 'path'

import { sinComentarios } from '@/lib/testing/sin-comentarios'

/**
 * Los meses del plan no se pintan como número de cuotas.
 *
 * ── Lo que había ────────────────────────────────────────────────────────────
 *
 * En `CreacionCreditoArticulo` el estado que guarda el PLAZO EN MESES se
 * llamaba `numeroCuotas`, porque los planes de precio del artículo vienen en
 * meses (`PrecioProducto { meses, precio }`, plazos [3, 5, 8]). La tarjeta del
 * resumen imprimía las dos cosas a la vez:
 *
 *     Intereses por Cuotas ({resumenFinanciero.numeroCuotas} pagos)   → 20
 *     {numeroCuotas} Cuotas en Total                                  →  5
 *
 * La misma tarjeta decía «5 Cuotas en Total» y «20 pagos» para un plan de 5
 * meses cobrado semanalmente. La matemática estaba bien —`cuotasTotales =
 * ceil(meses * factorFrecuencia)`, y 5 meses semanales son 20 cuotas— y el
 * `monto` enviado también. Lo único mal era el rótulo, que es justamente lo
 * que lee quien vende.
 *
 * Se arregló de dos maneras a la vez: el rótulo lee ahora
 * `resumenFinanciero.numeroCuotas`, y el estado se llama `mesesPlan`, que es
 * lo que de verdad contiene. La trampa era el nombre.
 *
 * ── Por qué una centinela ───────────────────────────────────────────────────
 *
 * Porque no falla. Las cuotas se crean bien en el backend (20 de 40.000 que
 * suman los 800.000 financiados, comprobado contra la API), así que ninguna
 * prueba de dinero se entera: la pantalla simplemente dice otro número.
 *
 * Comprobada al revés: volviendo a poner `{mesesPlan} Cuotas en Total` la
 * prueba falla.
 */
const ARCHIVO = path.join(
  process.cwd(),
  'components',
  'creditos',
  'CreacionCreditoArticulo.tsx',
)

describe('los meses del plan no son el número de cuotas', () => {
  const fuente = sinComentarios(fs.readFileSync(ARCHIVO, 'utf8'))

  it('ningún rótulo de cuotas imprime la variable de meses', () => {
    const rotulos = [...fuente.matchAll(/\{([^{}]+)\}\s*(?:Cuotas|cuotas|pagos)/g)].map(
      (m) => m[1].trim(),
    )

    expect(rotulos.length).toBeGreaterThan(0)
    for (const expresion of rotulos) {
      expect(expresion).not.toMatch(/\bmesesPlan\b/)
      expect(expresion).not.toMatch(/\bplazoMeses\b/)
    }
  })

  it('el plazo en meses no se llama numeroCuotas', () => {
    expect(fuente).not.toMatch(/useState[^(]*\(\s*\)?[^)]*\)\s*;?\s*\/\/\s*meses/)
    expect(fuente).not.toMatch(/\[\s*numeroCuotas\s*,/)
  })

  it('las cuotas totales siguen derivándose de los meses por la frecuencia', () => {
    expect(fuente).toMatch(/Math\.ceil\(\s*mesesPlan\s*\*\s*factorFrecuencia\s*\)/)
  })
})
