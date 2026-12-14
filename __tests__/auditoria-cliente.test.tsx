import { render, screen } from '@testing-library/react'
import CambiosCliente from '@/components/auditoria/CambiosCliente'

const registro = {
  id: 'evento', usuarioId: 'actor', accion: 'ACTUALIZAR_CLIENTE',
  entidad: 'Cliente', entidadId: 'cliente', creadoEn: '2026-12-12T17:00:00Z',
}

it('muestra cambios reales, sin exponer identificadores de soportes', () => {
  render(<CambiosCliente registro={{
    ...registro,
    valoresAnteriores: { telefono: '123', correo: 'a@example.test', archivos: ['interno-1'] },
    valoresNuevos: { telefono: '123', correo: null, archivos: ['interno-2'] },
  }} />)
  expect(screen.queryByText('Teléfono')).toBeNull()
  expect(screen.getByText('a@example.test')).toBeTruthy()
  expect(screen.getByText('Sin dato')).toBeTruthy()
  expect(screen.getByText(/Se reemplazaron soportes/)).toBeTruthy()
  expect(screen.queryByText(/interno-/)).toBeNull()
})

it('no atribuye diferencias a registros antiguos sin evidencia', () => {
  render(<CambiosCliente registro={registro} />)
  expect(screen.getByText(/no permite identificar diferencias/)).toBeTruthy()
})
