/**
 * El respaldo de la activación de la jornada, caso por caso.
 *
 * Lo que se exige: que valga solo para el mismo usuario, la misma ruta y el
 * mismo día operativo, y que un reloj movido hacia atrás no reviva una
 * activación de otro día.
 */
import {
  guardarActivacionConfirmada,
  leerActivacionVigente,
  olvidarActivacion,
} from '@/lib/offline/activacion-de-jornada'

const HOY = '2026-12-09'
const AYER = '2026-12-08'

const COBRADOR = 'cob-1'
const OTRO_COBRADOR = 'cob-2'
const RUTA = 'ruta-1'
const OTRA_RUTA = 'ruta-2'

beforeEach(() => {
  window.localStorage.clear()
})

function confirmar(
  parcial: Partial<Parameters<typeof guardarActivacionConfirmada>[0]> = {},
) {
  guardarActivacionConfirmada({
    usuarioId: COBRADOR,
    rutaId: RUTA,
    claveDia: HOY,
    activada: true,
    operable: true,
    ...parcial,
  })
}

describe('lo que el servidor confirmó hoy vale sin conexión', () => {
  it('guardada hoy, la activación se recupera', () => {
    confirmar()
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({
      hay: true,
      activada: true,
      operable: true,
      claveDia: HOY,
      pendiente: false,
    })
  })

  it('se guarda también cuando el servidor dice que NO está activada', () => {
    // Si no se guardara el «no», al cortarse la conexión quedaría el «sí» de
    // antes y la pantalla abriría los controles sin autorización.
    confirmar({ activada: false, operable: false })
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({
      hay: true,
      activada: false,
      operable: false,
      claveDia: HOY,
      pendiente: false,
    })
  })

  it('una ruta activada pero no operable se recupera como no operable', () => {
    confirmar({ activada: true, operable: false })
    const leido = leerActivacionVigente({
      usuarioId: COBRADOR,
      rutaId: RUTA,
      claveDiaHoy: HOY,
    })
    expect(leido).toMatchObject({ hay: true, activada: true, operable: false })
  })
})

describe('aislamiento: el respaldo es de una persona y de una ruta', () => {
  it('otro cobrador en el mismo aparato no hereda la activación', () => {
    confirmar()
    expect(
      leerActivacionVigente({
        usuarioId: OTRO_COBRADOR,
        rutaId: RUTA,
        claveDiaHoy: HOY,
      }),
    ).toEqual({ hay: false, motivo: 'sin-registro' })
  })

  it('la activación de una ruta no sirve para otra', () => {
    confirmar()
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: OTRA_RUTA, claveDiaHoy: HOY }),
    ).toEqual({ hay: false, motivo: 'sin-registro' })
  })

  it('sin usuario no hay respaldo', () => {
    confirmar()
    expect(
      leerActivacionVigente({ usuarioId: null, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({ hay: false, motivo: 'sin-usuario' })
  })

  it('sin usuario tampoco se guarda nada', () => {
    confirmar({ usuarioId: null })
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({ hay: false, motivo: 'sin-registro' })
  })
})

describe('la activación caduca con la jornada', () => {
  it('la de ayer no vale hoy', () => {
    confirmar({ claveDia: AYER })
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({ hay: false, motivo: 'otro-dia' })
  })

  it('olvidarla la quita, para el cierre de sesión', () => {
    confirmar()
    olvidarActivacion(COBRADOR, RUTA)
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({ hay: false, motivo: 'sin-registro' })
  })
})

describe('el reloj del aparato', () => {
  it('moverlo hacia ADELANTE no abre nada: el registro deja de coincidir', () => {
    confirmar()
    expect(
      leerActivacionVigente({
        usuarioId: COBRADOR,
        rutaId: RUTA,
        claveDiaHoy: '2026-12-25',
      }),
    ).toEqual({ hay: false, motivo: 'otro-dia' })
  })

  it('moverlo hacia ATRÁS no revive la activación de un día anterior', () => {
    // Se confirmó ayer y luego hoy. Si el aparato dice que es ayer, el tope de
    // fecha del servidor lo delata.
    confirmar({ claveDia: AYER })
    confirmar({ claveDia: HOY })
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: AYER }),
    ).toEqual({ hay: false, motivo: 'reloj-atrasado' })
  })

  it('el tope no baja aunque llegue una confirmación de un día anterior', () => {
    confirmar({ claveDia: HOY })
    confirmar({ claveDia: AYER })
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: AYER }),
    ).toEqual({ hay: false, motivo: 'reloj-atrasado' })
  })

  it('con el reloj en hora, el tope no estorba', () => {
    confirmar({ claveDia: HOY })
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toMatchObject({ hay: true })
  })
})

describe('datos corruptos no abren los controles', () => {
  it('un registro que no es JSON se trata como ausente', () => {
    window.localStorage.setItem(
      `credisur:activacion-jornada:${COBRADOR}:${RUTA}`,
      'esto no es json',
    )
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({ hay: false, motivo: 'sin-registro' })
  })

  it('un registro sin fecha no vale para ningún día', () => {
    window.localStorage.setItem(
      `credisur:activacion-jornada:${COBRADOR}:${RUTA}`,
      JSON.stringify({ activada: true, operable: true }),
    )
    expect(
      leerActivacionVigente({ usuarioId: COBRADOR, rutaId: RUTA, claveDiaHoy: HOY }),
    ).toEqual({ hay: false, motivo: 'otro-dia' })
  })
})
