/**
 * El 429 del limitador no es un credito con saldo cero.
 *
 * Origen (medido el 09-12-2026): el fixture financiero se rendia de vez en
 * cuando diciendo «el credito nacio sin saldo pendiente (0)» justo despues de
 * aprobar. No era el servidor: en 79 lecturas seguidas del mismo credito, 68
 * dieron 200 con el saldo correcto y 11 dieron 429 del limitador, cuyo cuerpo
 * es `{ message, statusCode }`. `Number(c.saldoPendiente ?? c.montoPendiente ?? 0)`
 * convertia ese cuerpo en un cero, y un cero en dinero se lee como «no debe
 * nada»: la prueba podia comparar un saldo real de antes contra un cero de
 * despues y declarar que el credito se pago entero.
 *
 * Esta prueba fija que una respuesta que no es un credito sea un error.
 */
import type { APIRequestContext } from '@playwright/test'
import { estadoDelCredito } from '@/e2e/escenario-financiero'

jest.setTimeout(20_000)

function respuesta(estado: number, cuerpo: unknown) {
  return {
    status: () => estado,
    headers: () => ({}) as Record<string, string>,
    json: async () => cuerpo,
  }
}

function pedirQueDevuelve(...respuestas: ReturnType<typeof respuesta>[]) {
  let i = 0
  return {
    fetch: jest.fn(async () => respuestas[Math.min(i++, respuestas.length - 1)]),
  } as unknown as APIRequestContext
}

describe('estadoDelCredito', () => {
  it('falla si el servidor contesta 429 en vez de devolver un cero', async () => {
    const pedir = pedirQueDevuelve(
      respuesta(429, { message: 'Demasiadas peticiones', statusCode: 429 }),
    )
    await expect(estadoDelCredito(pedir, 'token', 'abc')).rejects.toThrow(
      /no devolvio un credito \(estado 429\)/,
    )
  })

  it('falla si el credito llega sin el campo del saldo', async () => {
    const pedir = pedirQueDevuelve(respuesta(200, { id: 'abc', estado: 'ACTIVO' }))
    await expect(estadoDelCredito(pedir, 'token', 'abc')).rejects.toThrow(
      /no devolvio un credito/,
    )
  })

  it('lee el saldo, la cuota y las cuotas pagadas cuando la respuesta si es el credito', async () => {
    const pedir = pedirQueDevuelve(
      respuesta(200, {
        estado: 'ACTIVO',
        saldoPendiente: 720000,
        cuotas: [
          { estado: 'PAGADA', monto: 36000 },
          { estado: 'PENDIENTE', monto: 36000 },
        ],
      }),
    )
    await expect(estadoDelCredito(pedir, 'token', 'abc')).resolves.toEqual({
      estado: 'ACTIVO',
      saldoPendiente: 720000,
      valorCuota: 36000,
      cuotasPagadas: 1,
    })
  })
})
