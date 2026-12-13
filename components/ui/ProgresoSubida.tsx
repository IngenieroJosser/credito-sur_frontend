import type { AxiosProgressEvent } from 'axios'

export type AlSubir = (evento: AxiosProgressEvent) => void

export function ProgresoSubida({ evento, procesando }: Readonly<{
  evento: AxiosProgressEvent | null
  procesando: string
}>) {
  const avance = evento?.progress
  const enviado = avance === 1
  const porcentaje = avance == null ? undefined : Math.floor(avance * 100)
  const segundos = evento?.estimated
  const estimacion = segundos != null && Number.isFinite(segundos) && segundos > 0
    ? ' · ' + Math.ceil(segundos) + ' s aprox.' : ''
  return (
    <div className="space-y-2 text-xs font-semibold text-sky-900" role="status">
      <div className="flex flex-wrap justify-between gap-1">
        <span>{enviado ? procesando : 'Subiendo…' + estimacion}</span>
        {!enviado && porcentaje != null && <span className="tabular-nums">{porcentaje}%</span>}
      </div>
      <div role="progressbar" aria-label={enviado ? procesando : 'Subida del archivo'}
        aria-valuenow={enviado ? undefined : porcentaje} className="h-2 overflow-hidden rounded-full bg-sky-100">
        <div className={enviado || porcentaje == null
          ? 'h-full bg-teal-500 motion-safe:animate-pulse'
          : 'h-full rounded-full bg-sky-600 transition-[width]'}
          style={{ width: enviado || porcentaje == null ? '100%' : porcentaje + '%' }} />
      </div>
    </div>
  )
}
