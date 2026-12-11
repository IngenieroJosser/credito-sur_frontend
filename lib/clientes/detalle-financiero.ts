import type { PagoDeCliente } from '@/services/clientes-service'
import type { CuotaOperativa } from '@/lib/types/cobranza'
import {
  isCuotaNoPagada,
  normalizeDateKey,
  resolveFechaEfectivaCuota,
} from '@/lib/rutas-core'

/**
 * Cuotas afectadas por un pago del detalle de cliente.
 *
 * Un pago puede cubrir varias cuotas. Si el vinculo no existe en una fila vieja,
 * se dice que no se sabe (`—`); nunca se inventa la cuota 1.
 */
export function textoCuotasDePagoCliente(pago: PagoDeCliente): string {
  const numeros = pago.detalles
    .map((detalle) => detalle.cuota?.numeroCuota)
    .filter((numero): numero is number => typeof numero === 'number')

  return numeros.join(', ') || '—'
}

/**
 * La deuda YA VENCIDA de un crédito, aparte de sus intereses de mora.
 *
 * Existe porque «mora acumulada» se estaba mostrando con los intereses
 * moratorios ya COBRADOS (`interesMoraPagado`), y eso puede ser $0 en un crédito
 * con veinte cuotas vencidas: los dos números son ciertos pero miden cosas
 * distintas, y juntos parecían una contradicción.
 *
 * Una cuota cuenta como vencida cuando su fecha efectiva (prórroga incluida) es
 * ANTERIOR a hoy —la misma regla que usa el proceso de mora—, no cuando el
 * proceso ya la marcó como `VENCIDA`. Así el indicador no depende de que el cron
 * haya corrido.
 */
export function calcularDeudaVencidaFromCuotas(
  cuotas: CuotaOperativa[] | null | undefined,
  hoyBogotaKey: string,
): { cuotasVencidas: number; saldoVencido: number; interesesMora: number } {
  if (!Array.isArray(cuotas) || cuotas.length === 0 || !hoyBogotaKey) {
    return { cuotasVencidas: 0, saldoVencido: 0, interesesMora: 0 }
  }

  let cuotasVencidas = 0
  let saldoVencido = 0
  let interesesMora = 0

  for (const c of cuotas) {
    if (!c || !isCuotaNoPagada(c)) continue
    const raw = resolveFechaEfectivaCuota(c) || String(c?.fechaVencimiento || '')
    const clave = normalizeDateKey(raw)
    if (!clave || clave >= hoyBogotaKey) continue

    const monto = Number(
      c.montoNominal ??
        c.monto ??
        Number(c.montoCapital || 0) + Number(c.montoInteres || 0),
    )
    const pagado = Number(c.montoPagado ?? 0)
    const pendiente = monto - pagado
    if (!(pendiente > 0)) continue
    cuotasVencidas += 1
    saldoVencido += pendiente
    interesesMora += Number(c.montoInteresMora ?? 0)
  }

  return { cuotasVencidas, saldoVencido, interesesMora }
}
