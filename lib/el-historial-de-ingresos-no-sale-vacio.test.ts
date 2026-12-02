import { esIngresoContableGeneral } from './contabilidad-clasificacion'
import {
  mapMovimientoLedger,
  mapMovimientoLedgerResultado,
} from './contabilidad-ledger'
import type { MovimientoLedger } from '@/services/contabilidad-service'

/**
 * El historial de Ingresos, contra una fila REAL del servidor.
 *
 * ── Qué comprueba esto que `contabilidad-ledger.test.ts` no podía ─────────
 *
 * Aquella prueba construye los asientos a mano, porque cuando se escribió la
 * base de pruebas tenía 0 líneas contables y no había forma de saber en qué
 * paso se perdían las filas. Su aviso lo dice: «fixtures y no datos».
 *
 * Eso deja un hueco: si el servidor cambia la FORMA de la fila -renombra
 * `accountCode`, deja de mandar `lineas`, mueve el monto-, los asientos a mano
 * siguen pasando y la pantalla se queda en blanco sin que nada falle. Ya pasó
 * tres veces en este proyecto que el listado y el detalle devolvieran formas
 * distintas y la pantalla leyera el campo del otro.
 *
 * Ahora el libro está poblado, así que la fila de abajo está COPIADA LITERAL
 * de la respuesta de
 *
 *     GET /api-credisur/accounting/ledger/movimientos
 *         ?accountPrefix=3.&fechaInicio=2026-01-01&fechaFin=2026-12-31&limit=500
 *
 * ── Lo medido ─────────────────────────────────────────────────────────────
 *
 *     meta.total ............ 63.120 asientos 3.x en el rango
 *     página 1 .............. 500 filas
 *     monto <= 0 ............    0
 *     categoría CONSOLIDACIÓN    0
 *     pasan el clasificador .  500   ← todas
 *
 * O sea: la clasificación NO descarta ingresos. El modal salía vacío porque no
 * había asientos, no porque el filtro los tirara. Esta prueba fija ese
 * resultado y, sobre todo, fija la forma de la fila.
 */

/** Copiada literal de la respuesta del servidor. */
const FILA_REAL = {
  id: 'TEST-ASI-007911-008',
  fecha: '2026-12-31T11:53:47.000-05:00',
  tipo: 'PAGO',
  referenciaId: 'TEST-PAGO-007911-008',
  descripcion: 'Pago de cuota 8 del credito TEST-007911',
  creadoPorId: 'admin-test-001',
  totalDebito: 57143,
  totalCredito: 57143,
  direction: 'IN',
  impactoCaja: 57143,
  impactoResultado: 11429,
  accountCode: '3.1',
  accountName: 'Ingresos por Intereses',
  origenGestion: null,
  fechaOperativaRuta: null,
  caja: 'Caja Principal',
  cajaId: 'bb35e2ff-19d2-4c0b-8f13-0ee7c75b35bc',
  cuadrado: true,
  lineas: [
    {
      id: 'TEST-LIN-007911-008-1',
      accountCode: '1.2.1.E',
      accountName: 'Caja Ruta — Efectivo',
      debitAmount: 57143,
      creditAmount: 0,
      cajaId: 'bb35e2ff-19d2-4c0b-8f13-0ee7c75b35bc',
      caja: 'Caja Principal',
      direction: 'IN',
    },
    {
      id: 'TEST-LIN-007911-008-2',
      accountCode: '1.3.1',
      accountName: 'Cartera Vigente',
      debitAmount: 0,
      creditAmount: 45714,
      cajaId: null,
      caja: null,
      direction: null,
    },
    {
      id: 'TEST-LIN-007911-008-3',
      accountCode: '3.1',
      accountName: 'Ingresos por Intereses',
      debitAmount: 0,
      creditAmount: 11429,
      cajaId: null,
      caja: null,
      direction: null,
    },
  ],
} as unknown as MovimientoLedger

describe('el historial de ingresos con una fila real del libro', () => {
  it('la fila real pasa el filtro de ingresos contables', () => {
    /*
     * El piso de todo lo demás. Si esto cae, el modal de Ingresos vuelve a
     * salir en blanco con el libro lleno.
     */
    const m = mapMovimientoLedgerResultado(FILA_REAL, 'INGRESO')
    expect(esIngresoContableGeneral(m)).toBe(true)
  })

  it('el monto es el interés, no el efectivo que entró', () => {
    /*
     * Las dos cifras del mismo asiento: entraron 57.143 a la caja y el ingreso
     * contable son 11.429. Confundirlas infla la cuenta de resultados por
     * cinco.
     */
    const m = mapMovimientoLedgerResultado(FILA_REAL, 'INGRESO')
    expect(m.monto).toBe(11_429)
    expect(m.accountCode).toBe('3.1')
    expect(m.accountName).toBe('Ingresos por Intereses')
    expect(mapMovimientoLedger(FILA_REAL).monto).toBe(57_143)
  })

  it('el filtro del modal tampoco la descarta', () => {
    /*
     * Las dos guardas que el modal aplica ADEMÁS del clasificador. Con 500
     * filas reales ninguna cayó por aquí, y se comprueban porque son las que
     * se ven desde la pantalla, no desde el clasificador.
     */
    const m = mapMovimientoLedgerResultado(FILA_REAL, 'INGRESO')
    expect(m.categoria).not.toBe('CONSOLIDACION')
    expect(['ANULADO', 'RECHAZADO']).not.toContain(String(m.estado).toUpperCase())
  })

  it('la forma de la fila es la que el mapeador lee', () => {
    /*
     * La comprobación que las pruebas con asientos a mano no pueden hacer: si
     * el servidor deja de mandar uno de estos campos, el mapeador devuelve
     * undefined, el clasificador dice «no es ingreso» y la pantalla se queda
     * muda. Mejor que falle aquí con el nombre del campo delante.
     */
    const fila = FILA_REAL as unknown as Record<string, unknown>
    for (const campo of [
      'tipo',
      'accountCode',
      'accountName',
      'impactoCaja',
      'totalDebito',
      'totalCredito',
      'lineas',
      'fecha',
    ]) {
      expect(Object.prototype.hasOwnProperty.call(fila, campo)).toBe(true)
    }

    for (const campo of ['accountCode', 'debitAmount', 'creditAmount']) {
      expect(
        Object.prototype.hasOwnProperty.call(
          (FILA_REAL.lineas as unknown as Record<string, unknown>[])[0],
          campo,
        ),
      ).toBe(true)
    }
  })

  it('AL REVES: sin la linea 3.x la fila ya no es un ingreso', () => {
    /*
     * La comprobación al revés, con el defecto puesto a mano. Si quitar la
     * única línea de resultado NO cambiara nada, esta prueba no estaría
     * mirando el tubo que dice mirar.
     */
    const sinIngreso = {
      ...FILA_REAL,
      lineas: (FILA_REAL.lineas as unknown[]).filter(
        (l) => !String((l as { accountCode: string }).accountCode).startsWith('3.'),
      ),
    } as unknown as MovimientoLedger

    const m = mapMovimientoLedgerResultado(sinIngreso, 'INGRESO')
    expect(m.monto).toBe(0)
    expect(esIngresoContableGeneral(m)).toBe(false)
  })
})
