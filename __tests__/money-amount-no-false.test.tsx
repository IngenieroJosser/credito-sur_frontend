import { render, screen } from '@testing-library/react'
import React from 'react'
import MoneyAmount from '@/components/contable/MoneyAmount'

/**
 * Que un importe de $ 0 no se pinte como «false$ 0».
 *
 * El defecto: el prefijo de signo se construía con
 * `(!isNeutro && (isPerdida ? '- ' : '+ ')) + formatCurrency(abs)`.
 * Con importe cero, el AND devolvía el booleano `false` —no una cadena— y
 * `false + '$ 0'` concatenaba la cadena «false$ 0». Solo ocurría cuando el
 * valor era exactamente cero: los días sin movimientos, las tres tarjetas
 * de Gestión Contable (Ingresos, Gastos, Cuotas Iniciales) salían con el
 * «false» pegado a la cifra.
 *
 * Esta prueba renderiza el componente de verdad y comprueba el texto
 * visible para cada estado, para que el arreglo no vuelva a romperse
 * desde otra copia del prefijo.
 */
describe('MoneyAmount', () => {
  it('muestra $ 0, sin «false» pegado, cuando el importe es cero', () => {
    const { container } = render(<MoneyAmount value={0} />)
    const texto = container.textContent || ''
    expect(texto).not.toMatch(/false/i)
    // formatCurrency de 0 con Intl es-CO/COP es «$ 0» (o «$ 0» con nbsp)
    expect(texto.replace(/\s/g, ' ')).toMatch(/\$\s*0/)
  })

  it('muestra $ 0 sin «false» también para gastos (meaning=expense) en cero', () => {
    const { container } = render(<MoneyAmount value={0} meaning="expense" />)
    const texto = container.textContent || ''
    expect(texto).not.toMatch(/false/i)
    expect(texto.replace(/\s/g, ' ')).toMatch(/\$\s*0/)
  })

  it('muestra el signo cuando el importe no es cero (positivo)', () => {
    const { container } = render(<MoneyAmount value={50000} />)
    const texto = (container.textContent || '').replace(/\s/g, ' ')
    expect(texto).toMatch(/\+\s*\$/)
    expect(texto).not.toMatch(/false/i)
  })

  it('muestra el signo menos para un gasto con importe', () => {
    const { container } = render(<MoneyAmount value={50000} meaning="expense" />)
    const texto = (container.textContent || '').replace(/\s/g, ' ')
    expect(texto).toMatch(/-\s*\$/)
    expect(texto).not.toMatch(/false/i)
  })

  it('muestra un guión, no $ 0, cuando el valor es null (dato no disponible)', () => {
    const { container } = render(<MoneyAmount value={null} />)
    const texto = container.textContent || ''
    expect(texto).toContain('—')
    expect(texto.replace(/\s/g, ' ')).not.toMatch(/\$\s*0/)
  })

  it('muestra un guión también para undefined', () => {
    const { container } = render(<MoneyAmount value={undefined} />)
    expect(container.textContent).toContain('—')
  })

  it('un valor negativo (meaning=signed) lleva el signo menos', () => {
    const { container } = render(<MoneyAmount value={-30000} />)
    const texto = (container.textContent || '').replace(/\s/g, ' ')
    expect(texto).toMatch(/-\s*\$/)
  })
})
