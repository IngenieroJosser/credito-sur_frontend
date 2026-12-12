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

/**
 * La pestaña «Mis clientes»: todo lo asignado, no solo la jornada de hoy.
 *
 * Se caracteriza aparte porque es la responsabilidad que se saco del componente
 * a `hooks/use-mis-creditos-asignados.ts`, y sin estas pruebas la extraccion no
 * estaria respaldada por nada: las otras cinco suites no entran en esta pestaña.
 */
describe('VistaCobrador: la pestaña «Mis clientes»', () => {
  beforeEach(() => {
    limpiar()
    sesionDeCobrador()
    jornadaConObligaciones([obligacion(), segundaObligacion()])
    jornadaActivada()
  })

  it('no carga nada hasta que se abre la pestaña', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    expect(screen.queryByText('Mis clientes', { selector: 'h3' })).not.toBeInTheDocument()
  })

  it('al abrirla enseña los clientes asignados', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Mis clientes'))

    await waitFor(() => expect(screen.getAllByText('Pedro Pérez').length).toBeGreaterThan(1))
    expect(screen.getAllByText('Lucía Gómez').length).toBeGreaterThan(1)
  })

  it('en esta pestaña NO se puede cobrar: solo se consulta el estado', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    const pagosEnLaJornada = screen.getAllByText('Pago').length
    fireEvent.click(screen.getByText('Mis clientes'))
    await waitFor(() => expect(screen.getAllByText('Pedro Pérez').length).toBeGreaterThan(1))

    // Las filas nuevas traen «Estado» y ninguna trae «Pago» ni «Abono»: los
    // botones de dinero siguen siendo los mismos de la jornada, ni uno más.
    expect(screen.getAllByText('Pago')).toHaveLength(pagosEnLaJornada)
    expect(screen.getAllByText('Estado').length).toBeGreaterThan(pagosEnLaJornada)
  })

  it('la búsqueda también filtra esta pestaña', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Mis clientes'))
    await waitFor(() => expect(screen.getAllByText('Pedro Pérez').length).toBeGreaterThan(1))

    fireEvent.change(screen.getByPlaceholderText(/Buscar cliente/), {
      target: { value: 'Lucía' },
    })

    expect(screen.queryByText('Pedro Pérez')).not.toBeInTheDocument()
    expect(screen.getAllByText('Lucía Gómez').length).toBeGreaterThan(0)
  })

  it('si no hay nada asignado lo dice, en vez de dejar el hueco en blanco', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    fireEvent.click(screen.getByText('Mis clientes'))
    await waitFor(() => expect(screen.getAllByText('Pedro Pérez').length).toBeGreaterThan(1))

    fireEvent.change(screen.getByPlaceholderText(/Buscar cliente/), {
      target: { value: 'nadie' },
    })

    expect(screen.getByText(/No se encontraron clientes asignados/)).toBeInTheDocument()
  })

  it('si la carga de la pestaña falla, la jornada sigue en pantalla', async () => {
    servicios.prestamos.obtenerCuotasDeVarios.mockRejectedValue(new Error('500'))
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Mis clientes'))
    await new Promise((resolver) => setTimeout(resolver, 60))

    expect(screen.getByText('Ruta Norte')).toBeInTheDocument()
    expect(servicios.router.replace).not.toHaveBeenCalled()
  })
})
