export type MovimientoClasificable = {
  tipo?: string
  tipoReferencia?: string
  /** Lo manda el backend (`accounting.service.ts:100`); el tipo no lo declaraba. */
  referenciaId?: string | null
  monto?: number
  concepto?: string | null
  accountCode?: string | null
  accountName?: string | null
  categoria?: string | null
  direction?: 'IN' | 'OUT' | null
  impactoCaja?: number | null
  impactoResultado?: number | null
  /**
   * El desglose del impacto en resultados, por componentes. Lo manda el
   * backend desde 2026-12-03; antes sólo venía el neto.
   */
  resultado?: {
    ingresos?: number | null
    costoDeVentas?: number | null
    gastosOperativos?: number | null
  } | null
  /** Las líneas del asiento, cuando el endpoint las trae. */
  lineas?: Array<{
    accountCode?: string | null
    debitAmount?: number | null
    creditAmount?: number | null
  }> | null
}

/** Los tres componentes del impacto en resultados de un movimiento. */
export type ComponentesDeResultado = {
  ingresos: number
  costoDeVentas: number
  gastosOperativos: number
}

const cifra = (valor: unknown): number =>
  typeof valor === 'number' && Number.isFinite(valor) ? valor : 0

/**
 * Los componentes del resultado de un movimiento, sin reducirlo a una sola
 * clasificación.
 *
 * ── Por qué no basta con `accountCode` ───────────────────────────────────
 *
 * La venta de un artículo reconoce la venta (3.4) y su costo (5.1) en el MISMO
 * asiento. El backend manda una sola `accountCode` —la primera 3.x que
 * encuentra— así que el movimiento llegaba rotulado como ingreso y el costo no
 * aparecía en ninguna parte. Y al contrario: un costo sin línea de ingreso
 * llegaba como 5.1 y el clasificador de egresos, que exige `4.`, lo descartaba.
 * El mismo costo se veía o no según cómo estuviera armado el asiento.
 *
 * ── Tres fuentes, en este orden, y por qué ───────────────────────────────
 *
 *  1. `resultado`, que es el desglose que manda el backend nuevo;
 *  2. `lineas`, sumando por prefijo de cuenta, para cuando la respuesta viene
 *     de un backend anterior que aún no lo trae —el caso de un frontend nuevo
 *     contra un backend viejo durante el despliegue en dos etapas—;
 *  3. el neto y la cuenta principal, que es lo único que había antes.
 *
 * La tercera es una aproximación y lo dice: con un asiento mixto no puede
 * saber cuánto fue ingreso y cuánto costo, así que deja el neto donde la
 * cuenta principal indique y no inventa un desglose.
 */
export function componentesDeResultado(
  m: MovimientoClasificable,
): ComponentesDeResultado {
  if (m.resultado) {
    return {
      ingresos: cifra(m.resultado.ingresos),
      costoDeVentas: cifra(m.resultado.costoDeVentas),
      gastosOperativos: cifra(m.resultado.gastosOperativos),
    }
  }

  if (m.lineas?.length) {
    const porPrefijo = (prefijo: string, debeMenosHaber: boolean) =>
      m.lineas!.reduce((suma, l) => {
        if (!String(l.accountCode ?? '').startsWith(prefijo)) return suma
        const debe = cifra(l.debitAmount)
        const haber = cifra(l.creditAmount)
        return suma + (debeMenosHaber ? debe - haber : haber - debe)
      }, 0)

    return {
      ingresos: porPrefijo('3.', false),
      costoDeVentas: porPrefijo('5.', true),
      gastosOperativos: porPrefijo('4.', true),
    }
  }

  // Sin desglose ni líneas: el neto, puesto donde diga la cuenta principal.
  const neto = cifra(m.impactoResultado)
  const cuenta = String(m.accountCode ?? '')
  if (cuenta.startsWith('5.')) {
    return { ingresos: 0, costoDeVentas: -neto, gastosOperativos: 0 }
  }
  if (cuenta.startsWith('4.')) {
    return { ingresos: 0, costoDeVentas: 0, gastosOperativos: -neto }
  }
  return { ingresos: neto, costoDeVentas: 0, gastosOperativos: 0 }
}

/**
 * ¿Este asiento reconoce ingreso y costo a la vez?
 *
 * Es el caso que la etiqueta única no sabe contar: la pantalla lo usa para
 * enseñar el costo al lado de la venta en vez de dejar sólo el margen.
 */
export function esAsientoMixto(m: MovimientoClasificable): boolean {
  const { ingresos, costoDeVentas } = componentesDeResultado(m)
  return ingresos !== 0 && costoDeVentas !== 0
}

/**
 * Movimientos que entran plata a una caja pero NO son ingreso contable.
 *
 * La distincion es la que separa el flujo de caja del estado de resultados: que
 * entre dinero no significa que se haya ganado. Aqui caen tres familias:
 *
 *  - Movimientos de un bolsillo a otro (APERTURA_CAJA, TRANSFERENCIA_INTERNA,
 *    CIERRE_RUTA, ACTIVACION_RUTA, SOLICITUD_BASE): la plata cambia de caja, la
 *    empresa no gano nada. Contarlos inflaria los ingresos cada vez que un
 *    cobrador recibe su base.
 *  - Recuperacion de una cuenta por cobrar (ABONO_DEUDA): el cobrador pagando la
 *    deuda que quedo de un cierre descuadrado. Esa plata ya era de la empresa y
 *    estaba registrada como deuda suya; cobrarla cancela la cuenta, no genera
 *    ganancia.
 *  - La cuota inicial y la venta de articulo, que se reconocen por su propio
 *    camino (margen de articulos) y se contarian dos veces si entraran aqui.
 */
const REFERENCIAS_NO_INGRESO = new Set([
  'CUOTA_INICIAL',
  'RESTAURACION_CUOTA_INICIAL',
  'REVERSO_CUOTA_INICIAL',
  'VENTA_ARTICULO',
  'AJUSTE',
  'REVERSO_CUOTA_INICIAL',
  'ABONO_DEUDA',
  'PRESTAMO',
  'DESEMBOLSO',
  'SOLICITUD_BASE',
  'SOLICITUD_BASE_EFECTIVO',
  'APERTURA_CAJA',
  'TRANSFERENCIA_INTERNA',
  'CIERRE_RUTA',
  'ACTIVACION_RUTA',
])

/**
 * Movimientos que sacan plata de una caja pero NO son gasto.
 *
 * Mismo criterio que `REFERENCIAS_NO_INGRESO` al reves. El caso que mas confunde
 * es PRESTAMO/DESEMBOLSO: desembolsar vacia la caja, pero no es un gasto, es
 * convertir efectivo en cartera. El activo sigue siendo de la empresa, solo
 * cambio de forma. Tratarlo como gasto haria que un dia de muchos desembolsos
 * apareciera como un dia de perdidas enormes.
 *
 * DEUDA_COBRADOR tampoco es gasto: es una cuenta por cobrar contra el cobrador
 * que no cuadro su cierre, no plata perdida.
 */
const REFERENCIAS_NO_EGRESO = new Set([
  'AJUSTE',
  'VENTA_ARTICULO',
  'DEUDA_COBRADOR',
  'PRESTAMO',
  'DESEMBOLSO',
  'SOLICITUD_BASE',
  'SOLICITUD_BASE_EFECTIVO',
  'APERTURA_CAJA',
  'TRANSFERENCIA_INTERNA',
  'CIERRE_RUTA',
  'ACTIVACION_RUTA',
])

const normalize = (value?: string | null) => String(value || '').toUpperCase()

const mencionaArticulo = (m: MovimientoClasificable) => {
  const text = `${m.accountName || ''} ${m.categoria || ''}`.toUpperCase()
  return text.includes('ARTICULO') || text.includes('ARTÍCULO')
}

export const esCuotaInicialContable = (m: MovimientoClasificable) => {
  const tipo = normalize(m.tipo)
  const referencia = normalize(m.tipoReferencia)
  return (
    (tipo === 'INGRESO' && (referencia === 'CUOTA_INICIAL' || referencia === 'RESTAURACION_CUOTA_INICIAL')) ||
    (tipo === 'EGRESO' && referencia === 'REVERSO_CUOTA_INICIAL')
  )
}

// Ingreso operativo: incrementa resultado del negocio. No es simplemente una entrada de caja.
export const esIngresoOperativoContable = (m: MovimientoClasificable) => {
  if (normalize(m.tipo) !== 'INGRESO') return false
  if (Number(m.monto || 0) <= 0) return false

  const accountCode = String(m.accountCode || '')
  if (accountCode.startsWith('3.4')) return false
  if (mencionaArticulo(m)) return false

  return !REFERENCIAS_NO_INGRESO.has(normalize(m.tipoReferencia))
}

// Ingreso contable general del panel: cuentas de resultado 3.x,
// separando cuotas iniciales/artículos porque tienen su propia tarjeta.
// No incluye entradas de caja/base 1.x aunque el movimiento tenga tipo INGRESO.
export const esIngresoContableGeneral = (m: MovimientoClasificable) => {
  if (normalize(m.tipo) !== 'INGRESO') return false
  if (Number(m.monto || 0) <= 0) return false

  const accountCode = String(m.accountCode || '')
  if (accountCode.startsWith('3.4')) return false
  if (mencionaArticulo(m)) return false
  if (esCuotaInicialContable(m)) return false

  return accountCode.startsWith('3.')
}

// Egreso operativo: gasto real del negocio. No es desembolso de cartera, reverso ni traslado interno.
export const esEgresoOperativoContable = (m: MovimientoClasificable) => {
  if (normalize(m.tipo) !== 'EGRESO') return false
  if (Number(m.monto || 0) <= 0) return false

  const accountCode = String(m.accountCode || '')
  if (accountCode && !accountCode.startsWith('4.')) return false
  if (mencionaArticulo(m)) return false

  return !REFERENCIAS_NO_EGRESO.has(normalize(m.tipoReferencia))
}

export const getEntradaCajaFisica = (m: MovimientoClasificable & { impactoCaja?: number | null }) => {
  const impacto = Number(m.impactoCaja || 0)
  return impacto > 0 ? impacto : 0
}

export const getSalidaCajaFisica = (m: MovimientoClasificable & { impactoCaja?: number | null }) => {
  const impacto = Number(m.impactoCaja || 0)
  return impacto < 0 ? Math.abs(impacto) : 0
}

export type EtiquetaMovimientoContable = {
  label: string
  positivo: boolean
  className: string
}

export const getEtiquetaMovimientoContable = (m: MovimientoClasificable): EtiquetaMovimientoContable => {
  const tipo = normalize(m.tipo)
  const ref = normalize(m.tipoReferencia)
  const accountCode = String(m.accountCode || '')
  const concepto = normalize(m.concepto)
  const referenciaId = normalize(m.referenciaId)
  const esReversa =
    (ref === 'AJUSTE' && referenciaId.startsWith('REVERSA:')) ||
    concepto.startsWith('REVERSA DE ASIENTO') ||
    concepto.startsWith('REVERSA DE DESEMBOLSO') ||
    concepto.includes('REVERSA DE ASIENTO') ||
    concepto.includes('REVERSA DE ASIENTO')

  const esReapertura = ref === 'AJUSTE' && referenciaId.startsWith('REAPERTURA:')

  // Detectar reversa de reapertura (cuando el concepto menciona reapertura o el referenciaId tiene patrón específico)
  const esReversaReapertura =
    esReversa &&
    (concepto.includes('REAPERTURA') || referenciaId.includes('REAPERTURA'))

  // Detectar aprobación de gasto provisional
  const esAprobacionGasto =
    (ref === 'GASTO' && referenciaId.startsWith('APROBADO:')) ||
    concepto.includes('GASTO PROVISIONAL APROBADO') ||
    concepto.includes('APROBACIÓN DE GASTO') ||
    (accountCode.startsWith('4.') && concepto.includes('GASTO'))

  if (esAprobacionGasto) {
    return { label: 'GASTO APROBADO', positivo: false, className: 'bg-amber-100 text-amber-700' }
  }

  if (esIngresoOperativoContable(m)) {
    return { label: 'INGRESO', positivo: true, className: 'bg-emerald-100 text-emerald-700' }
  }
  if (esEgresoOperativoContable(m)) {
    return { label: 'GASTO', positivo: false, className: 'bg-rose-100 text-rose-700' }
  }
  if (ref === 'REVERSO_CUOTA_INICIAL') {
    return { label: 'REVERSO CUOTA', positivo: false, className: 'bg-slate-100 text-slate-700' }
  }
  if (esCuotaInicialContable(m) || (ref === 'VENTA_ARTICULO' && Number(m.monto || 0) > 0)) {
    return { label: 'CUOTA INICIAL', positivo: true, className: 'bg-amber-100 text-amber-700' }
  }
  if (esReapertura) {
    const impactoCaja = Number(m.impactoCaja || 0)
    const positivo = impactoCaja !== 0 ? impactoCaja > 0 : Number(m.monto || 0) >= 0
    return { label: 'REAPERTURA', positivo, className: 'bg-slate-100 text-slate-700' }
  }
  if (esReversaReapertura) {
    const impactoCaja = Number(m.impactoCaja || 0)
    const positivo = impactoCaja !== 0 ? impactoCaja > 0 : Number(m.monto || 0) >= 0
    return { label: 'REVERSA REAPERTURA', positivo, className: 'bg-slate-100 text-slate-700' }
  }
  if (esReversa) {
    const impactoCaja = Number(m.impactoCaja || 0)
    const positivo = impactoCaja !== 0 ? impactoCaja > 0 : Number(m.monto || 0) >= 0
    return { label: 'REVERSA', positivo, className: 'bg-slate-100 text-slate-700' }
  }
  if (ref === 'DESEMBOLSO' || ref === 'PRESTAMO' || concepto.includes('DESEMBOLSO')) {
    return { label: 'DESEMBOLSO', positivo: false, className: 'bg-blue-100 text-blue-700' }
  }
  if (ref === 'AJUSTE' || concepto.includes('REVERSO')) {
    const impactoCaja = Number(m.impactoCaja || 0)
    const positivo = impactoCaja !== 0
      ? impactoCaja > 0
      : Number(m.monto || 0) >= 0 && !accountCode.startsWith('3.4')
    return { label: 'AJUSTE', positivo, className: 'bg-slate-100 text-slate-700' }
  }
  if (tipo === 'TRANSFERENCIA' || ref === 'TRANSFERENCIA_INTERNA' || ref === 'CONSOLIDACION') {
    const positivo = m.direction === 'IN'
    return {
      label: positivo ? 'RECEPCIÓN' : 'ENVÍO',
      positivo,
      className: positivo ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700',
    }
  }
  if (mencionaArticulo(m)) {
    return { label: 'ARTÍCULO', positivo: Number(m.monto || 0) >= 0, className: 'bg-amber-100 text-amber-700' }
  }

  const positivo = tipo === 'INGRESO' || m.direction === 'IN'
  return {
    label: tipo || 'MOVIMIENTO',
    positivo,
    className: positivo ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700',
  }
}
