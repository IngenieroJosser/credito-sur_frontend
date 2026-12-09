/**
 * Arnés para caracterizar `VistaCobrador.tsx` por COMPORTAMIENTO.
 *
 * ── Por qué existe ──────────────────────────────────────────────────────────
 *
 * `VistaCobrador.tsx` es la pantalla donde el cobrador mueve el dinero, y la
 * medición dijo que **ninguna prueba la renderiza**: las seis que la nombran
 * leen su código fuente con `readFileSync` y buscan texto. Eso detecta que una
 * regla está escrita, no que funcione, y además falla cuando la regla cambia
 * de archivo —ya pasó en esta misma sesión con una centinela del backend—.
 *
 * Sin pruebas que la ejecuten, reorganizarla es apostar. Este arnés es el paso
 * previo: monta el componente de verdad en jsdom y deja comprobar lo que el
 * cobrador VE y lo que el componente MANDA, sin mirar su código.
 *
 * ── Por dónde se corta ──────────────────────────────────────────────────────
 *
 * El componente no recibe props: lee la sesión de `localStorage` y todo lo
 * demás de los servicios. Así que el límite natural del doble son los módulos
 * de servicio y `offlineStore` —la frontera con el mundo—, no las funciones de
 * `lib/`, que son lógica del producto y deben ejecutarse de verdad. Si se
 * doblaran también, la prueba comprobaría los dobles.
 *
 * Lo único que se dobla además son las dos puertas que no se pueden abrir en
 * jsdom: el socket (`useRealtimeData`) y el proveedor de notificaciones. El
 * socket se expone en `emitirEvento` para poder provocar el refresco a mano.
 *
 * ── Cómo se usa ─────────────────────────────────────────────────────────────
 *
 * Importar ESTE módulo ANTES que el componente: sus `jest.mock` corren al
 * cargarse, y los `import` se izan en orden.
 *
 *     import { montar, servicios, sesionDeCobrador } from './arnes'
 *     import VistaCobrador from '@/components/dashboards/VistaCobrador'
 */
import React from 'react'
import { render } from '@testing-library/react'
import { getBogotaDateKey } from '@/lib/rutas-core'

/* ── Dobles de los servicios ─────────────────────────────────────── */

/**
 * Un doble que inventa el metodo que le pidan.
 *
 * Enumerar a mano los metodos de cada servicio no vale: `VistaCobrador` llama a
 * diecisiete, pero los HOOKS que monta llaman a mas -`useCierrePendienteRuta`
 * pide `rutasService.getCierrePendiente`-, y un metodo que falta no da un error
 * claro: se cae dentro del `catch` del hook, la pantalla pinta "no se pudo
 * conectar" y la prueba parece estar midiendo el producto cuando mide el doble.
 *
 * Con un Proxy, cualquier metodo existe desde el primer acceso, devuelve una
 * promesa de `undefined` y queda registrado para poder comprobarlo. Los que
 * importan se configuran en `limpiar()`; de los demas solo nos interesa que no
 * revienten.
 */
function servicioFalso(): Record<string, jest.Mock> {
  const metodos = new Map<string, jest.Mock>()
  return new Proxy({} as Record<string, jest.Mock>, {
    get(_destino, propiedad: string) {
      if (propiedad === 'then' || typeof propiedad !== 'string') return undefined
      if (!metodos.has(propiedad)) {
        metodos.set(propiedad, jest.fn().mockResolvedValue(undefined))
      }
      return metodos.get(propiedad)
    },
    has: () => true,
    ownKeys: () => [...metodos.keys()],
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  })
}

const creados: Array<Record<string, jest.Mock>> = []
function nuevoServicio() {
  const s = servicioFalso()
  creados.push(s)
  return s
}

export const servicios = {
  rutas: nuevoServicio(),
  clientes: nuevoServicio(),
  prestamos: nuevoServicio(),
  pagos: nuevoServicio(),
  routes: nuevoServicio(),
  contabilidad: nuevoServicio(),
  exportaciones: nuevoServicio(),
  autenticacion: nuevoServicio(),
  offline: nuevoServicio(),
  router: nuevoServicio(),
  avisos: nuevoServicio(),
}

jest.mock('@/services/rutas-service', () => ({ rutasService: servicios.rutas }))
jest.mock('@/services/clientes-service', () => ({ clientesService: servicios.clientes }))
jest.mock('@/services/prestamos-service', () => ({ prestamosService: servicios.prestamos }))
jest.mock('@/services/pagos-service', () => ({ pagosService: servicios.pagos }))
jest.mock('@/services/routes-service', () => ({ routesService: servicios.routes }))
jest.mock('@/services/contabilidad-service', () => servicios.contabilidad)
jest.mock('@/services/export-service', () => ({ exportService: servicios.exportaciones }))
jest.mock('@/services/autenticacion-service', () => servicios.autenticacion)
jest.mock('@/lib/offline/offlineDb', () => ({ offlineStore: servicios.offline }))
jest.mock('next/navigation', () => ({ useRouter: () => servicios.router }))
jest.mock('sonner', () => ({ toast: servicios.avisos }))

/** Los manejadores que el componente registró en el socket, por evento. */
const suscripcionesDeSocket = new Map<string, Array<(carga?: unknown) => void>>()

/** Dispara un evento de socket como lo haría el servidor. */
export async function emitirEvento(evento: string, carga?: unknown) {
  const manejadores = suscripcionesDeSocket.get(evento) ?? []
  for (const manejador of manejadores) await manejador(carga)
}

/** Los eventos a los que el componente está suscrito ahora mismo. */
export function eventosSuscritos(): string[] {
  return [...suscripcionesDeSocket.keys()].sort()
}

jest.mock('@/hooks/useRealtimeData', () => ({
  /*
   * El doble es un HOOK de verdad, con su `useEffect` y su limpieza, y no un
   * registro suelto. La diferencia se midió: con un registro que nunca se da de
   * baja, la prueba de desmontaje decía que quedaban suscripciones vivas
   * -tres cargas después de salir- cuando lo que seguía vivo era el doble. Un
   * doble que no se desuscribe no puede comprobar que el producto sí lo hace.
   */
  useRealtimeData: (eventos: string[], manejador: (carga?: unknown) => void) => {
    React.useEffect(() => {
      for (const evento of eventos) {
        const lista = suscripcionesDeSocket.get(evento) ?? []
        lista.push(manejador)
        suscripcionesDeSocket.set(evento, lista)
      }
      return () => {
        for (const evento of eventos) {
          const lista = (suscripcionesDeSocket.get(evento) ?? []).filter((m) => m !== manejador)
          if (lista.length > 0) suscripcionesDeSocket.set(evento, lista)
          else suscripcionesDeSocket.delete(evento)
        }
      }
    }, [eventos.join('|'), manejador])
  },
}))

jest.mock('@/components/providers/NotificacionesProvider', () => ({
  useNotificaciones: () => ({
    notificaciones: [],
    showDropdown: false,
    setShowDropdown: jest.fn(),
    isBellRinging: false,
    marcarLeida: jest.fn(),
    marcarTodasLeidas: jest.fn(),
    socket: null,
  }),
}))

/* ── Datos de partida ─────────────────────────────────────────────────────── */

export const COBRADOR = {
  id: 'u-cobrador',
  nombres: 'Ana',
  apellidos: 'Cobradora',
  email: 'ana@credisur.test',
  rol: 'COBRADOR',
}

/** Deja la sesión del cobrador en localStorage, que es de donde la lee. */
export function sesionDeCobrador(usuario: Record<string, unknown> = COBRADOR) {
  localStorage.setItem('user', JSON.stringify(usuario))
  localStorage.setItem('token', 'token-de-prueba')
}

export function limpiar() {
  congelarElReloj()
  suscripcionesDeSocket.clear()
  localStorage.clear()
  for (const servicio of creados) {
    for (const nombre of Object.keys(servicio)) {
      servicio[nombre].mockReset()
      servicio[nombre].mockResolvedValue(undefined)
    }
  }
  /**
   * Valores por defecto: todo vacío y sin fallar.
   *
   * `undefined` no sirve como valor neutro: hay sitios que indexan la respuesta
   * (`cuotasPorPrestamo[id]`) o la recorren, y entonces el fallo no se parece a
   * "no hay datos" sino a un error del producto. Cada uno lleva su forma vacía.
   */
  servicios.prestamos.obtenerCuotasDeVarios.mockResolvedValue({})
  servicios.prestamos.obtenerCuotas.mockResolvedValue([])
  servicios.rutas.obtenerRutas.mockResolvedValue([])
  servicios.rutas.obtenerRutaPorId.mockResolvedValue(null)
  servicios.rutas.obtenerVisitasDelDia.mockResolvedValue(null)
  servicios.rutas.obtenerCreditosAsignadosACobrador.mockResolvedValue([])
  servicios.clientes.obtenerTodos.mockResolvedValue([])
  servicios.clientes.obtenerTodosDeRuta.mockResolvedValue([])
  servicios.prestamos.obtenerCuotas.mockResolvedValue([])
  servicios.pagos.obtenerPagos.mockResolvedValue([])
  servicios.routes.getActivacionHoy.mockResolvedValue(null)
  servicios.offline.getAll.mockResolvedValue([])
}

/* ── Datos de una jornada ─────────────────────────────────────────────────── */

/**
 * El reloj de las pruebas: martes 10 de marzo de 2026, 9 de la mañana en Bogotá.
 *
 * Se congela por una razón medida, no por costumbre: la pantalla calcula
 * `rutaOperable = activada && !completada && !esDomingoBogota()`, así que con el
 * reloj de verdad **la suite entera cambiaría de resultado los domingos** y las
 * pruebas de pago pasarían seis días de cada siete. El día elegido es laboral.
 *
 * Solo se congela `Date`: los temporizadores siguen siendo reales, porque
 * `waitFor` y los efectos de React los necesitan.
 */
export const AHORA = new Date('2026-03-10T14:00:00.000Z')

export function congelarElReloj() {
  jest.useFakeTimers({
    now: AHORA,
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'nextTick',
      'queueMicrotask',
      'performance',
      'hrtime',
      'requestAnimationFrame',
      'cancelAnimationFrame',
    ],
  })
}

/** El día de hoy en Bogotá, con el mismo cálculo que usa la pantalla. */
export function hoy() {
  return getBogotaDateKey(new Date())
}

export const RUTA = {
  id: 'r-norte',
  nombre: 'Ruta Norte',
  codigo: 'RN-01',
  estado: 'ACTIVA',
  cobrador: 'Ana Cobradora',
  cobradorId: COBRADOR.id,
  totalClientes: 2,
  clientesAsignados: 2,
}

/**
 * Una obligación de la jornada, con LA MISMA forma que manda el backend.
 *
 * No es una invención: los campos son los que arma
 * `credito-sur_backend/src/routes/proyeccion-visitas.ts:1244-1272`. Importa que
 * sea fiel en dos cosas que se habían puesto mal al escribir el arnés:
 *
 *  - el monto de la cuota NO viene en la raíz, viene en
 *    `prestamo.cuotaObjetivo`; y
 *  - la respuesta trae `visitas` **y** `obligaciones`, y la pantalla lee solo
 *    `obligaciones` (`lib/rutas-core.ts:1343`). Con un doble que mandara solo
 *    `visitas` la lista salía vacía y parecía un fallo del componente.
 */
export function obligacion(parciales: Record<string, unknown> = {}) {
  const base = {
    id: 'c-1',
    nombres: 'Pedro',
    apellidos: 'Pérez',
    direccion: 'Calle 1',
    telefono: '3001112233',
  }
  return {
    asignacionId: 'a-1',
    ordenVisita: 1,
    cliente: base,
    clienteId: base.id,
    prestamoId: 'p-1',
    prestamo: {
      id: 'p-1',
      estadoAprobacion: 'APROBADO',
      frecuenciaPago: 'DIARIO',
      saldoTotal: 500000,
      cuotaObjetivo: {
        id: 'q-1',
        prestamoId: 'p-1',
        numeroCuota: 3,
        monto: 50000,
        montoNominal: 50000,
        montoPagado: 0,
        estado: 'PENDIENTE',
        fechaVencimiento: hoy(),
        saldoExigibleEnFechaOperativa: 50000,
      },
    },
    cuotaObjetivo: {
      id: 'q-1',
      prestamoId: 'p-1',
      numeroCuota: 3,
      monto: 50000,
      montoNominal: 50000,
      montoPagado: 0,
      estado: 'PENDIENTE',
      fechaVencimiento: hoy(),
      saldoExigibleEnFechaOperativa: 50000,
    },
    montoMoraAcumulada: 0,
    saldoVencidoAcumulado: 0,
    cuotasVencidas: 0,
    estadoGestion: 'PENDIENTE',
    estadoVisita: null,
    notasVisita: null,
    recaudadoDelDia: 0,
    montoMetaOperativaPendiente: 50000,
    estadoAprobacion: 'APROBADO',
    estadoEfectoProvisional: null,
    esProvisional: false,
    esRevertido: false,
    etiquetaRevision: null,
    ...parciales,
  }
}

/**
 * Otro cliente de la misma jornada, con todos los identificadores cambiados.
 * Se construye así, y no con un `obligacion({ ... })` suelto en cada prueba,
 * porque los identificadores van en seis sitios y olvidar uno hace que las dos
 * filas compartan crédito sin que la prueba lo diga.
 */
export function segundaObligacion(parciales: Record<string, unknown> = {}) {
  const ob = obligacion()
  return {
    ...ob,
    asignacionId: 'a-2',
    ordenVisita: 2,
    cliente: {
      id: 'c-2',
      nombres: 'Lucía',
      apellidos: 'Gómez',
      direccion: 'Calle 2',
      telefono: '3004445566',
    },
    clienteId: 'c-2',
    prestamoId: 'p-2',
    prestamo: {
      ...ob.prestamo,
      id: 'p-2',
      cuotaObjetivo: { ...ob.prestamo.cuotaObjetivo, id: 'q-2', prestamoId: 'p-2' },
    },
    cuotaObjetivo: { ...ob.cuotaObjetivo, id: 'q-2', prestamoId: 'p-2' },
    ...parciales,
  }
}

/**
 * Deja la jornada ACTIVADA.
 *
 * Hace falta para cualquier prueba de dinero: la pantalla calcula
 * `rutaOperable = activadaHoy && !completada && !domingo` y, sin activar, los
 * botones de Pago y Abono no abren nada —se quedan en el aviso de que la ruta
 * debe estar activa—. Eso es comportamiento del producto, y tiene su propia
 * prueba; aquí solo se levanta la condición para poder llegar al cobro.
 */
export function jornadaActivada(operable = true) {
  servicios.routes.getActivacionHoy.mockResolvedValue({
    rutaId: RUTA.id,
    activadaHoy: operable,
    operableHoy: operable,
    diaNoLaboral: false,
    activacionId: operable ? 'act-1' : null,
    fechaActivacion: operable ? hoy() : null,
    activadaPorId: operable ? COBRADOR.id : null,
  })
}

/** Deja los dobles listos para una ruta con las obligaciones que se le pasen. */
export function jornadaConObligaciones(
  obligaciones: Array<Record<string, unknown>>,
  resumen: Record<string, unknown> = {},
  fecha = hoy(),
) {
  /**
   * Las cuotas vivas de cada crédito.
   *
   * No es decorado: `enrichVisitasConCuotasYRiesgo` pregunta por ellas y, si no
   * llega ninguna, concluye que el crédito no debe nada y marca la fila como
   * **pagada**, que es un estado que la lista del día esconde. Sin esto la
   * pantalla sale vacía y parece un fallo del componente.
   */
  const cuotasPorPrestamo: Record<string, unknown[]> = {}
  for (const o of obligaciones) {
    const prestamoId = String((o as { prestamoId?: string }).prestamoId || '')
    const cuota = (o as { cuotaObjetivo?: unknown }).cuotaObjetivo
    if (prestamoId && cuota) cuotasPorPrestamo[prestamoId] = [cuota]
  }
  servicios.prestamos.obtenerCuotasDeVarios.mockResolvedValue(cuotasPorPrestamo)
  servicios.prestamos.obtenerCuotas.mockImplementation(
    async (id: string) => cuotasPorPrestamo[String(id)] ?? [],
  )

  servicios.rutas.obtenerRutas.mockResolvedValue([RUTA])
  servicios.rutas.obtenerRutaPorId.mockResolvedValue({
    ...RUTA,
    asignaciones: obligaciones.map((o) => ({ ...o })),
    estadisticas: { totalClientes: obligaciones.length },
  })
  servicios.rutas.obtenerVisitasDelDia.mockResolvedValue({
    fecha,
    rutaId: RUTA.id,
    totalVisitas: obligaciones.length,
    resumen: {
      recaudo: 0,
      meta: obligaciones.length * 50000,
      gastos: 0,
      efectividad: 0,
      visitados: 0,
      total: obligaciones.length,
      ...resumen,
    },
    /* Las dos claves, como el backend. */
    visitas: obligaciones,
    obligaciones,
  })
}

export function montar() {
  /*
   * `require` y no `import`, y está medido: con un `import` estático arriba, las
   * dos suites fallan al cargar con "Cannot access 'servicios' before
   * initialization". Los `jest.mock` se izan por encima de los `import`, así
   * que el componente -y con él media librería- se carga ANTES de que corra el
   * `const servicios` que sus fábricas devuelven. Cargarlo dentro de la función
   * es lo que garantiza ese orden.
   */
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const VistaCobrador = require('@/components/dashboards/VistaCobrador').default
  return render(<VistaCobrador />)
}
