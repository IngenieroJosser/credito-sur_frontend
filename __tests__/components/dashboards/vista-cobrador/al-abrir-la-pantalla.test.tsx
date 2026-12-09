import { screen, waitFor } from '@testing-library/react'
import {
  jornadaConObligaciones,
  limpiar,
  montar,
  obligacion,
  segundaObligacion,
  servicios,
  sesionDeCobrador,
} from './arnes'

/**
 * Lo que el cobrador ve al abrir la pantalla, y de dónde sale cada cifra.
 *
 * Caracterización por COMPORTAMIENTO: se comprueba el texto que queda en
 * pantalla y las llamadas que salen, nunca el código fuente del componente.
 */
describe('VistaCobrador: al abrir la pantalla', () => {
  beforeEach(() => {
    limpiar()
    sesionDeCobrador()
  })

  it('pide la ruta del cobrador de la sesión, su detalle y las visitas del día', async () => {
    jornadaConObligaciones([obligacion()])
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    expect(servicios.rutas.obtenerRutas).toHaveBeenCalledWith({
      cobradorId: 'u-cobrador',
      limit: 1,
    })
    expect(servicios.rutas.obtenerRutaPorId).toHaveBeenCalledWith('r-norte')
    // La fecha es la clave del día en Bogotá, no la del reloj del dispositivo.
    expect(servicios.rutas.obtenerVisitasDelDia).toHaveBeenCalledWith(
      'r-norte',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    )
  })

  it('muestra el nombre del cobrador de la sesión, su rol y sus iniciales', async () => {
    jornadaConObligaciones([])
    montar()

    await waitFor(() => expect(screen.getByText('Ana Cobradora')).toBeInTheDocument())
    expect(screen.getByText('Cobrador')).toBeInTheDocument()
    expect(screen.getByText('AC')).toBeInTheDocument()
  })

  it('muestra el nombre de la ruta asignada', async () => {
    jornadaConObligaciones([obligacion()])
    montar()

    await waitFor(() => expect(screen.getByText('Ruta Norte')).toBeInTheDocument())
  })

  it('pinta cada cliente con su cuota, su saldo y sus datos de contacto', async () => {
    jornadaConObligaciones([obligacion()])
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    // Las dos cifras de dinero de la fila, con el formato de pesos del producto.
    expect(screen.getByText('$ 50.000')).toBeInTheDocument()
    expect(screen.getByText('$ 500.000')).toBeInTheDocument()
    expect(screen.getByText(/Calle 1/)).toBeInTheDocument()
    expect(screen.getByText(/3001112233/)).toBeInTheDocument()
    // Y las cuatro acciones que puede hacer sobre ese cliente.
    for (const accion of ['Pago', 'Abono', 'Estado', 'Repro.']) {
      expect(screen.getByText(accion)).toBeInTheDocument()
    }
  })

  it('lista a cada cliente de la jornada una sola vez', async () => {
    jornadaConObligaciones([obligacion(), segundaObligacion()])
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    expect(screen.getAllByText('Pedro Pérez')).toHaveLength(1)
    expect(screen.getAllByText('Lucía Gómez')).toHaveLength(1)
  })

  it('la meta del día es la suma de lo exigible de cada obligación', async () => {
    jornadaConObligaciones([obligacion(), segundaObligacion()])
    montar()

    await waitFor(() => expect(screen.getByText('Lucía Gómez')).toBeInTheDocument())
    // Dos obligaciones de 50.000. La cifra sale de las obligaciones, no del
    // `resumen.meta` que manda el servidor.
    expect(screen.getByText(/Meta:/)).toHaveTextContent(/\$\s*100\.000/)
  })

  it('con la jornada vacía no muestra ningún cliente y no revienta', async () => {
    jornadaConObligaciones([])
    montar()

    await waitFor(() => expect(servicios.rutas.obtenerVisitasDelDia).toHaveBeenCalled())
    expect(screen.queryByText('Pedro Pérez')).not.toBeInTheDocument()
    expect(screen.getByText('Ana Cobradora')).toBeInTheDocument()
  })

  it('sin ruta asignada no pide el detalle de ninguna ruta', async () => {
    servicios.rutas.obtenerRutas.mockResolvedValue([])
    montar()

    await waitFor(() => expect(servicios.rutas.obtenerRutas).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('Ana Cobradora')).toBeInTheDocument())
    expect(servicios.rutas.obtenerRutaPorId).not.toHaveBeenCalled()
    expect(servicios.router.replace).not.toHaveBeenCalled()
  })

  it('si el detalle de la ruta falla, la pantalla sigue en pie y no echa al cobrador', async () => {
    servicios.rutas.obtenerRutas.mockResolvedValue([
      { id: 'r-norte', nombre: 'Ruta Norte', cobradorId: 'u-cobrador' },
    ])
    servicios.rutas.obtenerRutaPorId.mockRejectedValue(new Error('500'))
    montar()

    await waitFor(() => expect(servicios.rutas.obtenerRutaPorId).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('Ana Cobradora')).toBeInTheDocument())
    expect(servicios.router.replace).not.toHaveBeenCalled()
  })

  it('si fallan las visitas del día pero la ruta llega, no se cae', async () => {
    jornadaConObligaciones([obligacion()])
    servicios.rutas.obtenerVisitasDelDia.mockRejectedValue(new Error('timeout'))
    montar()

    await waitFor(() => expect(servicios.rutas.obtenerVisitasDelDia).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('Ruta Norte')).toBeInTheDocument())
    expect(servicios.router.replace).not.toHaveBeenCalled()
  })
})
