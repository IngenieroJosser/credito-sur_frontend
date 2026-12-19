'use client'

import { useState } from 'react'
import { Clock, AlertTriangle, CheckCircle2, Calendar, Loader2 } from 'lucide-react'
import { VisitaRuta, type PeriodoRuta } from '@/lib/types/cobranza'
import Portal, { MODAL_Z_INDEX } from '@/components/ui/Portal'
import FieldLabel from '@/components/ui/FieldLabel'
import { getBogotaDateKey,
  hoyEnBogota,
} from '@/lib/rutas-core'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { CampoFecha } from '@/components/ui/CampoFecha'
import AyudaContextual from '@/components/ui/AyudaContextual'
import BotonCerrarModal from '@/components/ui/BotonCerrarModal';

/**
 * Contexto de oficina: el mismo diálogo abierto desde el expediente del
 * crédito, sin visita de ruta. La cuota va explícita porque en oficina no
 * hay "la cuota del día" que la visita ya traía resuelta.
 */
export interface ContextoReprogramacionOficina {
  cliente: string
  periodo: PeriodoRuta
  cuotaId?: string
}

interface ReprogramarModalProps {
  visita?: VisitaRuta
  oficina?: ContextoReprogramacionOficina
  onClose: () => void
  /** Al confirmar se pasa la fecha, motivo e ID de la cuota seleccionada */
  onConfirm: (fecha: string, motivo: string, cuotaId?: string) => void | Promise<void>
}

// Límites de días según frecuencia
const LIMITES_DIAS: Record<string, number> = {
  DIA: 8,
  SEMANA: 6,
  QUINCENA: 14,
  MES: 30,
}


export default function ReprogramarModal({ visita, oficina, onClose, onConfirm }: ReprogramarModalProps) {
  const periodo = oficina?.periodo ?? visita?.periodoRuta ?? 'SEMANA'
  const nombreCliente = oficina?.cliente ?? visita?.cliente ?? ''
  // Validación de límite de días
  const limite = LIMITES_DIAS[periodo] ?? 30
  // `hoyEnBogota()` y no `new Date()` con `setHours(0,0,0,0)`: de aqui salen
  // la fecha minima y la maxima a las que se puede reprogramar un cobro, y con
  // el huso del telefono mal puesto se podia elegir una fecha que el backend
  // rechaza, o quedaba prohibida una valida.
  const hoy = hoyEnBogota()
  const maxFecha = new Date(hoy)
  maxFecha.setDate(maxFecha.getDate() + limite)
  const maxFechaStr = getBogotaDateKey(maxFecha)
  const minFechaStr = getBogotaDateKey(hoy)

  const manana = new Date(hoy)
  manana.setDate(manana.getDate() + 1)
  // Si el crédito es DIARIO, saltar domingos en la fecha por defecto
  const esDiario = periodo === 'DIA'
  if (esDiario) {
    while (manana.getDay() === 0) {
      manana.setDate(manana.getDate() + 1)
    }
  }
  const mananaStr = getBogotaDateKey(manana)

  const [reprogramFecha, setReprogramFecha] = useState(mananaStr)
  const [reprogramMotivo, setReprogramMotivo] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  const { alTocarElFondo } = useModalDialog({
    onClose: onClose,
  })

  // Un toque fuera borraba la fecha elegida y el motivo escrito. Mismo helper
  // que `PagoModal`: el fondo solo cierra si no hay nada que perder.
  const hayDatosSinGuardar =
    (reprogramFecha || '').trim() !== '' || reprogramMotivo.trim() !== ''

  // Validar si la fecha seleccionada supera el límite
  const diasSeleccionados = reprogramFecha
    ? Math.round((new Date(reprogramFecha + 'T00:00:00').getTime() - hoy.getTime()) / 86_400_000)
    : 0
  const excedeLimite = reprogramFecha ? diasSeleccionados > limite : false
  const fechaAnteriorHoy = reprogramFecha ? diasSeleccionados < 0 : false

  const esDomingo = reprogramFecha
    ? new Date(reprogramFecha + 'T12:00:00-05:00').getDay() === 0
    : false

  const canSubmit = reprogramFecha && !excedeLimite && !fechaAnteriorHoy && !isSubmitting && !(esDiario && esDomingo)

  const handleGuardar = async () => {
    if (!canSubmit) return
    const cuotaId =
      oficina?.cuotaId ||
      (visita)?.cuotaId ||
      (visita)?.cuotaObjetivoId ||
      (visita)?.cuotaObjetivoPrestamoId ||
      (visita)?.proximaCuota?.id
    setIsSubmitting(true)
    try {
      await onConfirm(
        reprogramFecha,
        reprogramMotivo.trim() || 'Reprogramación solicitada',
        cuotaId ? String(cuotaId) : undefined,
      )
    } catch (error) {
      console.error('Error al solicitar reprogramación:', error)
      setIsSubmitting(false)
    }
  }

  const periodLabel: Record<string, string> = {
    DIA: 'diario',
    SEMANA: 'semanal',
    QUINCENA: 'quincenal',
    MES: 'mensual',
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 capa-modal flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 md:backdrop-blur-sm animate-in fade-in duration-200"
        style={{ zIndex: MODAL_Z_INDEX }}
        onClick={(evento) => alTocarElFondo(evento, hayDatosSinGuardar)}
      >
        <div
          className="flex w-full flex-col overflow-hidden bg-white shadow-2xl animate-in zoom-in-95 duration-200 h-[100dvh] sm:h-auto sm:max-h-[90vh] rounded-none sm:rounded-3xl sm:max-w-md"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="shrink-0 px-6 pt-6 pb-4 border-b border-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-orange-100 flex items-center justify-center">
                  <Calendar className="w-5 h-5 text-orange-600" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Solicitar reprogramación<AyudaContextual ayuda="reprogramar" de="una reprogramación" /></h3>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">{nombreCliente}</p>
                </div>
              </div>
              <BotonCerrarModal onClose={onClose} />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-6 space-y-5">
            {/* Info banner */}
            <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">
              <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="text-xs text-amber-700 font-medium leading-relaxed">
                Los créditos <strong>{periodLabel[periodo] || periodo}</strong> solo pueden reprogramarse hasta <strong>{limite} día{limite !== 1 ? 's' : ''}</strong> desde hoy. La nueva fecha se aplica de inmediato y la solicitud queda registrada para revisión.
              </p>
            </div>


            {/* Nueva fecha */}
            <div>
              <FieldLabel htmlFor="reprogramarmodal-nueva-fecha-de-pago" required>Nueva fecha de pago</FieldLabel>
                            <CampoFecha
                              id="reprogramarmodal-nueva-fecha-de-pago"
                value={reprogramFecha}
                onChange={(valorFecha) => {
                  const val = valorFecha
                  if (esDiario && val) {
                    // Si selecciona domingo, omitir
                    const dia = new Date(val + 'T12:00:00').getDay()
                    if (dia === 0) {
                      setReprogramFecha(val) // se muestra pero se bloquea con validación
                      return
                    }
                  }
                  setReprogramFecha(val)
                }}
                min={minFechaStr}
                max={maxFechaStr}
                className={`w-full px-4 py-3 border rounded-xl focus:ring-0 font-medium text-slate-900 transition-colors ${
                  excedeLimite || fechaAnteriorHoy || (esDiario && esDomingo)
                    ? 'border-red-400 bg-red-50 focus:border-red-500'
                    : 'border-slate-200 bg-slate-50 focus:border-orange-500'
                }`}
              />
              {excedeLimite && (
                <div className="flex items-center gap-1.5 mt-2 text-red-600 text-xs font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Excede el límite de {limite} días para créditos {periodLabel[periodo] || ''}
                </div>
              )}
              {fechaAnteriorHoy && (
                <div className="flex items-center gap-1.5 mt-2 text-red-600 text-xs font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  La fecha no puede ser anterior a hoy
                </div>
              )}
              {esDiario && esDomingo && (
                <div className="flex items-center gap-1.5 mt-2 text-red-600 text-xs font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Los créditos diarios no se cobran los domingos. Elige otro día.
                </div>
              )}
              {reprogramFecha && !excedeLimite && !fechaAnteriorHoy && !(esDiario && esDomingo) && (
                <div className="flex items-center gap-1.5 mt-2 text-emerald-600 text-xs font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {diasSeleccionados === 0 ? 'Para hoy' : `En ${diasSeleccionados} día${diasSeleccionados !== 1 ? 's' : ''}`}
                </div>
              )}
            </div>

            {/* Motivo */}
            <div>
              <FieldLabel htmlFor="reprogramarmodal-motivo">Motivo</FieldLabel>
              <textarea
                id="reprogramarmodal-motivo"
                value={reprogramMotivo}
                onChange={(e) => setReprogramMotivo(e.target.value)}
                rows={3}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl focus:border-orange-500 focus:ring-0 font-medium text-slate-900 resize-none transition-colors"
                placeholder="Ej: Cliente solicitó aplazar por viaje, se compromete al..."
              />
            </div>

          </div>

          {/* Botones: fuera del cuerpo, para que no haya que bajar a buscarlos. */}
          <div className="shrink-0 flex gap-3 border-t border-slate-100 p-6">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-3.5 bg-slate-100 text-slate-600 font-bold rounded-xl hover:bg-slate-200 transition-all text-sm"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleGuardar}
                disabled={!canSubmit}
                className="flex-1 bg-accion text-white font-bold py-3.5 rounded-xl shadow-lg shadow-accion/20 hover:bg-accion-fuerte active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed text-sm"
              >
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Calendar className="h-4 w-4" />
                )}
                {isSubmitting ? 'Enviando...' : oficina ? 'Reprogramar' : 'Enviar al supervisor'}
              </button>
          </div>
        </div>
      </div>
    </Portal>
  )
}
