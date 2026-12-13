'use client'
import AyudaContextual from '@/components/ui/AyudaContextual'
import CompartirRuta from './CompartirRuta'

import React, { useState } from 'react'
import { Portal } from '@/components/dashboards/shared/CobradorElements'
import { X, GripVertical, ArrowUp, ArrowDown } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { OPCIONES_DE_PERIODO } from '@/lib/filtros/periodo-de-ruta'
import { isVisitaExigibleHoy } from '@/lib/rutas-core'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragStartEvent,
  DragOverlay,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import type { VisitaRuta } from '@/lib/types/cobranza'
import { formatCurrency } from '@/lib/utils'
import Tooltip from '@/components/ui/Tooltip'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { BARRA_DE_ARRASTRE } from '@/lib/ui/hoja-modal'

function detalleCredito(v: VisitaRuta) {
  const tipo = v.tipoPrestamo === 'ARTICULO' ? v.articuloNombre || 'Artículo'
    : v.tipoPrestamo === 'EFECTIVO' ? 'Efectivo' : 'Crédito'
  const frecuencia = OPCIONES_DE_PERIODO.find(o => o.id === v.periodoRuta)?.label
  return [tipo, frecuencia, v.cuotaActual && 'Cuota ' + v.cuotaActual].filter(Boolean).join(' · ')
}

function Parada({ visita, indice, total, mover }: Readonly<{
  visita: VisitaRuta; indice: number; total: number; mover: (desde: number, hasta: number) => void
}>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: visita.id })
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2 ${isDragging ? 'opacity-40' : ''}`}>
      <button type="button" {...attributes} {...listeners} aria-label={'Mover a ' + visita.cliente}
        className="flex min-h-12 w-9 shrink-0 cursor-grab touch-none flex-col items-center justify-center rounded-md bg-blue-50 text-sm font-bold text-blue-800 active:cursor-grabbing">
        {indice + 1}<GripVertical size={17} />
      </button>
      <div className="min-w-0 flex-1 break-words">
        <p className="text-sm font-bold text-slate-900">{visita.cliente}</p>
        <p className="text-xs text-slate-600">{visita.direccion}</p>
        <p className="mt-1 text-xs text-slate-600">{detalleCredito(visita)} · <strong>{formatCurrency(visita.montoCuota)}</strong></p>
      </div>
      <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
        {[-1, 1].map(paso => (
          <button key={paso} type="button" aria-label={(paso < 0 ? 'Subir a ' : 'Bajar a ') + visita.cliente}
            className="grid size-9 place-items-center rounded-md bg-slate-100 text-slate-700 hover:bg-blue-50 disabled:opacity-30"
            disabled={indice + paso < 0 || indice + paso >= total} onClick={() => mover(indice, indice + paso)}>
            {paso < 0 ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
          </button>
        ))}
      </div>
    </li>
  )
}

interface RutaProvisionalModalProps {
  visitas: VisitaRuta[]
  initialOrder: string[]
  onClose: () => void
  hoy: string
}

export default function RutaProvisionalModal({
  visitas,
  initialOrder,
  onClose,
  hoy,
}: RutaProvisionalModalProps) {
  const [preferencia, setOrden] = useState<string[] | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  useModalDialog({
    onClose: onClose,
  })

  // Las actualizaciones de cartera no deben deshacer el orden manual ni dejar cobros ya resueltos.
  const pendientes = visitas.filter(v => ['pendiente', 'en_mora'].includes(v.estado.toLowerCase())
    && isVisitaExigibleHoy(v, hoy))
  const porId = new Map(pendientes.map(v => [v.id, v]))
  const orden = Array.from(new Set([...(preferencia ?? initialOrder), ...porId.keys()])).filter(id => porId.has(id))
  const cantidadClientes = new Set(pendientes.map(v => v.clienteId || v.id)).size
  const mover = (desde: number, hasta: number) => {
    if (desde >= 0 && hasta >= 0 && desde < orden.length && hasta < orden.length) {
      setOrden(arrayMove(orden, desde, hasta))
    }
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as string)
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    setActiveId(null)
    if (!over || active.id === over.id) return
    const oldIndex = orden.indexOf(active.id as string)
    const newIndex = orden.indexOf(over.id as string)
    mover(oldIndex, newIndex)
  }

  const activeVisita = activeId ? porId.get(activeId) : null

  const resumen = `${cantidadClientes} ${cantidadClientes === 1 ? 'cliente' : 'clientes'} · ${orden.length} ${orden.length === 1 ? 'crédito' : 'créditos'}`
  const textoRuta = () => [
    '*Ruta provisional · ' + hoy.split('-').reverse().join('/') + '*',
    resumen,
    ...orden.map((id, i) => {
      const visita = porId.get(id)!
      return [
        '',
        `${i + 1}. *${visita.cliente}*`,
        detalleCredito(visita),
        visita.direccion || 'Sin dirección',
        visita.telefono && 'Tel. ' + visita.telefono,
        'Cuota: ' + (Number.isFinite(visita.montoCuota) ? formatCurrency(visita.montoCuota) : 'Sin informar'),
      ].filter(Boolean).join('\n')
    }),
  ].join('\n')

  return (
    <Portal>
      {/* Las mismas clases que `FONDO_HOJA_MODAL` pero escritas aquí, porque
          este diálogo lleva un z-index propio altísimo para quedar encima de
          otro modal, y poner dos clases `z-*` no es fiable: Tailwind resuelve
          el conflicto por el orden del CSS generado, no por el orden en que se
          escriben. Si se cambia la hoja en `lib/ui/hoja-modal`, hay que
          cambiar también esta línea. */}
      <div className="fixed inset-0 capa-modal flex items-end justify-center p-0 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none sm:items-center sm:p-4">
        <div className="bg-white rounded-t-2xl max-h-[100dvh] pb-[env(safe-area-inset-bottom)] sm:rounded-[2rem] sm:max-h-[90dvh] sm:pb-0 w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh] overflow-hidden">
          {/* La barra que indica «esto se cierra hacia abajo». Solo en móvil. */}
          <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
          {/* Header */}
          <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50 shrink-0">
            <div className="min-w-0">
              <h3 className="flex items-center gap-2 font-bold text-lg text-slate-900">Ruta Provisional
                <AyudaContextual ayuda="rutaProvisional" de="la ruta provisional" />
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {resumen} · Pendientes de hoy
              </p>
            </div>
            <Tooltip texto="Cerrar">
              <button
                onClick={onClose}
                className="shrink-0 p-2 bg-slate-100 rounded-full text-slate-500 hover:bg-slate-200 transition-colors shrink-0"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </Tooltip>
          </div>

          {/* List */}
          <div className="p-3 sm:p-5 overflow-y-auto flex-1 bg-slate-50/30">
            {orden.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <p className="font-medium">No hay clientes programados para hoy</p>
              </div>
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onDragCancel={() => setActiveId(null)}
              >
                <SortableContext items={orden} strategy={verticalListSortingStrategy}>
                  <ol className="space-y-2">
                    {orden.map((id, indice) => (
                      <Parada key={id} visita={porId.get(id)!} indice={indice} total={orden.length} mover={mover} />
                    ))}
                  </ol>
                </SortableContext>

                <DragOverlay>
                  {activeVisita ? (
                    <div className="w-full rounded-2xl border border-slate-900 bg-white shadow-xl px-4 py-3 opacity-90 rotate-2 cursor-grabbing pointer-events-none">
                      <div className="flex items-start gap-3">
                        <div className="mt-1 flex items-center">
                          <GripVertical className="h-5 w-5 text-slate-400" />
                        </div>
                        <div className="flex-1 space-y-2">
                          <div className="text-sm font-bold text-slate-900">
                            {activeVisita.cliente}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </DragOverlay>
              </DndContext>
            )}
          </div>

          <CompartirRuta texto={orden.length ? textoRuta() : ''} />
        </div>
      </div>
    </Portal>
  )
}
