'use client'

import { useEffect } from 'react'
import { AlertCircle, RotateCcw } from 'lucide-react'
import { logger } from '@/lib/logger'

/**
 * Límite de error de segmento: si un componente revienta al renderizar,
 * el usuario ve una pantalla clara con opción de reintentar en vez de una
 * página en blanco. El detalle queda en el log, no en pantalla.
 */
export default function ErrorDePagina({
  error,
  reset,
}: Readonly<{
  error: Error & { digest?: string }
  reset: () => void
}>) {
  useEffect(() => {
    logger.error('Error de renderizado', { digest: error.digest })
  }, [error])

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-6">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50">
          <AlertCircle className="h-7 w-7 text-rose-500" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-semibold text-slate-800">
          No se pudo mostrar esta pantalla
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-500">
          Ocurrió un problema inesperado. Puede intentar cargarla de nuevo;
          si el problema persiste, comuníquese con el administrador.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-accion px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accion-fuerte"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Intentar de nuevo
        </button>
      </div>
    </div>
  )
}
