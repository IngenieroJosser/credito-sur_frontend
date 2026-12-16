'use client'

import { useEffect, useRef, useState } from 'react'
import { MoreVertical } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface AccionMenu {
  etiqueta: string
  icono?: React.ReactNode
  onClick: () => void
  peligrosa?: boolean
}

interface MenuAccionesProps {
  acciones: AccionMenu[]
  etiqueta?: string
  className?: string
}

/**
 * Menú de acciones de una fila/tarjeta: agrupa "ver detalles", "descargar",
 * "gestionar", etc. en un botón de tres puntos para no llenar la tarjeta de
 * botones sueltos. Se cierra con clic fuera, Escape o al elegir una acción.
 */
export default function MenuAcciones({ acciones, etiqueta = 'Acciones', className }: MenuAccionesProps) {
  const [abierto, setAbierto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!abierto) return
    const alHacerClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setAbierto(false)
    }
    const alTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAbierto(false)
    }
    document.addEventListener('mousedown', alHacerClick)
    document.addEventListener('keydown', alTeclar)
    return () => {
      document.removeEventListener('mousedown', alHacerClick)
      document.removeEventListener('keydown', alTeclar)
    }
  }, [abierto])

  if (acciones.length === 0) return null

  return (
    <div ref={ref} className={cn('relative shrink-0', className)}>
      <button
        type="button"
        aria-label={etiqueta}
        aria-haspopup="menu"
        aria-expanded={abierto}
        onClick={(e) => {
          // Dentro de una tarjeta que navega al pulsarla (listados), abrir
          // el menú no debe disparar esa navegación.
          e.stopPropagation()
          setAbierto((v) => !v)
        }}
        className="p-2.5 -m-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors min-w-[44px] min-h-[44px] inline-flex items-center justify-center"
      >
        <MoreVertical className="h-5 w-5" />
      </button>
      {abierto && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 w-52 bg-white rounded-xl border border-slate-200 shadow-lg py-1 z-30 animate-in fade-in zoom-in-95 duration-150"
        >
          {acciones.map((accion) => (
            <button
              key={accion.etiqueta}
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation()
                setAbierto(false)
                accion.onClick()
              }}
              className={cn(
                'w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-medium text-left transition-colors',
                accion.peligrosa
                  ? 'text-rose-600 hover:bg-rose-50'
                  : 'text-slate-700 hover:bg-slate-50',
              )}
            >
              {accion.icono && <span className="shrink-0 text-slate-400">{accion.icono}</span>}
              {accion.etiqueta}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
