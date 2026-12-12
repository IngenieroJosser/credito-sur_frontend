'use client'

import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import BotonAccion from '@/components/ui/BotonAccion'
import EditarPrestamoModal from './EditarPrestamoModal'

export default function BotonEditarDesdeExpediente({ id, texto, alGuardar }: Readonly<{
  id: string
  texto: string
  alGuardar: () => void
}>) {
  const { user } = useAuth()
  const [editar, setEditar] = useState(false)
  if (user?.rol !== 'ADMIN' && user?.rol !== 'SUPER_ADMINISTRADOR') return null

  return (
    <>
      <BotonAccion onClick={() => setEditar(true)}
        className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">
        <Pencil size={16} aria-hidden="true" /> {texto}
      </BotonAccion>
      {editar && (
        <EditarPrestamoModal id={id} onClose={() => setEditar(false)}
          onSuccess={() => {
            setEditar(false)
            alGuardar()
          }} />
      )}
    </>
  )
}
