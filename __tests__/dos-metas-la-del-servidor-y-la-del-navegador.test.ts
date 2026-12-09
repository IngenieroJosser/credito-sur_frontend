/**
 * La meta operativa se calcula con dos definiciones distintas, y esta prueba
 * las enfrenta caso por caso.
 *
 * - El **servidor**, para cualquier periodo que no sea HOY, suma
 *   `cuota.monto + cuota.montoInteresMora` de las cuotas de créditos
 *   ACTIVO/EN_MORA que cumplan una de tres condiciones
 *   (`credito-sur_backend/src/reports/reports.service.ts:1290-1348`):
 *     1. vencen dentro del rango,
 *     2. están PENDIENTE/PARCIAL/VENCIDA y vencieron **antes** del rango,
 *     3. están PAGADA, vencieron antes del rango y se cobraron dentro.
 *
 * - El **navegador**, en la pantalla de reportes operativos de admin, calcula
 *   `exigibleHasta(fin) − exigibleHasta(día anterior al inicio)` con
 *   `computeMontoExigibleHastaHoyFromCuotas`, que suma
 *   `montoNominal − montoPagado` de las cuotas NO pagadas vencidas hasta la
 *   fecha (`lib/rutas-core.ts:1255`, `lib/dashboard-operational-meta.ts:257`).
 *
 * No es una diferencia de redondeo: son cinco reglas distintas, y **las cinco
 * empujan en la misma dirección**, así que la meta del servidor es siempre
 * mayor o igual que la del navegador. Como la pantalla de admin imprime la
 * meta del navegador y, al lado, el `% eficiencia` que el servidor calculó con
 * la suya, dividir las dos cifras mostradas nunca da el porcentaje mostrado.
 *
 * ── DECIDIDO Y APLICADO ─────────────────────────────────────────────────────
 *
 * La decisión de negocio ya se tomó: manda la regla que el proyecto tenía
 * decidida para la jornada, la que `metaSegunLaReglaYaDecidida` reproduce aquí
 * abajo. Está implementada en el backend, en
 * `credito-sur_backend/src/reports/meta-recaudo.ts`, y es la única definición:
 * la del navegador se borró con `lib/dashboard-operational-meta.ts`, y ninguna
 * pantalla de reporte vuelve a calcularla —lo vigila
 * `__tests__/app/reportes-operativos/lo-que-hoy-se-ve.test.tsx`—.
 *
 * Esta prueba se queda como el REGISTRO de lo que se reemplazó: las dos
 * fórmulas viejas transcritas y las cinco diferencias medidas que justificaron
 * el cambio. Si alguien vuelve a introducir una de las dos, aquí están las
 * cifras que demuestran en qué se separaban.
 *
 * La decisión y su desarrollo están en `docs/dos-pantallas-dos-recaudos.md`.
 */
import type { CuotaOperativa } from '@/lib/types/cobranza'
import { computeMontoExigibleHastaHoyFromCuotas } from '@/lib/rutas-core'

/** Rango del periodo del caso: marzo de 2026. */
const INICIO = '2026-03-01'
const ANTES_DEL_INICIO = '2026-02-28'
const FIN = '2026-03-31'

/**
 * Transcripción fiel de la meta del servidor para periodos que no son HOY.
 * Se replica aquí, y no se importa, porque vive en el otro repositorio; las
 * líneas están citadas arriba para que la copia se pueda comprobar.
 */
function metaDelServidor(cuotas: CuotaOperativa[]): number {
  return cuotas.reduce((suma, c) => {
    const estado = String(c?.estado || '').toUpperCase()
    const vto = String(c?.fechaVencimiento || '')
    const pago = String(c?.fechaPago || '')

    const venceEnElRango = vto >= INICIO && vto <= FIN
    const moraArrastrada = ['PENDIENTE', 'PARCIAL', 'VENCIDA'].includes(estado) && vto < INICIO
    const pagadaViejaCobradaDentro =
      estado === 'PAGADA' && vto < INICIO && pago >= INICIO && pago <= FIN

    if (!venceEnElRango && !moraArrastrada && !pagadaViejaCobradaDentro) return suma
    return suma + Number(c?.monto || 0) + Number(c?.montoInteresMora || 0)
  }, 0)
}

/** La meta del navegador, con las dos llamadas que hace la pantalla de admin. */
function metaDelNavegador(cuotas: CuotaOperativa[]): number {
  const hastaFin = computeMontoExigibleHastaHoyFromCuotas(cuotas, FIN)
  const hastaAntes = computeMontoExigibleHastaHoyFromCuotas(cuotas, ANTES_DEL_INICIO)
  return Math.max(0, hastaFin - hastaAntes)
}

/**
 * La regla que el proyecto YA tiene decidida, extendida del día al periodo.
 *
 * No es una preferencia: está escrita en
 * `credito-sur_backend/src/routes/routes.service.ts:3253-3259`, sobre
 * `computeMetaOperativaVisita`, y es la que ve el cobrador en su pantalla:
 *
 *   «Meta del día de una visita: lo que había que cobrarle ANTES de cobrar. Es
 *   `pendiente exigible + lo ya recaudado hoy`, no solo el pendiente. Si se
 *   tomara solo el pendiente, cada abono le iría achicando la meta al cobrador
 *   y su efectividad (recaudo / meta) saldría inflada.»
 *
 * Sus cuatro decisiones, leídas de `computePendienteOperativoPrestamo` y
 * `computeCuotaObjetivo` (`proyeccion-visitas.ts:359-371`):
 *
 *   1. la base es `montoCuota ?? monto` MENOS `montoPagado`;
 *   2. se vuelve a sumar lo recaudado DENTRO del periodo que se mide;
 *   3. la fecha que manda es la EFECTIVA, así que una prórroga mueve la cuota
 *      de periodo;
 *   4. no se suma interés de mora, y es acumulativa hasta la fecha, así que la
 *      mora de periodos anteriores entra.
 *
 * Esta función la implementa para un periodo. Está aquí para que la propuesta
 * sea comprobable y no una afirmación: **no cambia ninguna fórmula en uso**.
 */
function metaSegunLaReglaYaDecidida(cuotas: CuotaOperativa[]): number {
  return cuotas.reduce((suma, c) => {
    const estado = String(c?.estado || '').toUpperCase()
    if (['ANULADA', 'ANULADO'].includes(estado)) return suma

    // Decisión 3: la fecha efectiva, no `fechaVencimiento`.
    const efectiva =
      estado === 'PRORROGADA' && c?.fechaVencimientoProrroga
        ? String(c.fechaVencimientoProrroga)
        : String(c?.fechaVencimiento || '')
    if (!efectiva || efectiva > FIN) return suma

    // Decisión 4: sin interés de mora, y acumulativa hasta el fin del periodo.
    const monto = Number(c?.montoNominal ?? c?.monto ?? 0)
    const pagado = Number(c?.montoPagado ?? 0)
    const pago = String(c?.fechaPago || '')
    const pagadoDentro = pago >= INICIO && pago <= FIN ? pagado : 0
    const pagadoAntes = pagado - pagadoDentro

    // Decisiones 1 y 2: neto de lo cobrado ANTES, bruto de lo cobrado DENTRO.
    return suma + Math.max(0, monto - pagadoAntes)
  }, 0)
}

describe('las dos metas operativas, caso por caso', () => {
  it('causa 1: la mora de meses anteriores entra en la del servidor y no en la del navegador', () => {
    const cuotas: CuotaOperativa[] = [
      { id: 'c1', estado: 'VENCIDA', fechaVencimiento: '2026-01-15', monto: 300_000 },
      { id: 'c2', estado: 'PENDIENTE', fechaVencimiento: '2026-03-10', monto: 200_000 },
    ]
    // El servidor cobra la cuota de enero otra vez dentro de la meta de marzo.
    expect(metaDelServidor(cuotas)).toBe(500_000)
    // El navegador solo cuenta lo que se hizo exigible en marzo.
    expect(metaDelNavegador(cuotas)).toBe(200_000)
  })

  it('causa 2: el abono parcial lo descuenta el navegador y no el servidor', () => {
    const cuotas: CuotaOperativa[] = [
      {
        id: 'c1',
        estado: 'PARCIAL',
        fechaVencimiento: '2026-03-10',
        monto: 200_000,
        montoPagado: 150_000,
      },
    ]
    expect(metaDelServidor(cuotas)).toBe(200_000)
    expect(metaDelNavegador(cuotas)).toBe(50_000)
  })

  it('causa 3: el interés de mora lo suma el servidor y no el navegador', () => {
    const cuotas: CuotaOperativa[] = [
      {
        id: 'c1',
        estado: 'PENDIENTE',
        fechaVencimiento: '2026-03-10',
        monto: 200_000,
        montoInteresMora: 24_000,
      },
    ]
    expect(metaDelServidor(cuotas)).toBe(224_000)
    expect(metaDelNavegador(cuotas)).toBe(200_000)
  })

  it('causa 4: una cuota vieja ya pagada dentro del periodo entra en la del servidor', () => {
    const cuotas: CuotaOperativa[] = [
      {
        id: 'c1',
        estado: 'PAGADA',
        fechaVencimiento: '2026-02-10',
        fechaPago: '2026-03-05',
        monto: 180_000,
        montoPagado: 180_000,
      },
    ]
    expect(metaDelServidor(cuotas)).toBe(180_000)
    // `isCuotaNoPagada` la descarta: para el navegador ya no hay nada que cobrar.
    expect(metaDelNavegador(cuotas)).toBe(0)
  })

  it('causa 4 bis: una cuota que vence DENTRO del periodo y ya está pagada también entra en la del servidor', () => {
    /*
     * La primera rama del `OR` del servidor no filtra por estado: cuenta
     * cualquier cuota que venza en el rango, pagada o no. Es la rama que
     * revela la política: su meta es «lo que vencía», no «lo que se debe».
     * `EstadoCuota` tiene cinco valores —PENDIENTE, PAGADA, PARCIAL, VENCIDA,
     * PRORROGADA— y los cinco pasan por esa rama.
     */
    const cuotas: CuotaOperativa[] = [
      {
        id: 'c1',
        estado: 'PAGADA',
        fechaVencimiento: '2026-03-10',
        fechaPago: '2026-03-10',
        monto: 200_000,
        montoPagado: 200_000,
      },
    ]
    expect(metaDelServidor(cuotas)).toBe(200_000)
    expect(metaDelNavegador(cuotas)).toBe(0)
  })

  it('causa 5: la prórroga mueve la cuota de periodo solo para el navegador', () => {
    const cuotas: CuotaOperativa[] = [
      {
        id: 'c1',
        estado: 'PRORROGADA',
        fechaVencimiento: '2026-03-10',
        fechaVencimientoProrroga: '2026-04-20',
        monto: 200_000,
      },
    ]
    // El servidor mira `fechaVencimiento`: marzo.
    expect(metaDelServidor(cuotas)).toBe(200_000)
    // El navegador mira la fecha efectiva: abril, fuera del periodo.
    expect(metaDelNavegador(cuotas)).toBe(0)
  })

  it('las cinco causas juntas: la del servidor es 3,6 veces la del navegador', () => {
    const cuotas: CuotaOperativa[] = [
      { id: 'c1', estado: 'VENCIDA', fechaVencimiento: '2026-01-15', monto: 300_000 },
      {
        id: 'c2',
        estado: 'PARCIAL',
        fechaVencimiento: '2026-03-10',
        fechaPago: '2026-03-11',
        monto: 200_000,
        montoPagado: 150_000,
        montoInteresMora: 24_000,
      },
      {
        id: 'c3',
        estado: 'PAGADA',
        fechaVencimiento: '2026-02-10',
        fechaPago: '2026-03-05',
        monto: 180_000,
        montoPagado: 180_000,
      },
      {
        id: 'c4',
        estado: 'PRORROGADA',
        fechaVencimiento: '2026-03-20',
        fechaVencimientoProrroga: '2026-04-20',
        monto: 120_000,
      },
      { id: 'c5', estado: 'PENDIENTE', fechaVencimiento: '2026-03-25', monto: 50_000 },
    ]
    const servidor = metaDelServidor(cuotas)
    const navegador = metaDelNavegador(cuotas)
    expect(servidor).toBe(874_000)
    expect(navegador).toBe(100_000)

    // Lo que ve la empleada de cartera en la pantalla de admin con un recaudo
    // de 100.000: la tarjeta dice meta 100.000 y eficiencia 11 %, porque el
    // porcentaje viene del servidor. 100.000 / 100.000 es el 100 %.
    const recaudo = 100_000
    const porcentajeQueMuestra = Math.round((recaudo / servidor) * 100)
    const porcentajeDeLasCifrasQueMuestra = Math.round((recaudo / navegador) * 100)
    expect(porcentajeQueMuestra).toBe(11)
    expect(porcentajeDeLasCifrasQueMuestra).toBe(100)

    /*
     * Y lo que daría la regla que el proyecto ya tiene decidida: ni una ni
     * otra. Entra la mora de enero (300.000) y la cuota de marzo bruta de lo
     * cobrado dentro del periodo (200.000); entra la de febrero porque se
     * cobró en marzo (180.000) y la del 25 (50.000); se queda fuera la
     * prorrogada a abril, y no se suma el interés de mora.
     */
    expect(metaSegunLaReglaYaDecidida(cuotas)).toBe(730_000)
    expect(Math.round((recaudo / 730_000) * 100)).toBe(14)
  })

  it('la del servidor nunca es menor que la del navegador: las cinco causas empujan igual', () => {
    const casos: CuotaOperativa[][] = [
      [{ id: 'a', estado: 'PENDIENTE', fechaVencimiento: '2026-03-10', monto: 100_000 }],
      [{ id: 'b', estado: 'VENCIDA', fechaVencimiento: '2025-12-01', monto: 1 }],
      [
        {
          id: 'c',
          estado: 'PARCIAL',
          fechaVencimiento: '2026-03-31',
          monto: 999_999,
          montoPagado: 999_998,
        },
      ],
      [],
    ]
    for (const cuotas of casos) {
      expect(metaDelServidor(cuotas)).toBeGreaterThanOrEqual(metaDelNavegador(cuotas))
    }
  })
})
