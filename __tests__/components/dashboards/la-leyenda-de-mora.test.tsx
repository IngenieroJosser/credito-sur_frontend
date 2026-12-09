import fs from 'fs'
import path from 'path'
import { render } from '@testing-library/react'
import { LeyendaDeNivelDeMora } from '@/components/dashboards/shared/LeyendaDeNivelDeMora'

/**
 * La leyenda de la lista de ruta dice lo mismo que antes, y en un solo sitio.
 *
 * Estaba escrita a mano en `VistaCobrador` y en `SupervisorCobroView`, 22
 * lineas significativas IDENTICAS en las dos. Comprobado antes de unificarlas:
 * no habia ni una diferencia, asi que el cobrador y el supervisor veian lo
 * mismo porque es la misma leyenda.
 *
 * Esta prueba fija las dos cosas que la unificacion no puede cambiar:
 *
 *  1. los cinco niveles, en orden, con su etiqueta y su punto de color;
 *  2. que ninguna de las dos pantallas la vuelva a escribir a mano.
 *
 * Las clases del chip van en el ORDEN que produce el componente, no en el que
 * tenia el JSX de antes: es el mismo conjunto de utilidades de Tailwind y el
 * estilo resultante no cambia, solo el texto del atributo.
 */

const RAIZ = process.cwd()

const ESPERADO: [string, string, string][] = [
  ['Mínimo', 'bg-emerald-500', 'bg-emerald-50 border-emerald-500/20'],
  ['Leve', 'bg-blue-500', 'bg-blue-50 border-blue-500/20'],
  ['Precaución', 'bg-yellow-500', 'bg-yellow-50 border-yellow-500/20'],
  ['Moderado', 'bg-amber-500', 'bg-amber-50 border-amber-500/20'],
  ['Crítico', 'bg-rose-500', 'bg-rose-50 border-rose-500/20'],
]

describe('la leyenda de nivel de mora', () => {
  it('pinta los cinco niveles en orden, con su etiqueta y su punto', () => {
    const { container } = render(<LeyendaDeNivelDeMora />)
    const chips = Array.from(container.firstElementChild?.children ?? [])
    expect(chips).toHaveLength(5)

    chips.forEach((chip, i) => {
      const [etiqueta, punto, tinte] = ESPERADO[i]
      expect(chip.textContent).toBe(etiqueta)
      const clasesChip = chip.className.split(/\s+/)
      for (const c of tinte.split(' ')) expect(clasesChip).toContain(c)
      expect(chip.firstElementChild?.className).toContain(punto)
    })
  })

  it('conserva el envoltorio de la leyenda', () => {
    const { container } = render(<LeyendaDeNivelDeMora />)
    const clases = (container.firstElementChild as HTMLElement).className
    for (const c of [
      'flex',
      'flex-wrap',
      'gap-2',
      'text-[10px]',
      'font-black',
      'text-slate-600',
      'bg-white',
      'p-3',
      'rounded-xl',
      'border',
      'border-slate-200',
      'shadow-sm',
      'uppercase',
      'tracking-tighter',
    ]) {
      expect(clases.split(/\s+/)).toContain(c)
    }
  })

  it('ninguna pantalla vuelve a escribirla a mano', () => {
    /*
     * El piso es la propia leyenda: si el barrido no encontrara los archivos,
     * esta prueba pasaria en vacio. Por eso se comprueba primero que los dos
     * los esta leyendo de verdad y que los dos usan el componente.
     */
    const pantallas = [
      'components/dashboards/VistaCobrador.tsx',
      'components/dashboards/SupervisorCobroView.tsx',
    ]
    for (const rel of pantallas) {
      const texto = fs.readFileSync(path.join(RAIZ, rel), 'utf8')
      expect(texto).toContain('<LeyendaDeNivelDeMora />')
      expect(texto).not.toContain('<span>Precaución</span>')
      expect(texto).not.toContain('tracking-tighter">')
    }
  })
})
