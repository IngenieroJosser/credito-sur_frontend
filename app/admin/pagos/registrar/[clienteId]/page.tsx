'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { PagoOficinaModal } from '@/components/cobranza/PagoOficina'
import { usePermission } from '@/hooks/usePermission'
import { puedeCobrarEnOficina } from '@/lib/pagos/cobro-en-oficina'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { clientesService } from '@/services/clientes-service'

/**
 * Registro de pago por URL directa.
 *
 * Antes era una página propia con el formulario en línea; ahora muestra el
 * mismo modal que abren «Registrar pago» desde el detalle del crédito y desde
 * la cuenta en mora, para que no queden dos caras del mismo registro. La URL
 * se conserva porque hay enlaces guardados y pruebas que entran por ella.
 */
export default function RegistrarPagoClientePage() {
  const { clienteId } = useParams<{ clienteId: string }>()
  const router = useRouter()
  const { rol } = usePermission()
  const autorizado = puedeCobrarEnOficina(rol)
  const [estado, setEstado] = useState<
    { id: string; cliente: Awaited<ReturnType<typeof clientesService.obtenerPorId>> } |
    { id: string; error: string } | null
  >(null)

  useEffect(() => {
    if (!autorizado || !clienteId) return
    let vigente = true
    clientesService.obtenerPorId(clienteId).then((cliente) => {
      if (vigente) setEstado({ id: clienteId, cliente })
    }).catch((error) => {
      if (vigente) setEstado({ id: clienteId, error: mensajeDeError(error, 'No se pudo consultar el cliente.') })
    })
    return () => { vigente = false }
  }, [autorizado, clienteId])

  return (
    <section className="px-4 py-6">
      <h1 className="sr-only">Registrar pago en oficina</h1>
      {!rol ? <p role="status" className="text-sm text-slate-600">Cargando sesión…</p>
        : !autorizado ? <p className="text-sm text-slate-600">No tienes permiso para registrar pagos en oficina.</p>
          : estado?.id !== clienteId ? <p role="status" className="text-sm text-slate-600">Consultando cliente…</p>
            : 'error' in estado ? <p role="alert" className="text-sm text-red-700">{estado.error}</p>
              : <PagoOficinaModal
                  key={clienteId}
                  cliente={estado.cliente}
                  onClose={() => router.back()}
                />}
    </section>
  )
}
