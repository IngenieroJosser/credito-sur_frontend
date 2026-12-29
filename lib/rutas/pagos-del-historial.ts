import type { Cliente, PrestamoParcial, PagoParcial } from '@/types/domain'
import { isPagoCierrePendiente, isPagoConfirmadoParaRecaudo } from '@/lib/ruta-recaudos'
import type { VisitaRuta } from '@/lib/types/cobranza'
import { frecuenciaToPeriodoRuta } from '@/lib/rutas-core'
import { normalizarTipoCredito } from '@/lib/creditos/tipo-credito'
import { normalizeNivelRiesgo } from './visitas-del-historial'

// El historial tiene una fila por préstamo: un pago puede cubrir varias cuotas.
export function indexarPagosDelDia(pagosDelDia: PagoParcial[], fechaClave: string) {
  const pagosOperativos: PagoParcial[] = []
  const pagosRegularizados: PagoParcial[] = []
  const pagosByPrestamo = new Map<string, number>()
  const regularizadoPorCliente: Record<string, number> = {}
  const regularizadoPorPrestamo: Record<string, number> = {}

  for (const pago of Array.isArray(pagosDelDia) ? pagosDelDia : []) {
    if (!isPagoConfirmadoParaRecaudo(pago)) continue
    const prestamoId = String(pago.prestamoId || pago.prestamo?.id || '')
    if (isPagoCierrePendiente(pago)) {
      if (String(pago.fechaOperativaRuta || '').slice(0, 10) !== fechaClave) continue
      pagosRegularizados.push(pago)
      const monto = Number(pago.montoTotal || 0)
      if (!(monto > 0)) continue
      const clienteId = String(pago.clienteId || pago.cliente?.id || '')
      if (clienteId) regularizadoPorCliente[clienteId] = (regularizadoPorCliente[clienteId] || 0) + monto
      if (prestamoId) regularizadoPorPrestamo[prestamoId] = (regularizadoPorPrestamo[prestamoId] || 0) + monto
    } else {
      pagosOperativos.push(pago)
      const monto = Number(pago.montoTotal ?? pago.monto ?? pago.valor ?? 0)
      const id = prestamoId.trim()
      if (!id || monto <= 0) continue
      pagosByPrestamo.set(id, (pagosByPrestamo.get(id) || 0) + monto)
    }
  }
  return { pagosOperativos, pagosRegularizados, pagosByPrestamo, regularizadoPorCliente, regularizadoPorPrestamo }
}

export function visitasPorPagosSinTarjeta(
  fechaClave: string,
  existentes: ReadonlySet<string>,
  cantidadVisitas: number,
  pagosOperativos: PagoParcial[],
  pagosRegularizados: PagoParcial[],
): VisitaRuta[] {
  const grupos = new Map<string, { pago: PagoParcial; total: number; index: number }>()
  for (const [index, pago] of [...pagosOperativos, ...pagosRegularizados].entries()) {
    const clienteId = pago.clienteId || pago.cliente?.id
    if (!clienteId) continue
    const prestamoId = pago.prestamoId || pago.prestamo?.id
    const clave = prestamoId ? `loan-${prestamoId}` : `client-${clienteId}`
    if (existentes.has(clave)) continue
    const monto = Number(pago.montoTotal || 0)
    const grupo = grupos.get(clave)
    if (grupo) grupo.total += monto
    else grupos.set(clave, { pago, total: monto, index })
  }

  return Array.from(grupos.values(), (item, offset): VisitaRuta => {
    const p = item.pago
    const cid = p.clienteId || p.cliente?.id || ''
    const pid = String(p.prestamoId || p.prestamo?.id || '')
    const primerDetalle = Array.isArray(p?.detalles) ? p.detalles[0] : undefined
    const cuotaDetalle = primerDetalle?.cuota || p?.cuota || undefined
    const prestamo: PrestamoParcial = p?.prestamo || {}
    const cliente: Partial<Cliente> = p?.cliente || {}
    const nombreCliente = cliente
      ? `${cliente.nombres || ''} ${cliente.apellidos || ''}`.trim()
      : ''
    const saldoPendiente = Number(prestamo?.saldoPendiente ?? 0)
    const cuotaMonto = Number(cuotaDetalle?.monto ?? primerDetalle?.monto ?? item.total ?? 0)
    const tipoPrestamo = normalizarTipoCredito(prestamo?.tipoPrestamo, prestamo?.tipo)
    const regularizado = isPagoCierrePendiente(p)
    return {
      id: `pago-${p?.id || item.index}-${fechaClave}`,
      cliente: nombreCliente || 'Cliente',
      clienteDni: cliente?.dni || '',
      direccion: cliente?.direccion || '',
      telefono: cliente?.telefono || '',
      horaSugerida: '08:00 AM',
      montoCuota: cuotaMonto > 0 ? cuotaMonto : item.total,
      saldoTotal: saldoPendiente,
      estado: 'pagado',
      proximaVisita: fechaClave,
      ordenVisita: cantidadVisitas + offset + 1,
      prioridad: cliente?.nivelRiesgo === 'ROJO' ? 'alta' : 'media',
      nivelRiesgo: normalizeNivelRiesgo(cliente?.nivelRiesgo),
      cobradorId: '',
      periodoRuta: frecuenciaToPeriodoRuta(
        prestamo?.frecuenciaRuta || prestamo?.frecuenciaPago || prestamo?.frecuencia || 'DIA',
      ),
      clienteId: cid,
      prestamoId: pid,
      cuotaActual: cuotaDetalle?.numeroCuota,
      cuotasTotales: prestamo?.cantidadCuotas,
      tipoPrestamo,
      articuloNombre:
        tipoPrestamo === 'ARTICULO'
          ? prestamo?.articulo || prestamo?.descripcionArticulo || 'Artículo'
          : 'Préstamo',
      recaudadoDelDia: regularizado ? 0 : item.total,
      recaudadoRegularizadoDespues: regularizado ? item.total : 0,
    }
  })
}
