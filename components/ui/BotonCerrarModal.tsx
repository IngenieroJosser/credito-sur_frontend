'use client'

import { X } from 'lucide-react'
import type { MouseEventHandler } from 'react'
import Tooltip from '@/components/ui/Tooltip'
import { cn } from '@/lib/utils'

/**
 * La X que cierra un modal: una sola forma en todo el sistema.
 *
 * Antes cada modal escribía la suya a mano y salían cuatro estilos
 * distintos —`p-2 rounded-full bg-slate-100`, `size-11 rounded-lg`,
 * `p-2 hover:bg-slate-100` sin fondo—. En el teléfono eso se nota: el
 * blanco que hay que acertar medía 32 px en unos y 44 en otros.
 *
 * Reglas que ya trae puestas:
 *
 *  - **44 px de blanco táctil** (`h-11 w-11`), el mínimo del pulgar.
 *  - **`aria-label="Cerrar"`** y `type="button"`, para teclado y lectores.
 *  - **Tooltip «Cerrar»** para escritorio y teclado; en táctil nunca se
 *    abre — la regla vive en `Tooltip`, no aquí.
 *  - `shrink-0`: en una cabecera con título largo no se encoge.
 *
 * `className` es para POSICIÓN (`absolute top-4 right-4`, `-mr-2`), no
 * para volver a inventar el estilo: si hace falta otra variante, se
 * discute aquí y no en cada modal.
 */
export default function BotonCerrarModal({
  onClose,
  className,
  disabled,
}: Readonly<{
  /** Recibe el click: hay llamadores que leen el evento (ej. stopPropagation). */
  onClose?: MouseEventHandler<HTMLButtonElement>
  className?: string
  /** Para modales que bloquean el cierre mientras procesan (ej. importación). */
  disabled?: boolean
}>) {
  return (
    <Tooltip texto="Cerrar">
      <button
        type="button"
        onClick={onClose}
        disabled={disabled}
        aria-label="Cerrar"
        className={cn(
          'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition-colors',
          'hover:bg-slate-200 hover:text-slate-700',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300',
          'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-slate-100 disabled:hover:text-slate-500',
          'motion-reduce:transition-none',
          className,
        )}
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </Tooltip>
  )
}
