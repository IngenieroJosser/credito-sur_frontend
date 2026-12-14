'use client'

/**
 * Detalle de un cliente para el coordinador. La vista real es
 * `ClientePortalModal` — el mismo modal que abren los listados de clientes—,
 * así que esta ruta lo monta directamente. Al cerrar se vuelve al listado.
 */
import { use, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import ClientePortalModal from '@/components/cliente/ClientePortalModal'

export default function DetalleClienteCoordinadorPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const router = useRouter()
  const { id } = use(params)

  useEffect(() => {
    if (!id) router.replace('/coordinador/clientes')
  }, [id, router])

  if (!id) return null

  return (
    <ClientePortalModal
      clientId={id}
      rolUsuario="coordinador"
      onClose={() => router.push('/coordinador/clientes')}
    />
  )
}
