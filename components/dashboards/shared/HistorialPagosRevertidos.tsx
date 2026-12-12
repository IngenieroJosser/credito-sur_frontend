'use client'

import { useEffect, useState } from 'react'
import { Eye, RefreshCw } from 'lucide-react'
import Paginador from '@/components/ui/Paginador'
import { formatFechaHumanaBogota } from '@/lib/format-date'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { formatCurrency } from '@/lib/utils'
import { pagosService, type PagosResponse } from '@/services/pagos-service'

export default function HistorialPagosRevertidos({ onVerDetalle }: Readonly<{ onVerDetalle: (id: string) => void }>) {
  const [pagina, setPagina] = useState(1)
  const [secuencia, setSecuencia] = useState(0)
  const [respuesta, setRespuesta] = useState<PagosResponse | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    setCargando(true)
    setError(null)
    pagosService.obtenerPagos({ soloRevertidos: true, page: pagina, limit: 20 })
      .then(datos => { if (vigente) setRespuesta(datos) })
      .catch(err => { if (vigente) setError(mensajeDeError(err, 'No se pudo consultar los pagos revertidos.')) })
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
  }, [pagina, secuencia])

  return (
    <section aria-labelledby="historial-pagos-revertidos" aria-busy={cargando} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="historial-pagos-revertidos" className="text-base font-bold text-slate-900">Pagos revertidos</h2>
        <button type="button" disabled={cargando} onClick={() => setSecuencia(s => s + 1)}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 disabled:opacity-50">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Actualizar
        </button>
      </div>
      {cargando && <output className="block text-sm text-slate-500">Consultando pagos revertidos…</output>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
      {!cargando && !error && respuesta?.pagos.length === 0 && (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">No hay pagos revertidos.</p>
      )}
      {respuesta && respuesta.pagos.length > 0 && (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {respuesta.pagos.map(pago => {
            if (!pago.reversion) return null
            const cliente = pago.cliente ? `${pago.cliente.nombres} ${pago.cliente.apellidos}` : null
            return (
              <li key={pago.id} className="grid gap-2 p-4 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] sm:items-center sm:gap-4">
                <div className="min-w-0 break-words">
                  <p className="font-semibold text-slate-900">{pago.numeroPago}</p>
                  {cliente && <p className="text-slate-600">{cliente}</p>}
                </div>
                <div className="min-w-0 break-words text-slate-600">
                  <p>{formatFechaHumanaBogota(pago.reversion.revertidoEn)}</p>
                  {pago.reversion.motivo && <p>{pago.reversion.motivo}</p>}
                </div>
                <div className="flex items-center justify-between gap-3">
                  <p className="font-semibold tabular-nums text-slate-900">{formatCurrency(Number(pago.reversion.monto))}</p>
                  <button type="button" onClick={() => onVerDetalle(pago.id)} aria-label={`Ver detalle de ${pago.numeroPago}`}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-200 text-blue-700 hover:bg-blue-50">
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {respuesta && <Paginador pagina={respuesta.paginacion.pagina} totalPaginas={respuesta.paginacion.totalPaginas}
        onCambiar={setPagina} cargando={cargando} />}
    </section>
  )
}
