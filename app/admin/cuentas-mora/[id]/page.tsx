'use client'

/**
 * Expediente de un crédito en mora. La vista real es `DetallePrestamoModal` —
 * la misma que abren el listado de créditos, cuentas por vencer y archivados—,
 * así que esta ruta la monta directamente en vez de mantener una copia de la
 * vista que se desincronizaba. Al cerrar se vuelve a cuentas en mora.
 */
import { useParams, useRouter } from 'next/navigation'
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal'

export default function DetalleCuentaMoraPage() {
  const params = useParams()
  const router = useRouter()
  const id = params?.id as string | undefined

  if (!id) return null

  return (
    <DetallePrestamoModal
      id={id}
      onClose={() => router.push('/cuentas-mora')}
    />
  )
}
