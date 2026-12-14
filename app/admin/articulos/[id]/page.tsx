'use client'

/**
 * Detalle de un artículo. La vista real es `DetalleProductoModal` — la misma
 * que abre el listado y archivados—, así que esta ruta la monta directamente:
 * las URLs directas y marcadores siguen funcionando, pero se ve como modal.
 * Al cerrar se vuelve al catálogo.
 */
import { use, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import DetalleProductoModal from '@/components/articulos/DetalleProductoModal'

export default function DetalleArticuloPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const { id } = use(params)

  // `use(params)` en páginas dinámicas de Next 16 puede resolver después del
  // primer render: si el id llega vacío, se espera en vez de pedir "undefined".
  useEffect(() => {
    if (!id) router.replace('/articulos')
  }, [id, router])

  if (!id) return null

  return <DetalleProductoModal id={id} onClose={() => router.push('/articulos')} />
}
