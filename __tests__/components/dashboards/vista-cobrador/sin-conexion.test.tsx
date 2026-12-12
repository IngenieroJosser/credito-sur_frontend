import { fireEvent, screen, waitFor } from '@testing-library/react'
import { hoy, jornadaActivada, limpiar, montar, servicios, sesionDeCobrador } from './arnes'

/**
 * Arranque EN FRÍO sin señal.
 *
 * El caso es el del cobrador que abre la aplicación en la calle sin haber
 * cargado la ruta antes: el detalle de la ruta no llega y la pantalla la
 * reconstruye desde la copia local de IndexedDB. Es el camino que menos se
 * ejercita y el que más duele cuando se rompe, porque el afectado está lejos.
 */

/** La copia local de un cobrador con un cliente, un crédito y una cuota viva. */
function copiaLocalConUnCliente() {
  servicios.offline.getAll.mockImplementation(async (almacen: string) => {
    if (almacen === 'rutas') {
      return [{ id: 'r-norte', nombre: 'Ruta Norte', cobradorId: 'u-cobrador' }]
    }
    if (almacen === 'clientes') {
      return [
        {
          id: 'c-1',
          nombres: 'Pedro',
          apellidos: 'Pérez',
          direccion: 'Calle 1',
          telefono: '3001112233',
          rutaId: 'r-norte',
          nivelRiesgo: 'BAJO',
        },
      ]
    }
    if (almacen === 'prestamos') {
      return [
        {
          id: 'p-1',
          clienteId: 'c-1',
          estado: 'ACTIVO',
          valorCuota: 50000,
          saldoPendiente: 500000,
          frecuenciaPago: 'DIARIO',
        },
      ]
    }
    if (almacen === 'cuotas') {
      return [
        {
          id: 'q-1',
          prestamoId: 'p-1',
          estado: 'PENDIENTE',
          monto: 50000,
          fechaVencimiento: hoy(),
        },
      ]
    }
    return []
  })
}

/** La red contesta el listado de rutas pero no el detalle: es el caso real. */
function sinRed() {
  servicios.rutas.obtenerRutas.mockResolvedValue([
    { id: 'r-norte', nombre: 'Ruta Norte', cobradorId: 'u-cobrador' },
  ])
  servicios.rutas.obtenerRutaPorId.mockRejectedValue(new Error('Network Error'))
  servicios.rutas.obtenerVisitasDelDia.mockRejectedValue(new Error('Network Error'))
}

describe('VistaCobrador: sin conexión', () => {
  beforeEach(() => {
    limpiar()
    sesionDeCobrador()
    servicios.pagos.registrarPago.mockResolvedValue({ id: 'pago-1', esOffline: true })
  })

  it('reconstruye la ruta y el cliente desde la copia local', async () => {
    sinRed()
    copiaLocalConUnCliente()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    expect(screen.getByText('Ruta Norte')).toBeInTheDocument()
    expect(screen.getByText('$ 50.000')).toBeInTheDocument()
    expect(screen.getByText('$ 500.000')).toBeInTheDocument()
    expect(screen.getByText(/Calle 1/)).toBeInTheDocument()
    // Los cuatro almacenes de la copia, no uno suelto.
    for (const almacen of ['rutas', 'clientes', 'prestamos', 'cuotas']) {
      expect(servicios.offline.getAll).toHaveBeenCalledWith(almacen)
    }
  })

  it('no usa la ruta de otro cobrador que haya quedado en la copia', async () => {
    sinRed()
    servicios.offline.getAll.mockImplementation(async (almacen: string) => {
      if (almacen === 'rutas') {
        return [{ id: 'r-sur', nombre: 'Ruta Sur', cobradorId: 'otro-cobrador' }]
      }
      if (almacen === 'clientes') {
        return [{ id: 'c-9', nombres: 'Ajena', apellidos: 'Cliente', rutaId: 'r-sur' }]
      }
      return []
    })
    montar()

    await waitFor(() => expect(servicios.offline.getAll).toHaveBeenCalledWith('rutas'))
    expect(screen.queryByText('Ajena Cliente')).not.toBeInTheDocument()
    expect(screen.queryByText('Ruta Sur')).not.toBeInTheDocument()
  })

  it('sin copia local no muestra clientes y no revienta', async () => {
    sinRed()
    servicios.offline.getAll.mockResolvedValue([])
    montar()

    await waitFor(() => expect(servicios.offline.getAll).toHaveBeenCalledWith('rutas'))
    await waitFor(() => expect(screen.getByText('Ana Cobradora')).toBeInTheDocument())
    expect(servicios.router.replace).not.toHaveBeenCalled()
  })

  it('si la copia local falla también, la pantalla sigue en pie', async () => {
    sinRed()
    servicios.offline.getAll.mockRejectedValue(new Error('IndexedDB cerrada'))
    montar()

    await waitFor(() => expect(servicios.offline.getAll).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('Ana Cobradora')).toBeInTheDocument())
    expect(servicios.router.replace).not.toHaveBeenCalled()
  })

  /**
   * La guarda del arreglo del arranque en frío.
   *
   * La visita reconstruida desde IndexedDB tiene que llevar el `cuotaId` de la
   * cuota viva. Sin él, `resolveCuotaIdLocal` no encuentra ninguno de los cinco
   * campos que busca y el cobro se corta con «Cuota no identificada… Recarga la
   * ruta e inténtalo de nuevo», que es exactamente lo que no se puede hacer en
   * la calle. Esta prueba lo comprueba por el único sitio donde se nota: el
   * pago que sale.
   */
  it('el pago hecho sin señal lleva la cuota de la copia local', async () => {
    sinRed()
    copiaLocalConUnCliente()
    jornadaActivada()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Completar jornada')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Pago'))
    fireEvent.click(screen.getByText('Confirmar Pago').closest('button') as HTMLButtonElement)

    await waitFor(() => expect(servicios.pagos.registrarPago).toHaveBeenCalledTimes(1))
    expect(servicios.pagos.registrarPago.mock.calls[0][0]).toMatchObject({
      prestamoId: 'p-1',
      clienteId: 'c-1',
      cuotaId: 'q-1',
      montoTotal: 50000,
    })
    expect(screen.queryByText(/Cuota no identificada/)).not.toBeInTheDocument()
  })

  /**
   * ── RESUELTO, y esta prueba cambió de significado ────────────────────────
   *
   * Antes esto era la caracterización del defecto: `rutaOperable` dependía de
   * `GET /routes/:id/activacion-hoy` con `cacheTTL: 0`, el `catch` se tragaba
   * el fallo y sin red la jornada quedaba «sin activar» aunque el cobrador la
   * hubiera activado por la mañana. Se veía la ruta, se veían los clientes y
   * no se podía cobrar.
   *
   * Lo que mide AHORA es el otro lado de la regla: sin respaldo local válido
   * —aquí no hay ninguno, porque `limpiar()` vacía `localStorage`— la pantalla
   * sigue bloqueada, que es el lado seguro. Un cobrador bloqueado llama a la
   * oficina; un cobrador cobrando sin autorización deja dinero sin respaldo.
   *
   * El caso con respaldo —el que desbloquea el cobro— está en
   * `cobrar-sin-senal.test.tsx`.
   */
  it('sin señal y sin respaldo la jornada queda «sin activar» y no se puede cobrar', async () => {
    sinRed()
    copiaLocalConUnCliente()
    servicios.routes.getActivacionHoy.mockRejectedValue(new Error('Network Error'))
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Pago'))

    expect(screen.queryByText('Registrar Pago')).not.toBeInTheDocument()
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })
})
