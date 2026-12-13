import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { serieAlCorte, TransactionalHighDetailChart } from '@/components/ui/TransactionalHighDetailChart'

describe('lectura de series financieras', () => {
  it('no presenta días o meses posteriores al corte del tablero como una caída', () => {
    const puntos = Array.from({ length: 31 }, (_, i) => ({ label: String(i), value: 0 }))
    // Bogotá, miércoles 4 de marzo.
    expect(serieAlCorte(puntos, 'month', '2026-03-04')).toHaveLength(4)
    expect(serieAlCorte(puntos, 'week', '2026-03-04')).toHaveLength(4)
    expect(serieAlCorte(puntos, 'year', '2026-03-04')).toHaveLength(3)
    expect(serieAlCorte(puntos, undefined, '2026-03-04')).toHaveLength(31)
  })

  it('conserva los egresos sin ingresos y permite recorrer los puntos con el teclado', () => {
    render(<TransactionalHighDetailChart type="double" data={[
      { label: 'Lunes', value: 0, secondaryValue: 12000 },
      { label: 'Martes', value: 0, secondaryValue: 36000 },
    ]} />)
    const lectura = screen.getByRole('status')
    const grafica = screen.getByRole('slider')
    expect(lectura.textContent).toContain('36.000')
    fireEvent.keyDown(grafica, { key: 'ArrowLeft' })
    expect(lectura.textContent).toContain('12.000')
    fireEvent.keyDown(grafica, { key: 'End' })
    expect(lectura.textContent).toContain('36.000')
  })

  it('no recorta el cumplimiento por encima de la meta', () => {
    render(<TransactionalHighDetailChart data={[{ label: 'Hoy', value: 150000, target: 100000 }]} />)
    expect(screen.getByRole('status').textContent).toMatch(/150[,.]?0*\s*%/)
  })

  it('sin jornada conserva lo cobrado, sin meta ni porcentaje', () => {
    render(<TransactionalHighDetailChart data={[
      { label: 'Sábado', value: 45000, target: 50000 },
      { label: 'Domingo', value: 12500, target: 0, diaNoLaboral: true },
    ]} />)
    const lectura = screen.getByRole('status')
    expect(lectura.textContent).toContain('12.500')
    expect(lectura.textContent).toContain('sin jornada')
    expect(lectura.textContent).not.toMatch(/Meta|cumplimiento/)
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowLeft' })
    expect(lectura.textContent).toContain('50.000')
  })

  it('sin datos no inventa ceros', () => {
    const { container } = render(<TransactionalHighDetailChart data={[]} />)
    expect(container.textContent).not.toContain('$')
    expect(container.textContent).toContain('No hay datos')
  })
})
