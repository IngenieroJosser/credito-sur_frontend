'use client'

/**
 * Expediente de un crédito del coordinador. La vista real es
 * `DetallePrestamoModal` — la misma que usan admin, el listado y el
 * expediente del cliente—; la pagina legada montaba `DetallePrestamo` con su
 * propia copia del modal de edicion y se desincronizaba del resto.
 * `?editar=1` abre la edicion directo (rutas `…/editar` legacy).
 */
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal'

export default function PrestamoDetallePage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const id = params?.id as string | undefined

  if (!id) return null

  return (
    <DetallePrestamoModal
      id={id}
      abrirEdicion={searchParams.get('editar') === '1'}
      onClose={() => router.push('/coordinador/creditos')}
    />
  )
}
