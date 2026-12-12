/**
 * De asiento contable a movimiento de pantalla.
 *
 * ── Por qué está aquí y no dentro de la página ────────────────────────────
 *
 * Estas dos funciones son el tubo por el que pasa TODO lo que el panel
 * contable muestra, y vivían dentro de un componente de 3.000 líneas, así que
 * no se podían probar. El modal de «Historial de Ingresos» salía en blanco y
 * no había forma de saber en qué paso se perdían los asientos sin tener la
 * base de desarrollo delante.
 *
 * Ahora se les pueden pasar asientos construidos a mano con el plan de cuentas
 * real: `contabilidad-ledger.test.ts`.
 *
 * ── El plan de cuentas real del sistema ───────────────────────────────────
 *
 * Comprobado en `src/prisma/seed-accounting.ts` del backend, no supuesto:
 *
 *     1.x  ACTIVOS      (cajas, cartera, inventario)      DEBITORA
 *     2.x  PATRIMONIO Y PASIVOS                           ACREEDORA
 *     3.1  Ingresos por Intereses                         ACREEDORA
 *     3.2  Ingresos por Mora                              ACREEDORA
 *     3.3  Otros Ingresos Oper.                           ACREEDORA
 *     3.4  Ingresos por Artículos                         ACREEDORA
 *     4.1  Gastos de Ruta                                 DEBITORA
 *     4.2  Gastos Administrativos                         DEBITORA
 *     4.3  Pérdidas Incobrables                           DEBITORA
 *     5.1  Costo de Artículos Vendidos                    DEBITORA
 *
 * Así que filtrar ingresos por `3.` y egresos por `4.` SÍ corresponde al plan
 * implementado. Lo que no cuadra es `5.x`: son COSTOS, el cálculo de utilidad
 * del backend los suma (`startsWith('4.') || startsWith('5.')`) y el listado
 * de egresos los deja fuera porque exige `4.`. La tarjeta de utilidad y la
 * lista de egresos no se pueden cuadrar entre sí.
 *
 * ── Y los tipos de asiento que existen de verdad ─────────────────────────
 *
 * `ReferenceTypeContable` en el esquema: PAGO, DESEMBOLSO, GASTO,
 * VENTA_ARTICULO, BASE, CONSOLIDACION, ARQUEO, ABONO_DEUDA, APERTURA, AJUSTE,
 * CASTIGO_CARTERA, INGRESO, EGRESO.
 *
 * `CUOTA_INICIAL` NO está entre ellos, así que el filtro que excluye cuotas
 * iniciales de los ingresos nunca descarta nada por esta vía: esos asientos
 * llegan como `PAGO`. Y de la lista `REFERENCIAS_NO_EGRESO` solo tres nombres
 * -AJUSTE, VENTA_ARTICULO, DESEMBOLSO- existen en este enum; los demás
 * (`APERTURA_CAJA`, `SOLICITUD_BASE`, `TRANSFERENCIA_INTERNA`,
 * `DEUDA_COBRADOR`) se escribieron para la forma del endpoint de
 * transacciones, que es otra.
 */
import type { MovimientoLedger as ApiMovimientoLedger, VistaEgreso } from '@/services/contabilidad-service';

/** De dónde viene el dinero de un movimiento, tal como lo lee la pantalla. */
export type OrigenMovimientoContable = 'TODOS' | 'EMPRESA' | 'COBRADOR' | 'CLIENTE' | 'SISTEMA'

/**
 * Un movimiento como lo consume el panel contable.
 *
 * Estaba declarado dentro de la página. Vive aquí porque es la salida de
 * los mapeadores y la entrada de los clasificadores, así que tenerlo en el
 * componente obligaba a que cualquier prueba del tubo arrastrara las 3.000
 * líneas de la pantalla.
 */
export interface MovimientoContable {
  id: string
  numero?: string // TRX-IN... TRX-OUT...
  fecha: string
  concepto: string
  tipo: 'INGRESO' | 'EGRESO' | 'TRANSFERENCIA' | 'DEUDA_COBRADOR'
  monto: number
  categoria: string // Ej: 'Transporte', 'Papelería', 'Aporte Capital'
  responsable: string
  origen: Exclude<OrigenMovimientoContable, 'TODOS'> // Quién generó el movimiento
  estado: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO'
  referencia?: string // Número de recibo, factura, etc.
  rutaId?: string
  cajaId: string
  cajaOrigenId?: string
  tipoReferencia?: string
  referenciaId?: string
  caja?: string
  accountCode?: string
  accountName?: string
  direction?: 'IN' | 'OUT'
  impactoCaja?: number
  origenGestion?: string | null
  fechaOperativaRuta?: string | null
}

export const mapMovimientoLedger = (m: ApiMovimientoLedger): MovimientoContable => {
  const impactoCaja = Number(m.impactoCaja || 0)
  const tipoLedger = String(m.tipo || '').toUpperCase()
  const esVentaArticulo = tipoLedger === 'VENTA_ARTICULO'
  const esVentaArticuloFinanciada = esVentaArticulo && impactoCaja === 0
  const tipo: MovimientoContable['tipo'] =
    tipoLedger === 'CONSOLIDACION' || tipoLedger === 'TRANSFERENCIA' || esVentaArticuloFinanciada
      ? 'TRANSFERENCIA'
      : impactoCaja < 0
        ? 'EGRESO'
        : 'INGRESO'
  const montoCaja = Math.abs(impactoCaja)
  const montoContable = Math.abs(Number(m.totalDebito || m.totalCredito || 0))

  return {
    id: m.id,
    numero: m.referenciaId,
    fecha: m.fecha,
    concepto: esVentaArticuloFinanciada
      ? `Venta de artículo financiado — ${m.descripcion || 'asiento contable sin entrada de caja'}`
      : m.descripcion || m.tipo,
    tipo,
    monto: esVentaArticulo ? montoCaja : Math.abs(impactoCaja || montoContable),
    categoria: esVentaArticuloFinanciada ? 'Asiento contable de venta' : (m.accountName || m.tipo || 'GENERAL'),
    responsable: m.creadoPorId || 'Sistema',
    origen: tipoLedger === 'PAGO'
      ? 'CLIENTE'
      : tipoLedger === 'CONSOLIDACION' || tipoLedger === 'TRANSFERENCIA'
        ? 'COBRADOR'
        : 'EMPRESA',
    estado: 'APROBADO',
    referenciaId: m.referenciaId,
    tipoReferencia: m.tipo,
    cajaId: m.cajaId || m.lineas.find((linea) => linea.cajaId)?.cajaId || '',
    caja: m.caja || m.lineas.find((linea) => linea.caja)?.caja || undefined,
    accountCode: m.accountCode || undefined,
    accountName: m.accountName || undefined,
    direction: m.direction,
    impactoCaja,
    origenGestion: m.origenGestion || null,
    fechaOperativaRuta: m.fechaOperativaRuta || null,
  }
}

export const mapMovimientoLedgerResultado = (m: ApiMovimientoLedger, tipoResultado: 'INGRESO' | 'EGRESO'): MovimientoContable => {
  const prefix = tipoResultado === 'INGRESO' ? '3.' : '4.'
  const lineasResultado = (m.lineas || []).filter((linea) =>
    linea.accountCode.startsWith(prefix) &&
    (tipoResultado !== 'INGRESO' || !linea.accountCode.startsWith('3.4')),
  )
  const montoResultado = lineasResultado.reduce((acc, linea) => {
    const debito = Number(linea.debitAmount || 0)
    const credito = Number(linea.creditAmount || 0)
    return acc + (tipoResultado === 'INGRESO' ? credito - debito : debito - credito)
  }, 0)
  const cuentaResultado = lineasResultado.find((linea) =>
    tipoResultado === 'INGRESO'
      ? Number(linea.creditAmount) > Number(linea.debitAmount)
      : Number(linea.debitAmount) > Number(linea.creditAmount),
  ) ?? lineasResultado[0]
  const base = mapMovimientoLedger(m)

  return {
    ...base,
    tipo: tipoResultado,
    monto: Math.max(0, montoResultado),
    accountCode: cuentaResultado?.accountCode,
    accountName: cuentaResultado?.accountName,
    categoria: cuentaResultado?.accountName || base.categoria,
    tipoReferencia: m.tipo,
  }
}

const operacionesDeSalida: Record<string, string> = {
  BASE: 'Entrega de base a otra caja',
  CONSOLIDACION: 'Traslado entre cajas',
  ARQUEO: 'Movimiento de cierre de caja',
  DESEMBOLSO: 'Desembolso de crédito',
  GASTO: 'Pago de gasto',
  AJUSTE: 'Ajuste de caja',
}

/** Un costo puede existir sin salida de caja; un traslado no es un gasto. */
export function mapHistorialEgreso(m: ApiMovimientoLedger, vista: VistaEgreso): MovimientoContable {
  const saldoDebe = (linea: ApiMovimientoLedger['lineas'][number]) =>
    Number(linea.debitAmount) - Number(linea.creditAmount)
  const lineas = m.lineas.filter(linea => vista === 'SALIDAS_CAJA'
    ? Boolean(linea.cajaId) && saldoDebe(linea) < 0
    : linea.accountType === vista)
  const base = mapMovimientoLedger(m)
  const primera = lineas[0]
  const monto = lineas.reduce((total, linea) => total + (vista === 'SALIDAS_CAJA' ? -saldoDebe(linea) : saldoDebe(linea)), 0)
  let categoria: string
  if (vista === 'SALIDAS_CAJA') {
    categoria = operacionesDeSalida[m.tipo] ?? 'Otra salida de caja'
  } else {
    categoria = (monto < 0 ? 'Reversión · ' : '') + (primera?.accountName ?? (vista === 'COSTOS' ? 'Costo' : 'Gasto'))
  }
  return { ...base, tipo: 'EGRESO', monto, categoria, accountCode: primera?.accountCode,
    accountName: primera?.accountName, cajaId: primera?.cajaId ?? base.cajaId, caja: primera?.caja ?? base.caja }
}
