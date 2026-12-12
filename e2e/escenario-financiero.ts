import type { APIRequestContext } from '@playwright/test'

/**
 * Escenarios financieros propios para las pruebas que mueven dinero.
 *
 * ── Por que existe ────────────────────────────────────────────────────────
 *
 * La prueba del pago sin senal cobraba sobre un cliente con el id escrito a
 * mano y un credito que ya existia en la base. Medido el 09-12-2026: cada
 * corrida pagaba una cuota, asi que a las veinte corridas el credito quedo
 * PAGADO con saldo 0 y la prueba empezo a fallar con «element(s) not found»
 * sobre el campo del importe -que parece un fallo de la PANTALLA y no lo es:
 * es que ya no habia nada que cobrar-. Una prueba que gasta su propio fixture
 * depende del orden y del numero de ejecuciones, y eso no se tapa con
 * reintentos.
 *
 * Este modulo no es infraestructura nueva: es el constructor que ya estaba
 * duplicado en `caos-dinero` y `el-cliente-desaparece-cuando-toca`, movido a
 * un sitio y parametrizado. Las cuatro lecciones que llevaba escritas -y que
 * costaron sendos fallos silenciosos- se conservan en sus comentarios.
 *
 * ── Que garantiza ─────────────────────────────────────────────────────────
 *
 *   - cliente NUEVO en cada llamada, con documento irrepetible;
 *   - aprobado, para que su asignacion de ruta este activa;
 *   - credito ACTIVO con saldo pendiente y cuotas de importe conocido;
 *   - colgado de una ruta real, la que el entorno tenga;
 *   - y `estadoDelCredito` para comprobar el saldo ANTES y DESPUES.
 *
 * Solo sirve contra una base aislada de pruebas: deja datos detras a
 * proposito, uno por corrida, y nunca reutiliza los de la anterior.
 */

export const API = process.env.E2E_API || 'http://127.0.0.1:3001/api-credisur'

const CREDENCIALES = {
  SUPER_ADMINISTRADOR: ['superadmin@creditosur.com', 'SuperAdmin123!'],
  COBRADOR: ['cobrador@credisur.com', 'Cobrador123!'],
} as const

export type QuienPide = keyof typeof CREDENCIALES

/** Token de la API para uno de los usuarios del seed. */
export async function tokenDe(
  pedir: APIRequestContext,
  quien: QuienPide = 'SUPER_ADMINISTRADOR',
): Promise<string> {
  const [identificador, contrasena] = CREDENCIALES[quien]
  const r = await pedir.post(`${API}/auth/login`, {
    data: { identificador, contrasena },
  })
  const j = await r.json()
  return j.access_token
}

/** Un cliente con un credito aprobado y cobrable, recien creado. */
export type EscenarioFinanciero = {
  rutaId: string
  clienteId: string
  prestamoId: string
  /** Importe de cada cuota, tal como lo devolvio el backend. */
  valorCuota: number
  /** Saldo pendiente justo despues de aprobar, antes de cobrar nada. */
  saldoInicial: number
}

export type OpcionesDeEscenario = {
  /** Para distinguir en la base de quien es cada cliente de prueba. */
  etiqueta?: string
  monto?: number
  cantidadCuotas?: number
  tasaInteres?: number
  frecuenciaPago?: 'DIARIO' | 'SEMANAL' | 'QUINCENAL' | 'MENSUAL'
  /**
   * Cuantos dias atras empieza el credito.
   *
   * Importa mas de lo que parece. Un credito DIARIO que empieza hoy tiene su
   * primera cuota MANANA, asi que hoy no hay nada que cobrarle y el cliente no
   * sale en la jornada -y eso esta bien-. Comprobado contra el servidor:
   * creado el 17, la cuota 1 vence el 18. Para que SI toque hoy, empieza ayer.
   */
  diasAtras?: number
  /**
   * La ruta donde colgar al cliente. Sin esto se toma la primera que devuelva
   * `GET /routes`, que es la del usuario que pide y no tiene por que ser la del
   * cobrador que se quiere probar.
   */
  rutaId?: string
}

type Respuesta = { estado: number; cuerpo: Record<string, unknown> | null }

const comoTexto = (v: unknown): string => {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v)
  return JSON.stringify(v) ?? ''
}

const dormir = (ms: number) =>
  new Promise<void>((listo) => setTimeout(listo, ms))

/*
 * Reintento ante 429, respetando `Retry-After`.
 *
 * Medido el 09-12-2026: montando tres fixtures seguidos, el limitador de
 * peticiones del backend devolvia 429 y la prueba fallaba diciendo «no hay
 * ninguna ruta en la base (429)». El limitador hace bien su trabajo -es el
 * mismo que protege la API en produccion- y manda la cabecera `Retry-After`,
 * asi que lo correcto es esperar lo que pide, no subirle el cupo ni bajarle la
 * guarda. Tres intentos bastan: la ventana del limitador se mide en segundos.
 */
const INTENTOS_ANTE_429 = 3

function pedidor(pedir: APIRequestContext, token: string) {
  return async (
    metodo: 'GET' | 'POST',
    ruta: string,
    data?: unknown,
  ): Promise<Respuesta> => {
    for (let intento = 1; ; intento += 1) {
      const r = await pedir.fetch(`${API}${ruta}`, { // NOSONAR: reintento secuencial ante 429
        method: metodo,
        headers: { authorization: `Bearer ${token}` },
        data: data as never,
        failOnStatusCode: false,
      })
      const estado = r.status()
      if (estado !== 429 || intento >= INTENTOS_ANTE_429) {
        return {
          estado,
          cuerpo: (await r.json().catch(() => null)) as Respuesta['cuerpo'], // NOSONAR: reintento secuencial ante 429
        }
      }
      const pedido = Number(r.headers()['retry-after'])
      await dormir( // NOSONAR: reintento secuencial ante 429
        Number.isFinite(pedido) && pedido > 0 ? pedido * 1000 : intento * 1000,
      )
    }
  }
}

function comoLista(cuerpo: Respuesta['cuerpo']): unknown[] {
  if (Array.isArray(cuerpo)) return cuerpo
  const c = cuerpo as { data?: unknown; rutas?: unknown } | null
  if (Array.isArray(c?.data)) return c.data
  if (Array.isArray(c?.rutas)) return c.rutas
  return []
}

/**
 * Deja la caja de oficina con fondos suficientes para prestar `monto`.
 *
 * ── Por que hace falta ────────────────────────────────────────────────────
 *
 * Medido el 09-12-2026: con el escenario propio ya montado, la prueba del
 * pago sin senal pasaba la PRIMERA corrida y fallaba la segunda y la tercera
 * con «Saldo insuficiente en la caja para solicitar este credito. Caja: Caja
 * de Oficina. Saldo: 186.000. Monto solicitado: 600.000». O sea: dar a cada
 * prueba su propio cliente no basta, porque cada credito DRENA la caja y esa
 * es compartida. Seguia habiendo dependencia del numero de ejecuciones, solo
 * que un paso mas atras.
 *
 * Se fondea con un INGRESO contra 2.1 «Capital del Propietario», que es lo
 * que representa de verdad meter dinero del dueno, y solo por lo que falte.
 * En una base aislada eso es legitimo; contra la base desplegada esto NO se
 * corre -las guardas de `solo-en-local.ts` y `CREDISUR_ENTORNO=pruebas` lo
 * impiden antes de que exista un runner-.
 */
export async function asegurarFondosDeOficina(
  pedir: APIRequestContext,
  token: string,
  monto: number,
): Promise<{ ok: boolean; motivo: string; saldo: number }> {
  const json = pedidor(pedir, token)
  const cajas = await json('GET', '/accounting/cajas')
  const lista = comoLista(cajas.cuerpo) as {
    id?: string
    codigo?: string
    saldo?: unknown
  }[]
  const oficina =
    lista.find((c) => c.codigo === 'CAJA-OFICINA') ??
    lista.find((c) => c.codigo?.startsWith('CAJA-OFICINA'))
  if (!oficina?.id) {
    return {
      ok: false,
      motivo: `no se encontro la caja de oficina (${cajas.estado})`,
      saldo: 0,
    }
  }

  const saldo = Number(oficina.saldo ?? 0)
  // Con holgura: el credito no es el unico cargo del dia contra esta caja.
  const objetivo = monto * 3
  if (saldo >= objetivo) return { ok: true, motivo: '', saldo }

  const ingreso = await json('POST', '/accounting/transacciones', {
    cajaId: oficina.id,
    tipo: 'INGRESO',
    monto: objetivo - saldo,
    descripcion: 'Fondeo de pruebas E2E (base aislada)',
    accountCode: '2.1',
  })
  if (ingreso.estado >= 400) {
    return {
      ok: false,
      motivo: `no se pudo fondear la caja de oficina (${ingreso.estado}): ${comoTexto(ingreso.cuerpo?.message)}`,
      saldo,
    }
  }
  return { ok: true, motivo: '', saldo: objetivo }
}

/**
 * Monta el escenario, o dice por que no pudo.
 *
 * Cada paso puede fallar por un motivo legitimo -no hay ruta, la caja no tiene
 * fondos- asi que cada uno se comprueba y se nombra, en vez de arrastrar un
 * `undefined` hasta el final y dejar la prueba verde sin haber medido nada.
 */
export async function montarEscenarioFinanciero(
  pedir: APIRequestContext,
  token: string,
  opciones: OpcionesDeEscenario = {},
): Promise<{ escenario: EscenarioFinanciero | null; motivo: string }> {
  const {
    etiqueta = 'E2E',
    monto = 600000,
    cantidadCuotas = 20,
    tasaInteres = 20,
    frecuenciaPago = 'DIARIO',
    diasAtras = 1,
    rutaId: rutaPedida,
  } = opciones
  const json = pedidor(pedir, token)

  /*
   * Una ruta para colgar el cliente; si ya hay, se reutiliza.
   *
   * Cada listado de esta API envuelve la respuesta a su manera: `/routes`
   * devuelve `{ data, meta }`, `/clients` devuelve `{ clientes, … }`, `/loans`
   * devuelve `{ prestamos, … }` y otros el arreglo pelado. Leer la clave
   * equivocada no da error: da `undefined`, que se vuelve lista vacia y deja
   * la prueba saltandose sola «porque no hay rutas» con dos rutas activas.
   */
  let rutaId = rutaPedida
  let estadoRutas = 0
  if (!rutaId) {
    const rutas = await json('GET', '/routes')
    estadoRutas = rutas.estado
    const listaRutas = comoLista(rutas.cuerpo) as { id?: string }[]
    rutaId = listaRutas[0]?.id
  }
  if (!rutaId) {
    return {
      escenario: null,
      motivo: `no hay ninguna ruta en la base (${estadoRutas})`,
    }
  }

  const cliente = await json('POST', '/clients', {
    nombres: etiqueta,
    apellidos: 'Fixture',
    // Documento irrepetible: uno repetido responde 409 «ya existe», que es
    // correcto pero dejaria esta prueba sin cliente.
    dni: String(Date.now()).slice(-9),
    telefono: '3000000000',
    direccion: `Calle ${etiqueta} 1`,
    rutaId,
  })
  const clienteId = (cliente.cuerpo?.clienteId ?? cliente.cuerpo?.id) as
    | string
    | undefined
  /*
   * Para aprobarlo hace falta el id de la APROBACION, no el del cliente: la
   * ruta es `/clients/approve/:id` pero el `:id` es el de la solicitud.
   * Pasarle el del cliente responde «Aprobacion no encontrada», que suena a
   * que el cliente no existe.
   */
  const aprobacionId = cliente.cuerpo?.aprobacionId as string | undefined
  if (!clienteId) {
    return {
      escenario: null,
      motivo: `no se pudo crear el cliente (${cliente.estado})`,
    }
  }

  /*
   * El cliente nace «pendiente de aprobacion», y mientras lo este su
   * asignacion de ruta no esta activa. Sin aprobarlo, crear el credito falla
   * con «El credito debe quedar asignado a una ruta», que es correcto y no
   * tiene nada que ver con lo que la prueba quiere medir.
   */
  const aprobadoCliente = await json(
    'POST',
    `/clients/approve/${aprobacionId}`,
    {},
  )
  if (aprobadoCliente.estado >= 400) {
    return {
      escenario: null,
      motivo: `no se pudo aprobar el cliente (${aprobadoCliente.estado}): ${comoTexto(aprobadoCliente.cuerpo?.message)}`,
    }
  }

  const fondos = await asegurarFondosDeOficina(pedir, token, monto)
  if (!fondos.ok) return { escenario: null, motivo: fondos.motivo }

  const credito = await json('POST', '/loans', {
    clienteId,
    // La ruta va explicita: aprobar al cliente no deja activa su asignacion al
    // momento, y sin ella el credito se rechaza con «El credito debe quedar
    // asignado a una ruta». El propio mensaje ofrece esta salida.
    rutaId,
    tipoPrestamo: 'EFECTIVO',
    monto,
    plazoMeses: 1,
    cantidadCuotas,
    tasaInteres,
    frecuenciaPago,
    fechaInicio: new Date(
      Date.now() - diasAtras * 24 * 60 * 60 * 1000,
    ).toISOString(),
  })
  const prestamoId = credito.cuerpo?.id as string | undefined
  if (!prestamoId) {
    // El motivo mas comun y legitimo: la caja no tiene saldo para prestar.
    return {
      escenario: null,
      motivo: `no se pudo crear el credito (${credito.estado}): ${comoTexto(credito.cuerpo?.message)}`,
    }
  }

  /*
   * Sin aprobar, cualquier pago se rechaza por el estado del credito y lo que la
   * prueba quiere medir no se llega a ejercitar.
   */
  const aprobado = await json('POST', `/loans/${prestamoId}/approve`, {})
  if (aprobado.estado !== 200) {
    return {
      escenario: null,
      motivo: `no se pudo aprobar el credito (${aprobado.estado}): ${comoTexto(aprobado.cuerpo?.message)}`,
    }
  }

  /*
   * Aqui habia una espera con cinco reintentos, puesta porque `GET /loans/:id`
   * «a veces devolvia saldo 0 justo despues de aprobar». Medido el 09-12-2026,
   * eso era falso: en 79 lecturas seguidas del mismo credito, 68 dieron 200 con
   * el saldo correcto y 11 dieron 429 del limitador de peticiones, cuyo cuerpo
   * no trae `saldoPendiente`. El cero lo ponia el lector de aqui, no el
   * servidor: `Number(undefined ?? undefined ?? 0)`. `saldoPendiente` se
   * escribe dentro de la transaccion que crea el credito y aprobar no lo toca,
   * asi que no hay nada que esperar.
   *
   * El arreglo esta en `estadoDelCredito`, que ahora falla cuando la respuesta
   * no es un credito en vez de devolver ceros.
   */
  const estado = await estadoDelCredito(pedir, token, prestamoId)
  if (estado.saldoPendiente <= 0) {
    return {
      escenario: null,
      motivo: `el credito nacio sin saldo pendiente (${estado.saldoPendiente})`,
    }
  }

  return {
    escenario: {
      rutaId,
      clienteId,
      prestamoId,
      valorCuota: estado.valorCuota,
      saldoInicial: estado.saldoPendiente,
    },
    motivo: '',
  }
}

/** El estado financiero del credito, para comparar antes y despues de cobrar. */
export async function estadoDelCredito(
  pedir: APIRequestContext,
  token: string,
  prestamoId: string,
): Promise<{
  estado: string
  saldoPendiente: number
  valorCuota: number
  cuotasPagadas: number
}> {
  const json = pedidor(pedir, token)
  const r = await json('GET', `/loans/${prestamoId}`)
  const c = (r.cuerpo ?? {}) as Record<string, unknown>
  /*
   * Un cuerpo que no es el credito no se lee como ceros.
   *
   * Un 429 del limitador trae `{ message, statusCode }`, y leer `saldoPendiente`
   * de ahi daba 0: la prueba concluia «el credito nacio sin saldo» o, peor,
   * comparaba un saldo de antes contra un cero de despues. Es la misma regla que
   * el producto ya tiene: un cero en dinero no es un hueco.
   */
  if (r.estado !== 200 || c.saldoPendiente === undefined) {
    throw new Error(
      `GET /loans/${prestamoId} no devolvio un credito (estado ${r.estado}): ` +
        `${JSON.stringify(r.cuerpo).slice(0, 200)}`,
    )
  }
  const cuotas = Array.isArray(c.cuotas)
    ? (c.cuotas as { estado?: string; monto?: unknown }[])
    : []
  const primera = cuotas[0]
  return {
    estado: comoTexto(c.estado),
    saldoPendiente: Number(c.saldoPendiente ?? c.montoPendiente ?? 0),
    valorCuota: Number(primera?.monto ?? c.valorCuota ?? 0),
    cuotasPagadas: cuotas.filter((q) => q.estado === 'PAGADA').length,
  }
}
