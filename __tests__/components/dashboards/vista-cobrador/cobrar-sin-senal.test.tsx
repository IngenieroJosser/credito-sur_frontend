import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import {
  hoy,
  jornadaActivada,
  jornadaConObligaciones,
  limpiar,
  montar,
  obligacion,
  servicios,
  sesionDeCobrador,
} from './arnes'

/**
 * Cobrar sin señal con la jornada YA activada.
 *
 * Lo que antes pasaba: `refreshActivacionHoy` pedía `activacion-hoy`, la
 * petición fallaba sin red, el `catch` se la tragaba y `rutaActivadaHoy` se
 * quedaba en `false`. El cobrador que había activado su ruta por la mañana se
 * quedaba sin poder cobrar al entrar en una zona sin cobertura, y no había
 * forma de desbloquearlo desde la calle.
 *
 * Lo que decide ahora: el respaldo local de
 * `lib/offline/activacion-de-jornada.ts`, que solo guarda lo que el SERVIDOR
 * confirmó y solo vale para el mismo usuario, la misma ruta y el mismo día de
 * Bogotá. Las cuatro condiciones de la regla tienen sus propias pruebas en
 * `__tests__/lib/activacion-de-jornada.test.ts`; aquí se comprueba lo que la
 * PANTALLA hace con ellas, que es lo que el cobrador ve.
 *
 * ── La limitación, dicha a propósito ────────────────────────────────────────
 *
 * Si le revocan el permiso o le reasignan la ruta mientras está sin conexión,
 * el aparato no puede enterarse y le seguirá dejando cobrar. Es inherente a
 * trabajar desconectado. Lo que sí se comprueba aquí es que al recuperar la
 * señal manda el servidor (última prueba) y que los pagos ya encolados NO se
 * borran por eso: los valida el backend al sincronizar.
 */

/*
 * El estado de la red, controlado a mano.
 *
 * El hook real confirma con un ping a `/health`, que en jsdom no llega a
 * ningun sitio. El doble es un HOOK de verdad -con su estado y sus oyentes de
 * `online`/`offline`- y no una constante: sin eso, cambiar `hayRed` no vuelve
 * a pintar y el efecto de reconexion no se dispara nunca.
 */
let hayRed = false
jest.mock('@/hooks/use-online-status', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react')
  return {
    useOnlineStatus: () => {
      const [valor, setValor] = React.useState(() => hayRed)
      React.useEffect(() => {
        const avisar = () => setValor(hayRed)
        window.addEventListener('online', avisar)
        window.addEventListener('offline', avisar)
        return () => {
          window.removeEventListener('online', avisar)
          window.removeEventListener('offline', avisar)
        }
      }, [])
      return valor
    },
  }
})

const CLAVE = 'credisur:activacion-jornada:u-cobrador:r-norte'

/** Deja en el aparato lo que el servidor confirmó, como si fuera de antes. */
function respaldoGuardado(
  parciales: { usuarioId?: string; rutaId?: string; claveDia?: string; operable?: boolean } = {},
) {
  const usuarioId = parciales.usuarioId ?? 'u-cobrador'
  const rutaId = parciales.rutaId ?? 'r-norte'
  const claveDia = parciales.claveDia ?? hoy()
  const operable = parciales.operable ?? true
  localStorage.setItem(
    `credisur:activacion-jornada:${usuarioId}:${rutaId}`,
    JSON.stringify({
      claveDia,
      activada: true,
      operable,
      guardadaEn: new Date().toISOString(),
    }),
  )
  localStorage.setItem('credisur:activacion-jornada:tope-fecha', claveDia)
}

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
  hayRed = false
  servicios.rutas.obtenerRutas.mockResolvedValue([
    { id: 'r-norte', nombre: 'Ruta Norte', cobradorId: 'u-cobrador' },
  ])
  servicios.rutas.obtenerRutaPorId.mockRejectedValue(new Error('Network Error'))
  servicios.rutas.obtenerVisitasDelDia.mockRejectedValue(new Error('Network Error'))
  servicios.routes.getActivacionHoy.mockRejectedValue(new Error('Network Error'))
}

describe('VistaCobrador: la jornada activada sobrevive a la desconexión', () => {
  beforeEach(() => {
    limpiar()
    hayRed = true
    sesionDeCobrador()
    servicios.pagos.registrarPago.mockResolvedValue({ id: 'pago-1', esOffline: true })
  })

  it('guarda en el aparato lo que el servidor confirma', async () => {
    jornadaConObligaciones([obligacion()])
    jornadaActivada()
    montar()

    await waitFor(() => expect(localStorage.getItem(CLAVE)).toBeTruthy())
    expect(JSON.parse(localStorage.getItem(CLAVE) as string)).toMatchObject({
      claveDia: hoy(),
      activada: true,
      operable: true,
    })
  })

  /**
   * El «no» también se guarda, y esto no es simetría por gusto.
   *
   * Si solo se guardara el «sí», el respaldo de esta mañana seguiría diciendo
   * que la ruta está activa después de que el servidor dijera que no, y al
   * cortarse la conexión reviviría una autorización ya retirada.
   */
  it('guarda también el «no» del servidor', async () => {
    jornadaConObligaciones([obligacion()])
    jornadaActivada(false)
    montar()

    await waitFor(() => expect(localStorage.getItem(CLAVE)).toBeTruthy())
    expect(JSON.parse(localStorage.getItem(CLAVE) as string)).toMatchObject({
      activada: false,
      operable: false,
    })
  })

  it('con el respaldo de hoy cobra sin señal, y se le dice que está sin conexión', async () => {
    respaldoGuardado()
    sinRed()
    copiaLocalConUnCliente()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() =>
      expect(screen.getByText('Completar jornada (sin conexión)')).toBeInTheDocument(),
    )
    expect(screen.queryByText('Jornada sin activar')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Pago'))
    fireEvent.click(screen.getByText('Confirmar Pago').closest('button') as HTMLButtonElement)

    await waitFor(() => expect(servicios.pagos.registrarPago).toHaveBeenCalledTimes(1))
    expect(servicios.pagos.registrarPago.mock.calls[0][0]).toMatchObject({
      prestamoId: 'p-1',
      clienteId: 'c-1',
      cuotaId: 'q-1',
      montoTotal: 50000,
    })
  })

  it('el respaldo de OTRO cobrador en el mismo aparato no abre nada', async () => {
    respaldoGuardado({ usuarioId: 'u-otro' })
    sinRed()
    copiaLocalConUnCliente()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Pago'))
    expect(screen.queryByText('Registrar Pago')).not.toBeInTheDocument()
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  it('el respaldo de AYER no sirve para hoy', async () => {
    respaldoGuardado({ claveDia: '2026-03-09' })
    sinRed()
    copiaLocalConUnCliente()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  it('el respaldo de OTRA ruta no abre esta', async () => {
    respaldoGuardado({ rutaId: 'r-sur' })
    sinRed()
    copiaLocalConUnCliente()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())
  })

  it('un respaldo que dice que NO es operable sigue bloqueando', async () => {
    respaldoGuardado({ operable: false })
    sinRed()
    copiaLocalConUnCliente()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  /**
   * Al recuperar la señal manda el servidor.
   *
   * Es la primera oportunidad de enterarse de una revocación ocurrida mientras
   * no había conexión. Lo que NO pasa: los pagos encolados no se borran. Esta
   * prueba lo comprueba por el único sitio donde se vería, la cola offline.
   */
  it('al volver la conexión manda el servidor y el pago encolado no se borra', async () => {
    respaldoGuardado()
    sinRed()
    copiaLocalConUnCliente()
    montar()

    await waitFor(() =>
      expect(screen.getByText('Completar jornada (sin conexión)')).toBeInTheDocument(),
    )

    fireEvent.click(screen.getByText('Pago'))
    fireEvent.click(screen.getByText('Confirmar Pago').closest('button') as HTMLButtonElement)
    await waitFor(() => expect(servicios.pagos.registrarPago).toHaveBeenCalledTimes(1))

    /* Vuelve la señal y el servidor dice que ya no está activada. */
    servicios.routes.getActivacionHoy.mockReset()
    servicios.routes.getActivacionHoy.mockResolvedValue({
      rutaId: 'r-norte',
      activadaHoy: false,
      operableHoy: false,
      diaNoLaboral: false,
    })
    hayRed = true
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(servicios.routes.getActivacionHoy).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())
    expect(JSON.parse(localStorage.getItem(CLAVE) as string)).toMatchObject({ operable: false })

    /* Nada borró la cola: el backend decide al sincronizar. */
    for (const nombre of Object.keys(servicios.offline)) {
      if (/clear|delete|remove|borrar|limpiar/i.test(nombre)) {
        expect(servicios.offline[nombre]).not.toHaveBeenCalled()
      }
    }
  })
})
