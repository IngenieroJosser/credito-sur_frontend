import { redirect } from 'next/navigation'

export default async function DetalleCreditoArticuloRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/creditos-articulos?credito=${encodeURIComponent(id)}`)
}
