import {
  esEgresoOperativoContable,
  esIngresoContableGeneral,
} from './contabilidad-clasificacion'
import {
  mapHistorialEgreso,
  mapMovimientoLedger,
  mapMovimientoLedgerResultado,
} from './contabilidad-ledger'
import type { MovimientoLedger } from '@/services/contabilidad-service'

/**
 * El tubo del panel contable, con asientos construidos a mano.
 *
 * ── Por qué fixtures y no datos ───────────────────────────────────────────
 *
 * El modal de «Historial de Ingresos» sale en blanco mientras el de Egresos
 * muestra sus filas, y la base de desarrollo que tiene los asientos está
 * apagada: la de pruebas tiene 0 líneas contables. Sin datos no se puede
 * saber en qué paso se pierden, así que los asientos se construyen aquí con
 * el PLAN DE CUENTAS REAL, leído de `src/prisma/seed-accounting.ts` del
 * backend, y con los tipos de asiento que existen de verdad en
 * `ReferenceTypeContable`.
 *
 * Desde que el libro de pruebas tiene asientos, la FORMA de la fila está
 * fijada aparte con una copia literal de la respuesta del servidor, en
 * `el-historial-de-ingresos-no-sale-vacio.test.ts`: lo que los asientos a mano
 * no pueden ver es que el servidor renombre o deje de mandar un campo.
 *
 *     3.1  Ingresos por Intereses      ACREEDORA
 *     3.2  Ingresos por Mora           ACREEDORA
 *     3.3  Otros Ingresos Oper.        ACREEDORA
 *     3.4  Ingresos por Artículos      ACREEDORA
 *     4.1  Gastos de Ruta              DEBITORA
 *     4.3  Pérdidas Incobrables        DEBITORA
 *     5.1  Costo de Artículos Vendidos DEBITORA
 *     1.2.1.E  Caja Ruta — Efectivo    DEBITORA
 *
 * ── Lo que esto NO es ────────────────────────────────────────────────────
 *
 * No sustituye a validar contra los asientos originales. Lo que hace es dejar
 * el tubo probado para que, cuando la base vuelva, la pregunta sea «¿qué
 * asiento llega?» y no «¿dónde se pierde?». El bloqueo queda anotado.
 */

/** Un asiento como lo devuelve `GET /accounting/ledger`. */
function asiento(
  partes: Partial<MovimientoLedger> & {
    lineas: MovimientoLedger['lineas']
  },
): MovimientoLedger {
  const totalDebito = partes.lineas.reduce(
    (a, l) => a + Number(l.debitAmount || 0),
    0,
  )
  const totalCredito = partes.lineas.reduce(
    (a, l) => a + Number(l.creditAmount || 0),
    0,
  )
  const principal =
    partes.lineas.find((l) => l.accountCode.startsWith('3.')) ??
    partes.lineas.find((l) => l.accountCode.startsWith('4.')) ??
    partes.lineas[0]

  return {
    id: 'asiento-1',
    fecha: '2026-11-28T10:00:00-05:00',
    tipo: 'PAGO',
    referenciaId: 'ref-1',
    descripcion: 'Pago de cuota',
    creadoPorId: 'usuario-1',
    totalDebito,
    totalCredito,
    direction: 'IN',
    impactoCaja: 0,
    impactoResultado: 0,
    accountCode: principal?.accountCode ?? null,
    accountName: principal?.accountName ?? null,
    origenGestion: null,
    fechaOperativaRuta: null,
    caja: null,
    cajaId: null,
    cuadrado: Math.abs(totalDebito - totalCredito) < 0.01,
    ...partes,
  } as MovimientoLedger
}

/** Una línea del asiento. */
function linea(
  accountCode: string,
  accountName: string,
  debito: number,
  credito: number,
  cajaId: string | null = null,
) {
  return {
    id: `l-${accountCode}`,
    accountCode,
    accountName,
    debitAmount: debito,
    creditAmount: credito,
    cajaId,
    caja: cajaId ? 'Caja Ruta 1' : null,
    direction: cajaId ? ('IN' as const) : null,
  }
}

describe('historial de egresos por naturaleza', () => {
  it('distingue un costo de inventario de una salida de caja', () => {
    const registro = asiento({ lineas: [
      { ...linea('5.1', 'Costo de artículos', 150, 0), accountType: 'COSTOS' },
      linea('1.5', 'Inventario', 0, 150),
    ] })
    expect(mapHistorialEgreso(registro, 'COSTOS')).toMatchObject({ monto: 150, categoria: 'Costo de artículos' })
    expect(mapHistorialEgreso(registro, 'SALIDAS_CAJA').monto).toBe(0)
  })

  it('separa los traslados del gasto y conserva el signo de una reversión', () => {
    const traslado = asiento({ tipo: 'CONSOLIDACION', lineas: [
      linea('1.1.1', 'Oficina', 500, 0, 'oficina'),
      linea('1.2.1', 'Ruta', 0, 500, 'ruta'),
    ] })
    expect(mapHistorialEgreso(traslado, 'GASTOS').monto).toBe(0)
    expect(mapHistorialEgreso(traslado, 'SALIDAS_CAJA')).toMatchObject({ monto: 500, cajaId: 'ruta' })
    const reversa = asiento({ lineas: [
      linea('1.1.1', 'Oficina', 100, 0, 'oficina'),
      { ...linea('4.1', 'Gastos de ruta', 0, 100), accountType: 'GASTOS' },
    ] })
    expect(mapHistorialEgreso(reversa, 'GASTOS')).toMatchObject({ monto: -100, categoria: 'Reversión · Gastos de ruta' })
  })
})

describe('el tubo del panel contable', () => {
  describe('un pago de cliente con interes', () => {
    /*
     * El asiento típico: entra efectivo a la caja de ruta (1.2.1.E al débito),
     * baja la cartera (1.3.1 al crédito) y se reconoce el interés (3.1 al
     * crédito).
     */
    const pago = asiento({
      tipo: 'PAGO',
      impactoCaja: 50_000,
      lineas: [
        linea('1.2.1.E', 'Caja Ruta — Efectivo', 50_000, 0, 'caja-1'),
        linea('1.3.1', 'Cartera Vigente', 0, 42_000),
        linea('3.1', 'Ingresos por Intereses', 0, 8_000),
      ],
    })

    it('se mapea con la cuenta de ingreso y su monto', () => {
      const m = mapMovimientoLedgerResultado(pago, 'INGRESO')

      expect(m.accountCode).toBe('3.1')
      expect(m.accountName).toBe('Ingresos por Intereses')
      /*
       * El monto es el del RESULTADO -los 8.000 de interés-, no los 50.000 que
       * entraron en caja. Son dos cifras distintas y la confusión entre ellas
       * es justo lo que el encargo pide separar: ingreso contable, recaudo y
       * entrada de efectivo.
       */
      expect(m.monto).toBe(8_000)
      expect(m.tipo).toBe('INGRESO')
    })

    it('SI pasa el filtro de ingresos contables', () => {
      const m = mapMovimientoLedgerResultado(pago, 'INGRESO')
      expect(esIngresoContableGeneral(m)).toBe(true)
    })
  })

  describe('un asiento de interes puro, sin caja', () => {
    /*
     * Un devengo: se reconoce el interés contra la cartera, sin que entre
     * dinero. `impactoCaja` es 0.
     */
    const devengo = asiento({
      tipo: 'AJUSTE',
      impactoCaja: 0,
      lineas: [
        linea('1.3.1', 'Cartera Vigente', 5_000, 0),
        linea('3.1', 'Ingresos por Intereses', 0, 5_000),
      ],
    })

    it('tambien pasa el filtro: un ingreso contable no necesita caja', () => {
      const m = mapMovimientoLedgerResultado(devengo, 'INGRESO')
      expect(m.monto).toBe(5_000)
      expect(esIngresoContableGeneral(m)).toBe(true)
    })
  })

  describe('la mora', () => {
    const mora = asiento({
      tipo: 'PAGO',
      impactoCaja: 12_000,
      lineas: [
        linea('1.2.1.E', 'Caja Ruta — Efectivo', 12_000, 0, 'caja-1'),
        linea('3.2', 'Ingresos por Mora', 0, 12_000),
      ],
    })

    it('la cuenta 3.2 cuenta como ingreso contable', () => {
      const m = mapMovimientoLedgerResultado(mora, 'INGRESO')
      expect(m.accountCode).toBe('3.2')
      expect(esIngresoContableGeneral(m)).toBe(true)
    })
  })

  describe('los articulos: 3.4 se excluye a proposito', () => {
    const venta = asiento({
      tipo: 'VENTA_ARTICULO',
      impactoCaja: 30_000,
      lineas: [
        linea('1.2.1.E', 'Caja Ruta — Efectivo', 30_000, 0, 'caja-1'),
        linea('3.4', 'Ingresos por Artículos', 0, 30_000),
      ],
    })

    it('no pasa el filtro de ingresos generales', () => {
      const m = mapMovimientoLedgerResultado(venta, 'INGRESO')

      /*
       * Y esto es importante para el diagnóstico: el mapeador deja el monto en
       * 0 y el `accountCode` en `undefined`, porque excluye las líneas 3.4 y
       * no queda ninguna. O sea que un asiento cuyo ÚNICO ingreso sea de
       * artículos sale de aquí sin cuenta y sin importe.
       *
       * Es el comportamiento buscado -los artículos tienen su propia
       * tarjeta-, pero significa que si todos los ingresos de un rango fueran
       * de artículos, el modal de ingresos saldría vacío sin que nada falle.
       */
      expect(m.monto).toBe(0)
      expect(m.accountCode).toBeUndefined()
      expect(esIngresoContableGeneral(m)).toBe(false)
    })
  })

  describe('un gasto de ruta', () => {
    const gasto = asiento({
      tipo: 'GASTO',
      impactoCaja: -15_000,
      lineas: [
        linea('4.1', 'Gastos de Ruta', 15_000, 0),
        linea('1.2.1.E', 'Caja Ruta — Efectivo', 0, 15_000, 'caja-1'),
      ],
    })

    it('pasa el filtro de egresos operativos', () => {
      const m = mapMovimientoLedgerResultado(gasto, 'EGRESO')
      expect(m.accountCode).toBe('4.1')
      expect(m.monto).toBe(15_000)
      expect(esEgresoOperativoContable(m)).toBe(true)
    })
  })

  describe('el costo de articulos vendidos: 5.1', () => {
    const costo = asiento({
      tipo: 'VENTA_ARTICULO',
      impactoCaja: 0,
      lineas: [
        linea('5.1', 'Costo de Artículos Vendidos', 20_000, 0),
        linea('1.5', 'Inventario de Artículos', 0, 20_000),
      ],
    })

    it('NO sale en el listado de egresos, aunque la utilidad lo reste', () => {
      const m = mapMovimientoLedgerResultado(costo, 'EGRESO')

      /*
       * El hallazgo. `5.1` es una cuenta de COSTOS en el plan real, y:
       *
       *  - el cálculo de utilidad del backend la suma como egreso
       *    (`startsWith('4.') || startsWith('5.')`);
       *  - el listado de egresos exige `4.`, así que no la ve;
       *  - el endpoint se pide con `accountPrefix: '4.'`, así que un asiento
       *    cuyo único gasto sea 5.1 no llega siquiera al navegador.
       *
       * Resultado: la tarjeta de utilidad y la lista de egresos no se pueden
       * cuadrar. No se corrige aquí porque decidir si el costo de la mercancía
       * es un «egreso operativo» de esa vista es una decisión contable, no de
       * implementación. Queda medido.
       */
      expect(m.monto).toBe(0)
      expect(m.accountCode).toBeUndefined()
      expect(esEgresoOperativoContable(m)).toBe(false)
    })
  })

  describe('el mapeador base', () => {
    it('distingue entrada de caja de ingreso contable', () => {
      /*
       * Los 50.000 que entran a la caja NO son el ingreso del negocio: 42.000
       * son devolución de capital. El mapeador base da el movimiento de CAJA
       * y el de resultado da el contable; mezclarlos es contar el capital
       * como ganancia.
       */
      const pago = asiento({
        tipo: 'PAGO',
        impactoCaja: 50_000,
        lineas: [
          linea('1.2.1.E', 'Caja Ruta — Efectivo', 50_000, 0, 'caja-1'),
          linea('1.3.1', 'Cartera Vigente', 0, 42_000),
          linea('3.1', 'Ingresos por Intereses', 0, 8_000),
        ],
      })

      expect(mapMovimientoLedger(pago).monto).toBe(50_000)
      expect(mapMovimientoLedgerResultado(pago, 'INGRESO').monto).toBe(8_000)
    })

    it('una venta financiada no es una entrada de caja', () => {
      const financiada = asiento({
        tipo: 'VENTA_ARTICULO',
        impactoCaja: 0,
        lineas: [
          linea('1.3.1', 'Cartera Vigente', 30_000, 0),
          linea('3.4', 'Ingresos por Artículos', 0, 30_000),
        ],
      })

      const m = mapMovimientoLedger(financiada)
      expect(m.tipo).toBe('TRANSFERENCIA')
      expect(m.monto).toBe(0)
    })
  })

  describe('lo que podria vaciar el modal de ingresos', () => {
    it('un asiento SIN lineas 3.x no aporta nada, y es correcto', () => {
      /*
       * El piso del diagnóstico. Si el endpoint devolviera asientos sin
       * ninguna línea de resultado —porque el filtro `accountPrefix` mira las
       * líneas pero la respuesta trae el asiento entero—, todos saldrían con
       * monto 0 y el modal quedaría vacío con el servidor devolviendo datos.
       *
       * Aquí se comprueba que ese caso existe y qué aspecto tiene, para
       * poderlo reconocer cuando la base vuelva.
       */
      const soloCaja = asiento({
        tipo: 'BASE',
        impactoCaja: 100_000,
        lineas: [
          linea('1.2.1.E', 'Caja Ruta — Efectivo', 100_000, 0, 'caja-1'),
          linea('1.1.1', 'Caja Oficina Central', 0, 100_000),
        ],
      })

      const m = mapMovimientoLedgerResultado(soloCaja, 'INGRESO')
      expect(m.monto).toBe(0)
      expect(esIngresoContableGeneral(m)).toBe(false)
    })

    it('una cuenta de ingreso con «articulo» en el nombre queda fuera', () => {
      /*
       * `mencionaArticulo` mira el NOMBRE de la cuenta, no su código. Con el
       * plan real solo `3.4` lo tiene, y ya se excluye por código; pero si
       * alguien añadiera «3.5 Ingresos por venta de artículos usados», sus
       * asientos desaparecerían del modal sin que ningún código lo explique.
       */
      const inventada = asiento({
        tipo: 'PAGO',
        impactoCaja: 9_000,
        lineas: [
          linea('1.2.1.E', 'Caja Ruta — Efectivo', 9_000, 0, 'caja-1'),
          linea('3.5', 'Ingresos por artículos usados', 0, 9_000),
        ],
      })

      const m = mapMovimientoLedgerResultado(inventada, 'INGRESO')
      expect(m.accountCode).toBe('3.5')
      expect(m.monto).toBe(9_000)
      // Pasa el prefijo pero cae por el nombre.
      expect(esIngresoContableGeneral(m)).toBe(false)
    })
  })
})
