'use client'

/**
 * Expediente de un crédito en mora para el coordinador. La vista real es
 * `DetallePrestamoModal` — la misma que abren los listados—, así que esta
 * ruta la monta directamente. Al cerrar se vuelve a cuentas en mora.
 */
import { use, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal'

export default function DetalleCuentaMoraCoordinadorPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const router = useRouter()
  const { id } = use(params)

  useEffect(() => {
    if (!id) router.replace('/coordinador/cuentas-mora')
  }, [id, router])

  if (!id) return null

  return (
    <DetallePrestamoModal
      id={id}
      onClose={() => router.push('/coordinador/cuentas-mora')}
    />
  )
}
