'use client'

import type { ReactNode } from 'react'

/**
 * Boton de pestana/accion de las vistas de ruta (Mi Ruta, Historial,
 * Mis clientes, Activar jornada, Crear cliente/credito).
 *
 * Antes cada vista (admin, cobrador, supervisor) copiaba el mismo bloque
 * con clases ligeramente distintas y el texto escondido en movil
 * (`hidden md:inline`): en el telefono quedaba un icono sin nombre.
 * Aqui la etiqueta SIEMPRE se ve y el estilo es uno solo.
 */
interface BotonVistaRutaProps {
  activo?: boolean
  onClick: () => void
  icono: ReactNode
  children: ReactNode
  disabled?: boolean
}

export default function BotonVistaRuta({
  activo = false,
  onClick,
  icono,
  children,
  disabled = false,
}: BotonVistaRutaProps) {
  const etiqueta = typeof children === 'string' ? children : undefined
  return (
    <button
      type="button"
      aria-label={etiqueta}
      onClick={onClick}
      disabled={disabled}
      className={`px-4 min-h-[44px] sm:min-h-0 sm:py-2 border rounded-xl flex items-center gap-2 font-medium shadow-sm transition-colors ${
        activo
          ? 'bg-primary text-white border-primary'
          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
    >
      {icono}
      <span>{children}</span>
    </button>
  )
}
