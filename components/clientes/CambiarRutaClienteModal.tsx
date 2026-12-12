'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Selector } from '@/components/ui/Selector'
import FieldLabel from '@/components/ui/FieldLabel'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { apiRequest } from '@/lib/api/api'
import { rutasService } from '@/services/rutas-service'
import type { Cliente } from '@/services/clientes-service'

type Opcion = { value: string; label: string }

export default function CambiarRutaClienteModal({ cliente, onClose, onSuccess }: Readonly<{
  cliente: Cliente; onClose: () => void; onSuccess: () => void
}>) {
  const id = useId()
  const rutasOrigen = (cliente.asignacionesRuta ?? []).flatMap(({ ruta }) =>
    ruta?.id ? [{ value: ruta.id, label: [ruta.codigo, ruta.nombre].filter(Boolean).join(' · ') }] : [])
  const [origen, setOrigen] = useState(rutasOrigen.length === 1 ? rutasOrigen[0].value : '')
  const [destino, setDestino] = useState('')
  const [buscar, setBuscar] = useState('')
  const [opciones, setOpciones] = useState<Opcion[]>([])
  const [cargando, setCargando] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [errorCarga, setErrorCarga] = useState('')
  const [error, setError] = useState('')
  const ocupa = useRef(false)

  useEffect(() => {
    let activo = true
    const proceso = setTimeout(async () => {
      try {
        const rutas = await rutasService.obtenerRutas({ activa: true, limit: 50, search: buscar.trim() })
        if (activo) {
          setOpciones(rutas.filter(r => r.activa && !r.eliminadoEn).map(r => ({ value: r.id, label: `${r.codigo} · ${r.nombre}` })))
          setErrorCarga('')
        }
      } catch (err) {
        if (activo) setErrorCarga(mensajeDeError(err, 'No se pudieron cargar las rutas.'))
      } finally {
        if (activo) setCargando(false)
      }
    }, 250)
    return () => { activo = false; clearTimeout(proceso) }
  }, [buscar])

  const cerrar = () => { if (!ocupa.current) onClose() }
  const confirmar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!origen || !destino || origen === destino || ocupa.current || cargando) return
    ocupa.current = true
    setGuardando(true)
    setError('')
    try {
      await apiRequest('POST', '/routes/move-client', { clienteId: cliente.id, fromRutaId: origen, toRutaId: destino })
      onSuccess()
    } catch (err) {
      setError(mensajeDeError(err, 'No se pudo trasladar al cliente.'))
    } finally {
      ocupa.current = false
      setGuardando(false)
    }
  }

  return (
    <Modal isOpen onClose={cerrar} title="Cambiar ruta" footer={
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={cerrar} disabled={guardando} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold">Cancelar</button>
        <button form={id} type="submit" disabled={!origen || !destino || cargando || guardando}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
          <ArrowRightLeft size={16} aria-hidden="true" /> {guardando ? 'Trasladando…' : 'Trasladar créditos de la ruta'}
        </button>
      </div>
    }>
      <form id={id} aria-label="Traslado de créditos entre rutas" onSubmit={confirmar} className="space-y-4">
        <p className="text-sm font-semibold text-slate-800">{cliente.nombres} {cliente.apellidos}</p>
        <Selector etiqueta="Ruta de origen" opciones={rutasOrigen} value={origen} disabled={guardando}
          onChange={value => { setOrigen(value); setDestino('') }} />
        <div>
          <FieldLabel htmlFor={`${id}-buscar`}>Buscar ruta de destino</FieldLabel>
          <input id={`${id}-buscar`} type="search" value={buscar} disabled={guardando}
            className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base"
            onChange={e => { setCargando(true); setBuscar(e.target.value); setDestino('') }} />
        </div>
        <Selector etiqueta="Ruta de destino" opciones={opciones.filter(o => o.value !== origen)} value={destino}
          onChange={setDestino} disabled={!origen || guardando || cargando || Boolean(errorCarga)} />
        {cargando && <output className="block text-sm text-slate-600">Buscando rutas…</output>}
        {(error || errorCarga) && <p role="alert" className="text-sm text-rose-700">{error || errorCarga}</p>}
      </form>
    </Modal>
  )
}
