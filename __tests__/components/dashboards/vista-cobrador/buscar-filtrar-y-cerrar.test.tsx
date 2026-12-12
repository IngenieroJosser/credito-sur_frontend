import { fireEvent, screen, waitFor } from '@testing-library/react'
import {
  jornadaActivada,
  jornadaConObligaciones,
  limpiar,
  montar,
  obligacion,
  segundaObligacion,
  servicios,
  sesionDeCobrador,
} from './arnes'

/** Buscar, filtrar y cerrar la jornada: lo que el cobrador hace sin tocar dinero. */
describe('VistaCobrador: buscar, filtrar y cerrar la jornada', () => {
  beforeEach(() => {
    limpiar()
    sesionDeCobrador()
    jornadaConObligaciones([obligacion(), segundaObligacion()])
    jornadaActivada()
  })

  function campoDeBusqueda() {
    return screen.getByPlaceholderText(/Buscar cliente/)
  }

  it.each([
    { termino: 'Lucía', esperado: 'Lucía Gómez', ausente: 'Pedro Pérez', nombre: 'por nombre' },
    { termino: 'Calle 2', esperado: 'Lucía Gómez', ausente: 'Pedro Pérez', nombre: 'por dirección' },
    { termino: 'pedro', esperado: 'Pedro Pérez', ausente: 'Lucía Gómez', nombre: 'sin distinguir mayúsculas' },
  ])('la búsqueda $nombre deja solo al cliente que coincide', async ({ termino, esperado, ausente }) => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    fireEvent.change(campoDeBusqueda(), { target: { value: termino } })

    expect(screen.getByText(esperado)).toBeInTheDocument()
    expect(screen.queryByText(ausente)).not.toBeInTheDocument()
  })

  it('una búsqueda sin resultados vacía la lista sin romper la pantalla', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    fireEvent.change(campoDeBusqueda(), { target: { value: 'nadie se llama así' } })

    expect(screen.queryByText('Pedro Pérez')).not.toBeInTheDocument()
    expect(screen.queryByText('Lucía Gómez')).not.toBeInTheDocument()
    // Las cifras de la jornada siguen siendo las de la jornada, no las del filtro.
    expect(screen.getByText(/Meta:/)).toHaveTextContent(/\$\s*100\.000/)
  })

  it('al borrar la búsqueda vuelven los dos clientes', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    fireEvent.change(campoDeBusqueda(), { target: { value: 'Lucía' } })
    fireEvent.change(campoDeBusqueda(), { target: { value: '' } })

    expect(screen.getByText('Pedro Pérez')).toBeInTheDocument()
    expect(screen.getByText('Lucía Gómez')).toBeInTheDocument()
  })

  it('el cierre de jornada pide confirmación y enseña las cifras del día', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Completar jornada')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Completar jornada'))

    await waitFor(() => expect(screen.getByText('Finalizar ruta del día')).toBeInTheDocument())
    expect(screen.getByText(/Ningún cliente fue cobrado hoy/)).toBeInTheDocument()
    expect(screen.getByText('Meta cobro')).toBeInTheDocument()
    expect(screen.getByText('Programados')).toBeInTheDocument()
    expect(screen.getByText('Cancelar')).toBeInTheDocument()
    expect(screen.getByText('Confirmar')).toBeInTheDocument()
  })

  it('cancelar el cierre no cierra nada', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Completar jornada')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Completar jornada'))
    await waitFor(() => expect(screen.getByText('Finalizar ruta del día')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Cancelar'))

    await waitFor(() =>
      expect(screen.queryByText('Finalizar ruta del día')).not.toBeInTheDocument(),
    )
    expect(servicios.routes.cerrarJornadaRegularizada).not.toHaveBeenCalled()
    // La jornada sigue abierta: el botón vuelve a ofrecer completarla.
    expect(screen.getByText('Completar jornada')).toBeInTheDocument()
  })

  it('con la jornada sin activar no se puede cerrar', async () => {
    jornadaActivada(false)
    montar()
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Jornada sin activar'))

    expect(screen.queryByText('Finalizar ruta del día')).not.toBeInTheDocument()
  })
})
