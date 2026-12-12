import { screen, waitFor } from '@testing-library/react'
import {
  COBRADOR,
  emitirEvento,
  eventosSuscritos,
  jornadaActivada,
  jornadaConObligaciones,
  limpiar,
  montar,
  obligacion,
  servicios,
  sesionDeCobrador,
} from './arnes'

/**
 * La sesión, el acceso y la vida de las suscripciones.
 *
 * Son los cuatro bordes que no se ven en pantalla pero deciden si el cobrador
 * entra, si ve la ruta que le toca, si se refresca cuando algo cambia y si al
 * salir deja temporizadores sueltos.
 */
describe('VistaCobrador: sesión, acceso y suscripciones', () => {
  beforeEach(() => {
    limpiar()
    jornadaConObligaciones([obligacion()])
    jornadaActivada()
  })

  it('sin token manda al login y no pide nada al servidor', async () => {
    montar()

    await waitFor(() => expect(servicios.router.replace).toHaveBeenCalledWith('/login'))
    expect(servicios.rutas.obtenerRutas).not.toHaveBeenCalled()
  })

  it('con token pero sin usuario guardado pide el perfil al servidor', async () => {
    localStorage.setItem('token', 'token-de-prueba')
    servicios.autenticacion.obtenerPerfil.mockResolvedValue(COBRADOR)
    montar()

    await waitFor(() => expect(servicios.autenticacion.obtenerPerfil).toHaveBeenCalled())
    // Y lo guarda, para no volver a pedirlo en el siguiente arranque.
    await waitFor(() => expect(localStorage.getItem('user')).toContain('u-cobrador'))
  })

  it('si el perfil responde 401, saca al cobrador al login', async () => {
    localStorage.setItem('token', 'token-vencido')
    servicios.autenticacion.obtenerPerfil.mockRejectedValue({
      status: 401,
      message: 'No autorizado',
    })
    montar()

    await waitFor(() => expect(servicios.router.replace).toHaveBeenCalledWith('/login'))
  })

  it('si el perfil falla por red, NO saca al cobrador', async () => {
    localStorage.setItem('token', 'token-de-prueba')
    servicios.autenticacion.obtenerPerfil.mockRejectedValue(new Error('Network Error'))
    montar()

    await waitFor(() => expect(servicios.autenticacion.obtenerPerfil).toHaveBeenCalled())
    expect(servicios.router.replace).not.toHaveBeenCalled()
  })

  it.each([
    ['SUPER_ADMINISTRADOR', '/admin'],
    ['COORDINADOR', '/coordinador'],
    ['SUPERVISOR', '/supervisor'],
    ['CONTADOR', '/contador/contable'],
  ])('un %s que entre por esta URL se va a %s', async (rol, destino) => {
    sesionDeCobrador({ ...COBRADOR, rol, id: 'u-intruso' })
    montar()

    await waitFor(() => expect(servicios.router.replace).toHaveBeenCalledWith(destino))
  })

  /**
   * Quién protege esta pantalla, medido.
   *
   * El componente **no** se cierra por su cuenta cuando el rol no es COBRADOR:
   * llama a `router.replace` y sigue pintando la vista del cobrador con lo que
   * el servidor le haya devuelto. Lo que impide ver la pantalla es la
   * NAVEGACIÓN, no una guarda de render.
   *
   * No es un agujero de datos -el `cobradorId` que viaja es el del propio
   * usuario y el backend sigue siendo la autoridad sobre qué ruta le toca-,
   * pero sí es una dependencia que conviene tener escrita: si alguien cambia el
   * redirector, esta pantalla se queda sin ninguna comprobación de rol.
   */
  it('la protección por rol es la navegación, no una guarda de render', async () => {
    sesionDeCobrador({ ...COBRADOR, rol: 'SUPERVISOR', id: 'u-intruso' })
    montar()

    await waitFor(() => expect(servicios.router.replace).toHaveBeenCalledWith('/supervisor'))
    // El doble del router no navega, así que se ve lo que el componente haría
    // si la navegación no llegara: la pantalla del cobrador, pintada.
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
  })

  /**
   * Medido, no supuesto: el redirigido TODAVÍA pide una ruta.
   *
   * `setUserSession(user)` corre antes de comprobar el rol, y la carga de la
   * ruta cuelga de ese estado, así que el `router.replace` no la detiene: sale
   * un `GET /routes?cobradorId=…&limit=1`. No es una fuga -el `cobradorId` es
   * el del propio intruso, y el backend sigue siendo la autoridad-, pero es una
   * petición que no debería existir y queda grabada para que, si alguien mueve
   * el orden de ese efecto, se note en qué dirección.
   */
  it('el redirigido pide una ruta, y la pide con SU propio id', async () => {
    sesionDeCobrador({ ...COBRADOR, rol: 'SUPERVISOR', id: 'u-intruso' })
    montar()

    await waitFor(() => expect(servicios.router.replace).toHaveBeenCalledWith('/supervisor'))
    await waitFor(() => expect(servicios.rutas.obtenerRutas).toHaveBeenCalledTimes(1))
    expect(servicios.rutas.obtenerRutas).toHaveBeenCalledWith({
      cobradorId: 'u-intruso',
      limit: 1,
    })
  })

  it('se suscribe a los cinco eventos de tiempo real', async () => {
    sesionDeCobrador()
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    expect(eventosSuscritos()).toEqual([
      'dashboards_actualizados',
      'jornadas_actualizadas',
      'pagos_actualizados',
      'prestamos_actualizados',
      'rutas_actualizadas',
    ])
  })

  it('un pago de otro dispositivo vuelve a pedir la jornada', async () => {
    sesionDeCobrador()
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    const antes = servicios.rutas.obtenerVisitasDelDia.mock.calls.length
    await emitirEvento('pagos_actualizados', { rutaId: 'r-norte' })

    await waitFor(() =>
      expect(servicios.rutas.obtenerVisitasDelDia.mock.calls.length).toBeGreaterThan(antes),
    )
  })

  it('una reasignación de ruta vuelve a comprobar la activación', async () => {
    sesionDeCobrador()
    montar()
    await waitFor(() => expect(screen.getByText('Completar jornada')).toBeInTheDocument())

    const antes = servicios.routes.getActivacionHoy.mock.calls.length
    await emitirEvento('rutas_actualizadas', { rutaId: 'r-norte' })

    await waitFor(() =>
      expect(servicios.routes.getActivacionHoy.mock.calls.length).toBeGreaterThan(antes),
    )
  })

  it('si la ruta se reasigna a otro cobrador, la pantalla se queda sin clientes', async () => {
    sesionDeCobrador()
    montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    // El coordinador le quita la ruta: el listado del cobrador ya no trae ninguna.
    servicios.rutas.obtenerRutas.mockResolvedValue([])
    await emitirEvento('rutas_actualizadas', { rutaId: 'r-norte' })

    await waitFor(() => expect(screen.queryByText('Pedro Pérez')).not.toBeInTheDocument())
  })

  it('al desmontar no queda nada que siga pidiendo datos', async () => {
    sesionDeCobrador()
    const { unmount } = montar()
    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())

    unmount()
    const llamadasTrasSalir = servicios.rutas.obtenerVisitasDelDia.mock.calls.length

    // Un evento que llegue después de salir no debe disparar ninguna carga ni
    // avisar de ningún error: si quedara una suscripción viva, React avisaría de
    // una actualización sobre un componente desmontado.
    await emitirEvento('pagos_actualizados', { rutaId: 'r-norte' })
    await new Promise((resolver) => setTimeout(resolver, 50))

    expect(servicios.rutas.obtenerVisitasDelDia.mock.calls).toHaveLength(llamadasTrasSalir)
    expect(document.body.textContent).toBe('')
  })
})
