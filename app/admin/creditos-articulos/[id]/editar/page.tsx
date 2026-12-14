import { redirect } from 'next/navigation'

/**
 * @deprecated Ya no hay página de edición: la edición se hace desde el
 * expediente del crédito (`DetallePrestamoModal` → `EditarPrestamoModal`).
 * Esta ruta redirige al listado con el expediente abierto en modo edición.
 */
export default async function EditarCreditoArticuloRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/admin/creditos-articulos?credito=${encodeURIComponent(id)}&editar=1`)
}
