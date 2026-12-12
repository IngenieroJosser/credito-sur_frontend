import {
  mensajeDeError,
  mensajePorStatus,
  estadoDeError,
} from '@/lib/mensaje-de-error'
import {
  errorDeDescarga,
  mensajeDeErrorHttp,
} from '@/services/export-service'

/**
 * Endurecimiento del manejo de errores: ningún usuario debe ver mensajes
 * técnicos, excepciones internas ni cuerpos arbitrarios. La clasificación es
 * por estructura (response, code, statusCode), no por idioma.
 */
describe('mensajeDeError — mensajes de negocio', () => {
  it('conserva el mensaje de dominio en español', () => {
    const real = 'El artículo CEL-A15 tiene 4 plazos y la plantilla admite 3.'
    expect(mensajeDeError(new Error(real), 'respaldo')).toBe(real)
    expect(mensajeDeError('La cuota ya está pagada.', 'respaldo')).toBe(
      'La cuota ya está pagada.',
    )
  })

  it('conserva el mensaje del backend dentro de la respuesta', () => {
    const fallo = { response: { data: { message: 'No hay saldo suficiente.' } } }
    expect(mensajeDeError(fallo, 'respaldo')).toBe('No hay saldo suficiente.')
  })

  it('conserva el código de referencia ERR-xxx que pone el filtro global', () => {
    const fallo = {
      response: {
        data: {
          message:
            'Ocurrió un error inesperado y la operación no se realizó. ' +
            'Vuelva a intentarlo; si sigue pasando, reporte el código ERR-M5X2K-AB12.',
        },
      },
    }
    expect(mensajeDeError(fallo, 'respaldo')).toContain('ERR-M5X2K-AB12')
  })

  it('une la lista de validación del ValidationPipe', () => {
    const fallo = { response: { data: { message: ['Falta el monto', 'Fecha inválida'] } } }
    expect(mensajeDeError(fallo, 'respaldo')).toBe('Falta el monto · Fecha inválida')
  })
})

describe('mensajeDeError — errores técnicos nunca llegan a pantalla', () => {
  it.each([
    'Cannot read properties of undefined (reading \'map\')',
    'Cannot read properties of null (reading \'id\')',
    'x is not a function',
    'foo is not defined',
    'Unexpected token < in JSON',
    'undefined is not an object',
  ])('un error de runtime JS cae al respaldo: %s', (mensaje) => {
    expect(mensajeDeError(new Error(mensaje), 'No se pudo completar la operación.')).toBe(
      'No se pudo completar la operación.',
    )
  })

  it('un string técnico suelto cae al respaldo', () => {
    expect(mensajeDeError('ECONNREFUSED 127.0.0.1:5432', 'respaldo')).toBe('respaldo')
    expect(mensajeDeError('[object Object]', 'respaldo')).toBe('respaldo')
  })

  it('un mensaje técnico dentro del cuerpo no se muestra', () => {
    const fallo = {
      response: { status: 500, data: { message: 'Request failed with status code 500' } },
    }
    expect(mensajeDeError(fallo, 'respaldo')).toBe(mensajePorStatus(500))
  })
})

describe('mensajeDeError — transporte y estados', () => {
  it('timeout de axios muestra mensaje de espera, nunca el texto crudo', () => {
    const fallo = { code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }
    expect(mensajeDeError(fallo, 'respaldo')).toBe(
      'La operación está tardando más de lo esperado. Inténtalo nuevamente.',
    )
  })

  it('Error de red de axios muestra mensaje de conexión', () => {
    const fallo = { code: 'ERR_NETWORK', message: 'Network Error' }
    expect(mensajeDeError(fallo, 'respaldo')).toBe(
      'No pudimos conectarnos al servidor. Verifica tu conexión a Internet e inténtalo nuevamente.',
    )
  })

  it('new Error("Network Error") también se clasifica como transporte', () => {
    expect(mensajeDeError(new Error('Network Error'), 'respaldo')).toBe(
      'No pudimos conectarnos al servidor. Verifica tu conexión a Internet e inténtalo nuevamente.',
    )
  })

  it('conexión rechazada y DNS caído son errores de red', () => {
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']) {
      expect(mensajeDeError({ code, message: 'falló' }, 'respaldo')).toContain('conectarnos')
    }
  })

  it('error HTTP de axios sin mensaje legible usa el estado', () => {
    const fallo = {
      isAxiosError: true,
      message: 'Request failed with status code 403',
      response: { status: 403, data: {} },
    }
    expect(mensajeDeError(fallo, 'respaldo')).toBe(
      'No tienes permisos para realizar esta acción.',
    )
  })

  it('un ApiError propio conserva su mensaje normalizado', () => {
    const fallo = { statusCode: 409, message: 'Este registro fue actualizado por otra persona.' }
    expect(mensajeDeError(fallo, 'respaldo')).toBe(
      'Este registro fue actualizado por otra persona.',
    )
  })

  it('statusCode sin mensaje cae al texto por estado', () => {
    expect(mensajeDeError({ statusCode: 404 }, 'respaldo')).toBe(
      'No se encontró el registro solicitado.',
    )
    expect(mensajeDeError({ statusCode: 500 }, 'respaldo')).toContain('error en el servidor')
  })
})

describe('mensajeDeError — operación financiera con resultado incierto', () => {
  it('un timeout en operación financiera no invita a reintentar a ciegas', () => {
    const fallo = { code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }
    expect(
      mensajeDeError(fallo, 'Error al registrar el pago', { operacionFinanciera: true }),
    ).toBe(
      'No pudimos confirmar si la operación se registró. Verifica su estado antes de intentarlo nuevamente.',
    )
  })

  it('sin la opción, el timeout muestra el mensaje de espera normal', () => {
    const fallo = { code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }
    expect(mensajeDeError(fallo, 'respaldo', { operacionFinanciera: false })).toBe(
      'La operación está tardando más de lo esperado. Inténtalo nuevamente.',
    )
  })
})

describe('export-service — errores de descarga', () => {
  const respuestaBlob = (status: number, cuerpo: string) =>
    ({
      status,
      data: { text: async () => cuerpo },
    }) as never

  it('un JSON de error muestra el message del backend', async () => {
    const msg = await mensajeDeErrorHttp(
      respuestaBlob(500, JSON.stringify({ message: 'El archivo es demasiado grande.' })),
    )
    expect(msg).toBe('El archivo es demasiado grande.')
  })

  it('una lista de mensajes de validación se une', async () => {
    const msg = await mensajeDeErrorHttp(
      respuestaBlob(400, JSON.stringify({ message: ['Falta el formato', 'Falta la fecha'] })),
    )
    expect(msg).toBe('Falta el formato · Falta la fecha')
  })

  it('una página HTML de un proxy NO se muestra: cae al respaldo HTTP', async () => {
    const html = '<html><body><h1>502 Bad Gateway</h1><p>nginx</p></body></html>'
    const msg = await mensajeDeErrorHttp(respuestaBlob(502, html))
    expect(msg).toBe('No se pudo descargar el archivo (HTTP 502). Intente de nuevo.')
  })

  it('un texto plano técnico NO se muestra: cae al respaldo HTTP', async () => {
    const msg = await mensajeDeErrorHttp(
      respuestaBlob(500, 'PrismaClientKnownRequestError: Code: P2002'),
    )
    expect(msg).toBe('No se pudo descargar el archivo (HTTP 500). Intente de nuevo.')
  })

  it('un JSON sin message cae al respaldo HTTP', async () => {
    const msg = await mensajeDeErrorHttp(respuestaBlob(404, '{"error":"Not Found"}'))
    expect(msg).toBe('No se pudo descargar el archivo (HTTP 404). Intente de nuevo.')
  })

  it('errorDeDescarga traduce timeout y red, nunca el texto de axios', () => {
    expect(errorDeDescarga({ code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }).message).toContain(
      'tardando demasiado',
    )
    expect(errorDeDescarga({ message: 'Network Error' }).message).toContain('conectar')
    expect(errorDeDescarga(null).message).toContain('No se pudo descargar')
  })
})

describe('formatErrorForComponent sigue clasificando', () => {
  it('reconoce permisos y límite de intentos por estado', async () => {
    const { formatErrorForComponent } = await import('@/lib/api/api')
    expect(formatErrorForComponent({ statusCode: 403 })).toBe(
      'No tienes permisos para realizar esta acción.',
    )
    expect(formatErrorForComponent({ statusCode: 429 })).toBe(
      'Demasiadas solicitudes. Espera un momento e intenta de nuevo.',
    )
  })
})
