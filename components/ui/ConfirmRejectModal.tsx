'use client'

import { useState, useRef } from 'react'
import { X, AlertTriangle } from 'lucide-react'
import { Portal, MODAL_Z_INDEX } from '@/components/dashboards/shared/CobradorElements'
import Tooltip from '@/components/ui/Tooltip'
import AyudaContextual from '@/components/ui/AyudaContextual'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { BARRA_DE_ARRASTRE, FONDO_HOJA_MODAL } from '@/lib/ui/hoja-modal'

interface ConfirmRejectModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (reason: string) => void | Promise<void>
  title?: string
  placeholder?: string
}

export default function ConfirmRejectModal({
  isOpen,
  onClose,
  onConfirm,
  title = 'Confirmar Rechazo',
  placeholder = 'Escriba el motivo (ej: este gasto no es de la empresa)...'
}: ConfirmRejectModalProps) {
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const [loading, setLoading] = useState(false)
  const mouseDownTargetRef = useRef<EventTarget | null>(null)
  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  useModalDialog({
    abierto: isOpen,
    onClose: () => handleClose(),
  })

  if (!isOpen) return null

  const canReject = reason.trim().length > 0 && checked && !loading

  const handleClose = () => {
    if (loading) return
    setReason('')
    setChecked(false)
    onClose()
  }

  const handleConfirm = async () => {
    if (!canReject) return
    setLoading(true)
    try {
      await onConfirm(reason.trim())
      handleClose()
    } finally {
      setLoading(false)
    }
  }

  return (
    <Portal>
      <div
        className={`${FONDO_HOJA_MODAL} bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none`}
        style={{ zIndex: MODAL_Z_INDEX }}
        onMouseDown={(e) => { mouseDownTargetRef.current = e.target }}
        onMouseUp={(e) => {
          if (e.target === e.currentTarget && mouseDownTargetRef.current === e.currentTarget) {
            handleClose()
          }
          mouseDownTargetRef.current = null
        }}
      >
        <div
          className="bg-white rounded-t-2xl max-h-[100dvh] pb-[env(safe-area-inset-bottom)] sm:rounded-[2rem] sm:max-h-[90dvh] sm:pb-0 shadow-2xl w-full max-w-md overflow-hidden border border-rose-100"
          onClick={(e) => e.stopPropagation()}
        >
          {/* La barra que indica «esto se cierra hacia abajo». Solo en móvil. */}
          <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
          <div className="p-6 border-b border-rose-100 flex justify-between items-center bg-rose-50/50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-lg flex items-center gap-1">
                  {title}
                  {/* Rechazar no es marcar: deshace lo que la solicitud ya
                      movió, y eso no se ve por ningún lado. */}
                  <AyudaContextual
                    ayuda="rechazarSolicitud"
                    de="rechazar una solicitud"
                    tamano="pequeno"
                  />
                </h3>
                <p className="text-xs text-slate-600">Esta acción detendrá el proceso y se notificará al solicitante.</p>
              </div>
            </div>
            <Tooltip texto="Cerrar">
              <button onClick={handleClose} className="shrink-0 p-2 hover:bg-slate-100 rounded-full"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </Tooltip>
          </div>

          <div className="p-6 space-y-4">
            <label className="flex items-center gap-1 text-xs font-bold text-rose-700">
              Razón del rechazo
              <AyudaContextual
                ayuda="motivoDelRechazo"
                de="el motivo del rechazo"
                tamano="pequeno"
              />
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={placeholder}
              rows={3}
              className="w-full p-3 rounded-xl border border-rose-200 bg-white text-sm font-medium focus:ring-2 focus:ring-rose-500/20 outline-none text-slate-900 placeholder:text-slate-400"
            />
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
                className="rounded border-slate-300"
              />
              Confirmo que deseo rechazar esta solicitud
            </label>
          </div>

          <div className="p-6 bg-rose-50/40 border-t border-rose-100 flex justify-end gap-3">
            <button
              onClick={handleClose}
              className="px-5 py-2.5 bg-white border border-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-50 text-sm"
            >
              Cancelar
            </button>
            <button
              onClick={handleConfirm}
              disabled={!canReject}
              className="px-5 py-2.5 bg-critica text-white font-bold rounded-xl hover:bg-critica-fuerte text-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-critica shadow-lg shadow-critica/20"
            >
              {loading ? 'Procesando...' : 'Rechazar solicitud'}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  )
}
