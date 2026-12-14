'use client'

/**
 * Detalle de un reporte operativo del coordinador. La vista real es
 * `DetalleReporteOperativoModal` — la misma que abre el listado—, así que
 * esta ruta la monta directamente. Al cerrar se vuelve a reportes.
 */
import { use, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import DetalleReporteOperativoModal from '@/components/reportes/DetalleReporteOperativoModal'

export default function DetalleReporteOperativoPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const router = useRouter()
  const { id } = use(params)

  useEffect(() => {
    if (!id) router.replace('/coordinador/reportes')
  }, [id, router])

  if (!id) return null

  return (
    <DetalleReporteOperativoModal
      id={id}
      onClose={() => router.push('/coordinador/reportes')}
    />
  )
}
