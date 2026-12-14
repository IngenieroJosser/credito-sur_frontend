'use client'

/**
 * @deprecated Ya no hay página de edición: la edición se hace desde el
 * expediente, que abre `EditarPrestamoModal`. Esta ruta solo redirige al
 * detalle con `?editar=1` para que el modal de edición abra directo.
 */
import { use, useEffect } from 'react'
import { useRouter } from 'next/navigation'

export default function EditarRedirect({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const router = useRouter()
  const { id } = use(params)
  useEffect(() => {
    router.replace(`/coordinador/creditos/${id}?editar=1`)
  }, [router, id])
  return null
}
