import type { VisitaParcial, VisitaRuta } from '@/lib/types/cobranza'
import type { PagoParcial } from '@/types/domain'
import type { DailyVisitsResponse } from '@/services/rutas-service'
import { shouldExcludeVisitaFromOperationalMeta } from '@/lib/rutas-core'
import { getHistorialJornadaBadge, hasGestionHistorial, type Resumen } from './visitas-del-historial'

type ResumenDelDia = DailyVisitsResponse['resumen']

export function resumirHistorial(
  filteredVisitas: VisitaRuta[],
  pagosRegularizados: PagoParcial[],
  resumenBackend: Partial<ResumenDelDia>,
): Resumen {
  const visitasOperativas = filteredVisitas.filter(
    (v: VisitaParcial) => !shouldExcludeVisitaFromOperationalMeta(v),
  )

  const meta = visitasOperativas.reduce((sum: number, v) => {
    return sum + Number(v?.montoCuotaNormal ?? v?.montoCuota ?? 0)
  }, 0)

  const recaudo = visitasOperativas.reduce((sum: number, v) => {
    return sum + Number(v?.recaudadoDelDia || 0)
  }, 0)

  // Una reprogramación cuenta como gestión aunque no forme parte de la meta.
  const visitados = filteredVisitas.filter((v: VisitaParcial) => {
    return Number(v?.recaudadoDelDia || 0) > 0 || hasGestionHistorial(v)
  }).length

  const total = filteredVisitas.length

  // El backend conoce las cifras contables. Solo añadimos pagos que aún no vio.
  const mayorQueElBackend = (clave: keyof ResumenDelDia, local: number) =>
    Math.max(Number(resumenBackend?.[clave] ?? 0), Number(local || 0))

  const regularizadoLocal = pagosRegularizados.reduce(
    (sum: number, p) => sum + Number(p?.montoTotal || 0),
    0,
  )

  const contableFinal = Number(resumenBackend?.recaudoContable ?? 0)
  const regularizadoFinal = mayorQueElBackend('recaudoRegularizado', regularizadoLocal)

  // El recaudo contable puede incluir pagos de otra jornada.
  const regularizadoQueFaltaba = Math.max(
    0,
    regularizadoFinal - Number(resumenBackend?.recaudoRegularizado ?? 0),
  )

  const recaudoFinal = Math.max(
    Number(resumenBackend?.recaudo ?? 0) + regularizadoQueFaltaba,
    Number(recaudo || 0),
  )
  const operativoFinal = Math.max(
    Number(resumenBackend?.recaudoOperativo ?? 0) + regularizadoQueFaltaba,
    Number(recaudo || 0),
  )
  const metaFinal = mayorQueElBackend('meta', meta)

  // La efectividad se recalcula: la del backend corresponde a su foto, y si
  // aquí el recaudo subió, esa cifra queda vieja.
  const efectividadFinal =
    metaFinal > 0
      ? Number(((recaudoFinal / metaFinal) * 100).toFixed(1))
      : recaudoFinal > 0
        ? 100
        : 0

  const resumenFinal: Resumen = {
    recaudo: recaudoFinal,
    meta: metaFinal,
    efectividad: efectividadFinal,
    // Los conteos mandan desde el backend, que sabe cuántas obligaciones
    // tenía la jornada. Aquí solo se ven las tarjetas que sobrevivieron al
    // filtrado, que son menos, y quedarse con el mayor de los dos inflaría el
    // día con visitas que el backend no reconoce.
    visitados: resumenBackend?.visitados != null ? Number(resumenBackend.visitados) : visitados,
    total: resumenBackend?.total != null ? Number(resumenBackend.total) : total,
    recaudoOperativo: operativoFinal,
    recaudoRegularizado: regularizadoFinal,
    // Este el frontend no lo puede calcular: depende de la fecha real de cada
    // pago, que el backend ya resolvió.
    recaudoContable: contableFinal,
    recaudoEfectivo: Number(resumenBackend?.recaudoEfectivo ?? 0),
    recaudoTransferencia: Number(resumenBackend?.recaudoTransferencia ?? 0),
    recaudoContableEfectivo: Number(resumenBackend?.recaudoContableEfectivo ?? 0),
    recaudoContableTransferencia: Number(resumenBackend?.recaudoContableTransferencia ?? 0),
    recaudoRegularizadoEfectivo: Number(resumenBackend?.recaudoRegularizadoEfectivo ?? 0),
    recaudoRegularizadoTransferencia: Number(resumenBackend?.recaudoRegularizadoTransferencia ?? 0),
    gastos: Number(resumenBackend?.gastos ?? 0),
    netoEfectivoRuta: Number(resumenBackend?.netoEfectivoRuta ?? 0),
    jornadaId: resumenBackend?.jornadaId ?? null,
    jornadaEstado: resumenBackend?.jornadaEstado ?? null,
    jornadaCerradaEn: resumenBackend?.jornadaCerradaEn ?? null,
    jornadaRegularizadaEn: resumenBackend?.jornadaRegularizadaEn ?? null,
  }

  const badge = getHistorialJornadaBadge(resumenFinal)
  if (badge) {
    resumenFinal.jornadaEtiqueta = badge.label
    resumenFinal.jornadaEtiquetaColor = badge.color
  }

  return resumenFinal
}
