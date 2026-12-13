'use client'

import React, { useState } from 'react'
import { X, Archive, AlertTriangle, FileText, CheckCircle, Calculator } from 'lucide-react'
import { cn } from '@/lib/utils'
import { toBogotaDateTimeOffsetIso } from '@/lib/rutas-core'
import { createPortal } from 'react-dom'
import Tooltip from '@/components/ui/Tooltip'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'

interface CastigoData {
  cuentaId: string
  motivo: string
  tipoCastigo: string
  fecha: string
}

interface ProcesarCastigoModalProps {
  cuenta: {
    id: string
    numeroPrestamo: string
    cliente: {
      nombre: string
      documento: string
    }
    saldoPendiente: number
    diasVencidos: number
  }
  onClose: () => void
  onConfirm: (data: CastigoData) => void
}


function Portal({ children }: { children: React.ReactNode }) {
  if (typeof document === 'undefined') return null
  return createPortal(children, document.body)
}

export default function ProcesarCastigoModal({ cuenta, onClose, onConfirm }: ProcesarCastigoModalProps) {
  const [motivo, setMotivo] = useState('')
  const [tipoCastigo, setTipoCastigo] = useState('TOTAL')
  // Escape para salir y foco al abrir. El hook lleva una pila, asi que con
  // modales anidados Escape cierra solo el de encima.
  const { capa } = useModalDialog({
    onClose: onClose,
  })


  const handleConfirm = () => {
    onConfirm({
      cuentaId: cuenta.id,
      motivo,
      tipoCastigo,
      fecha: toBogotaDateTimeOffsetIso(new Date())
    })
    onClose()
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 capa-modal flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200"
        style={{ zIndex: capa }}
        onClick={onClose}
      >
        <div
          className="flex w-full flex-col overflow-hidden bg-white shadow-2xl animate-in zoom-in-95 duration-200 h-[100dvh] sm:h-auto sm:max-h-[90vh] rounded-none sm:rounded-3xl sm:max-w-lg"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="shrink-0 p-6 border-b border-slate-100 flex items-start justify-between bg-slate-50/50">
            <div className="flex items-center gap-3">
              <div className="shrink-0 p-2 bg-slate-900 rounded-xl">
                <Archive className="w-6 h-6 text-white" />
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-900">Procesar Castigo<AyudaContextual ayuda="castigoDeCartera" de="castigar la cartera" /></h3>
                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Contabilidad de Cartera</p>
              </div>
            </div>
            <Tooltip texto="Cerrar">
              <button 
                onClick={onClose}
                className="p-2 bg-white border border-slate-200 rounded-full text-slate-400 hover:text-slate-700 transition-all active:scale-95 shadow-sm"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </Tooltip>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-6 space-y-6">
            {/* Resumen de la cuenta */}
            <div className="p-5 bg-rose-50 rounded-2xl border border-rose-100">
               <div className="flex justify-between items-start mb-4">
                  <div className="min-w-0">
                    <div className="text-[10px] font-black text-rose-600 uppercase tracking-widest mb-1">Saldo a Castigar<AyudaContextual ayuda="castigoDeCartera" de="el saldo a castigar" tamano="pequeno" /></div>
                    <Cifra
                      valor={cuenta.saldoPendiente}
                      tamano="enorme"
                      className="font-black text-rose-700 break-words tabular-nums"
                    />
                  </div>
                  <AlertTriangle className="w-8 h-8 text-rose-400 opacity-50" />
               </div>
               <div className="grid grid-cols-2 gap-4 pt-4 border-t border-rose-200/50">
                  <div>
                     <p className="text-[10px] font-bold text-rose-500 uppercase">Préstamo</p>
                     <p className="font-bold text-rose-900">{cuenta.numeroPrestamo}</p>
                  </div>
                  <div>
                     <p className="text-[10px] font-bold text-rose-500 uppercase">Días Vencidos<AyudaContextual ayuda="diasEnMora" de="los días vencidos" tamano="pequeno" /></p>
                     <p className="font-bold text-rose-900">{cuenta.diasVencidos} días</p>
                  </div>
               </div>
            </div>

            {/* Opciones de Castigo */}
            <div className="space-y-4">
               <div>
                  <label className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3 block">Tipo de Castigo<AyudaContextual ayuda="castigoDeCartera" de="el tipo de castigo" tamano="pequeno" /></label>
                  <div className="grid grid-cols-2 gap-3">
                     <button 
                        onClick={() => setTipoCastigo('TOTAL')}
                        className={cn(
                           "p-4 rounded-2xl border-2 transition-all text-left group",
                           tipoCastigo === 'TOTAL' 
                           ? "border-blue-600 bg-blue-50/50" 
                           : "border-slate-100 hover:border-slate-200"
                        )}
                     >
                        <div className={cn("p-2 rounded-lg mb-3 inline-block", tipoCastigo === 'TOTAL' ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-400")}>
                           <CheckCircle className="w-4 h-4" />
                        </div>
                        <p className={cn("font-bold text-sm", tipoCastigo === 'TOTAL' ? "text-blue-900" : "text-slate-600")}>Castigo Total</p>
                        <p className="text-[10px] text-slate-400 mt-1">100% de la deuda</p>
                     </button>
                     <button 
                        onClick={() => setTipoCastigo('PARCIAL')}
                        className={cn(
                           "p-4 rounded-2xl border-2 transition-all text-left group",
                           tipoCastigo === 'PARCIAL' 
                           ? "border-blue-600 bg-blue-50/50" 
                           : "border-slate-100 hover:border-slate-200"
                        )}
                     >
                        <div className={cn("p-2 rounded-lg mb-3 inline-block", tipoCastigo === 'PARCIAL' ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-400")}>
                           <Calculator className="w-4 h-4" />
                        </div>
                        <p className={cn("font-bold text-sm", tipoCastigo === 'PARCIAL' ? "text-blue-900" : "text-slate-600")}>Castigo Parcial<AyudaContextual ayuda="castigoParcial" de="un castigo parcial" tamano="pequeno" /></p>
                        <p className="text-[10px] text-slate-400 mt-1">Ajuste manual</p>
                     </button>
                  </div>
               </div>

               <div>
                 <label className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2 block">Motivo del Castigo<AyudaContextual ayuda="castigoDeCartera" de="el motivo del castigo" tamano="pequeno" /></label>
                 <textarea 
                    className="w-full h-24 p-4 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-blue-500/10 outline-none text-sm text-slate-900 resize-none font-medium"
                    placeholder="Justificación contable..."
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                 />
               </div>
            </div>

            {/* Footer de Acciones */}
          </div>

          {/* Botones fuera del cuerpo: en un movil quedaban por debajo del pliegue. */}
          <div className="shrink-0 flex gap-3 border-t border-slate-100 p-6">
                <button 
                  onClick={onClose}
                  className="flex-1 px-6 py-4 bg-white border border-slate-200 text-slate-600 font-bold rounded-2xl hover:bg-slate-50 transition-all text-xs uppercase tracking-widest"
                >
                    Cancelar
                </button>
                <button 
                  onClick={handleConfirm}
                  disabled={!motivo}
                  className="flex-2 px-8 py-4 bg-critica text-white font-bold rounded-2xl hover:bg-critica-fuerte shadow-xl shadow-critica transition-all text-xs uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    <FileText className="w-4 h-4" />
                    Confirmar Castigo
                </button>
          </div>
        </div>
      </div>
    </Portal>
  )
}
