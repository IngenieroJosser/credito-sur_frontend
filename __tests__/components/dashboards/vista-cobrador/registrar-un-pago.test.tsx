import { fireEvent, screen, waitFor } from '@testing-library/react'
import {
  jornadaActivada,
  jornadaConObligaciones,
  limpiar,
  montar,
  obligacion,
  servicios,
  sesionDeCobrador,
} from './arnes'

/**
 * El cobro: lo que el cobrador puede teclear y lo que de verdad sale hacia el
 * servidor.
 *
 * Dos cosas se descubrieron al escribir esto, y por eso las pruebas tienen la
 * forma que tienen:
 *
 *  - En un **PAGO** el campo del monto es `readOnly` y llega relleno con la
 *    cuota exacta. No hay forma de teclear otra cifra: la validación no es un
 *    aviso, es que el campo no se deja. Las pruebas de "monto cero" o "monto
 *    de más" en un pago no prueban nada, porque el valor no cambia.
 *  - En un **ABONO** el campo sí se edita, y ahí viven las dos reglas de
 *    dinero: el mínimo de $1.000 y el tope del saldo del crédito.
 */

/** Espera a que la jornada esté activa; sin eso los botones de dinero no abren. */
async function conJornadaLista() {
  await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
  await waitFor(() => expect(screen.getByText('Completar jornada')).toBeInTheDocument())
}

function campoDeMonto() {
  return screen.getByPlaceholderText('0') as HTMLInputElement
}

function botonDeConfirmar(texto: 'Confirmar Pago' | 'Confirmar Abono') {
  return screen.getByText(texto).closest('button') as HTMLButtonElement
}

describe('VistaCobrador: registrar un pago', () => {
  beforeEach(() => {
    limpiar()
    sesionDeCobrador()
    jornadaConObligaciones([obligacion()])
    jornadaActivada()
    servicios.pagos.registrarPago.mockResolvedValue({ id: 'pago-1', montoTotal: 50000 })
  })

  it('con la jornada SIN activar, el botón de pago no abre nada', async () => {
    jornadaActivada(false)
    montar()

    await waitFor(() => expect(screen.getByText('Pedro Pérez')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText('Jornada sin activar')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Pago'))

    expect(screen.queryByText('Registrar Pago')).not.toBeInTheDocument()
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  it('abre el cobro con el cliente, la cuota esperada y los dos métodos', async () => {
    montar()
    await conJornadaLista()

    fireEvent.click(screen.getByText('Pago'))

    expect(screen.getByText('Registrar Pago')).toBeInTheDocument()
    expect(screen.getByText(/Cuota esperada: \$50\.000/)).toBeInTheDocument()
    expect(screen.getByText('EFECTIVO')).toBeInTheDocument()
    expect(screen.getByText('TRANSFERENCIA')).toBeInTheDocument()
  })

  it('en un PAGO el monto llega relleno con la cuota y no se puede cambiar', async () => {
    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Pago'))

    const campo = campoDeMonto()
    expect(campo.value).toBe('50.000')
    expect(campo).toHaveAttribute('readonly')

    // Teclear otra cifra no la cambia: el campo no acepta escritura.
    fireEvent.change(campo, { target: { value: '0' } })
    expect(campoDeMonto().value).toBe('50.000')
    fireEvent.change(campo, { target: { value: '99999999' } })
    expect(campoDeMonto().value).toBe('50.000')
  })

  it('manda el pago con el crédito, la cuota, el monto y el cobrador de la sesión', async () => {
    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Pago'))
    fireEvent.click(botonDeConfirmar('Confirmar Pago'))

    await waitFor(() => expect(servicios.pagos.registrarPago).toHaveBeenCalledTimes(1))
    expect(servicios.pagos.registrarPago.mock.calls[0][0]).toMatchObject({
      prestamoId: 'p-1',
      clienteId: 'c-1',
      cuotaId: 'q-1',
      montoTotal: 50000,
      metodoPago: 'EFECTIVO',
      cobradorId: 'u-cobrador',
      tipoRegistro: 'PAGO',
      cuotaNumeroEsperada: 3,
      montoCuotaEsperado: 50000,
    })
  })

  it('un abono se manda con el monto tecleado y atado a la cuota de origen', async () => {
    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Abono'))

    fireEvent.change(campoDeMonto(), { target: { value: '20000' } })
    fireEvent.click(botonDeConfirmar('Confirmar Abono'))

    await waitFor(() => expect(servicios.pagos.registrarPago).toHaveBeenCalledTimes(1))
    expect(servicios.pagos.registrarPago.mock.calls[0][0]).toMatchObject({
      tipoRegistro: 'ABONO',
      // El monto es el tecleado, no el de la cuota: el abono puede ser menor.
      montoTotal: 20000,
      prestamoId: 'p-1',
      // El abono viaja atado a la cuota de origen (la que el cobrador tiene
      // en la mano); el reparto del sobrante como excedente lo hace el backend.
      cuotaId: 'q-1',
    })
  })

  it('un abono por debajo del mínimo de $1.000 no se puede confirmar', async () => {
    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Abono'))

    fireEvent.change(campoDeMonto(), { target: { value: '999' } })

    expect(botonDeConfirmar('Confirmar Abono')).toBeDisabled()
    fireEvent.click(botonDeConfirmar('Confirmar Abono'))
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  it('un abono en cero no se puede confirmar', async () => {
    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Abono'))

    fireEvent.change(campoDeMonto(), { target: { value: '0' } })

    expect(botonDeConfirmar('Confirmar Abono')).toBeDisabled()
    fireEvent.click(botonDeConfirmar('Confirmar Abono'))
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  it('un abono por encima del saldo del crédito se avisa y no se manda', async () => {
    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Abono'))

    // El saldo del crédito de la obligación son $500.000.
    fireEvent.change(campoDeMonto(), { target: { value: '600000' } })
    fireEvent.click(botonDeConfirmar('Confirmar Abono'))

    await waitFor(() =>
      expect(screen.getByText(/no puede exceder el saldo total/i)).toBeInTheDocument(),
    )
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  it('una transferencia sin referencia ni comprobante no se puede confirmar', async () => {
    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Pago'))
    fireEvent.click(screen.getByText('TRANSFERENCIA'))

    expect(botonDeConfirmar('Confirmar Pago')).toBeDisabled()
    fireEvent.click(botonDeConfirmar('Confirmar Pago'))
    expect(servicios.pagos.registrarPago).not.toHaveBeenCalled()
  })

  it('dos toques seguidos en Confirmar registran UN solo pago', async () => {
    let resolver: ((valor: unknown) => void) | undefined
    servicios.pagos.registrarPago.mockImplementation(
      () =>
        new Promise((r) => {
          resolver = r
        }),
    )

    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Pago'))

    const boton = botonDeConfirmar('Confirmar Pago')
    fireEvent.click(boton)
    fireEvent.click(boton)
    fireEvent.click(boton)

    expect(servicios.pagos.registrarPago).toHaveBeenCalledTimes(1)
    resolver?.({ id: 'pago-1' })
  })

  it('mientras el pago está en vuelo tapa la pantalla con un aviso', async () => {
    servicios.pagos.registrarPago.mockImplementation(() => new Promise(() => {}))

    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Pago'))
    fireEvent.click(botonDeConfirmar('Confirmar Pago'))

    // El modal se cierra y la pantalla queda bloqueada: no hay forma de volver
    // a pulsar Confirmar mientras el pago está en vuelo.
    await waitFor(() => expect(screen.getByText(/Registrando el pago/)).toBeInTheDocument())
    expect(screen.queryByText('Confirmar Pago')).not.toBeInTheDocument()
  })

  it('si el registro falla, se lo dice al cobrador con el motivo del servidor', async () => {
    servicios.pagos.registrarPago.mockRejectedValue(new Error('sin conexión'))

    montar()
    await conJornadaLista()
    fireEvent.click(screen.getByText('Pago'))
    fireEvent.click(botonDeConfirmar('Confirmar Pago'))

    await waitFor(() => expect(screen.getByText('Error')).toBeInTheDocument())
    expect(screen.getByText('sin conexión')).toBeInTheDocument()
    // El pago no se dio por hecho: la fila sigue pendiente y sin recaudo.
    expect(screen.getByText('Pendiente')).toBeInTheDocument()
  })
})
