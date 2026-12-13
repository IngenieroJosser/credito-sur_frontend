import { useState } from 'react'
import { Check, Copy, Share2 } from 'lucide-react'

function avisoDelDispositivo(error: unknown, accion: string) {
  const motivo = error instanceof Error && error.name === 'NotAllowedError'
    ? 'El navegador no dio permiso para ' + accion + '.'
    : 'No se pudo ' + accion + ' en este dispositivo.'
  return motivo + ' Selecciona el texto para copiarlo manualmente.'
}

export default function CompartirRuta({ texto }: Readonly<{ texto: string }>) {
  const [textoCopiado, setTextoCopiado] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const copiado = textoCopiado === texto

  async function copiar() {
    setOcupado(true)
    setError('')
    try {
      await navigator.clipboard.writeText(texto)
      setTextoCopiado(texto)
    } catch (e) {
      setTextoCopiado('')
      setError(avisoDelDispositivo(e, 'copiar la ruta'))
    } finally {
      setOcupado(false)
    }
  }

  async function compartir() {
    setOcupado(true)
    setError('')
    try {
      // El usuario elige el chat. No poner datos de cartera en el historial de URLs.
      await navigator.share({ text: texto })
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return
      setError(avisoDelDispositivo(e, 'compartir la ruta'))
    } finally {
      setOcupado(false)
    }
  }

  if (!texto) return null
  return (
    <div className="shrink-0 space-y-2 border-t border-slate-100 bg-white p-3 sm:p-5">
      {error && <>
        <p role="alert" className="text-sm text-rose-800">{error}</p>
        <textarea readOnly aria-label="Texto de la ruta" value={texto} onFocus={e => e.target.select()}
          className="h-20 w-full rounded-lg border border-slate-300 p-2 text-sm" />
      </>}
      <div className="flex gap-2">
        <button type="button" disabled={ocupado} onClick={copiar} aria-live="polite"
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-accion px-2 text-sm font-bold text-white hover:bg-accion-fuerte">
          {copiado ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          {copiado ? 'Copiada' : 'Copiar ruta'}
        </button>
        {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
          <button type="button" disabled={ocupado} onClick={compartir}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-sm font-bold text-emerald-900 hover:bg-emerald-100">
            <Share2 size={16} aria-hidden /> Compartir
          </button>
        )}
      </div>
    </div>
  )
}
