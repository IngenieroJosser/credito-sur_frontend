'use client'

import { useState, useEffect } from 'react'
import { X, Receipt, Save, Banknote, Camera, AlertCircle, Loader2, CheckCircle2 } from 'lucide-react'
import { formatCOPInputValue, formatMilesCOP } from '@/lib/utils'
import SelectCategoria from '@/components/ui/SelectCategoria'
import { Portal, MODAL_Z_INDEX } from '@/components/dashboards/shared/CobradorElements'
import { obtenerSaldoDisponibleRuta } from '@/services/contabilidad-service'
import type { SaldoDisponibleRuta } from '@/services/contabilidad-service'
import { rutasService } from '@/services/rutas-service'
import { getBogotaDateKey } from '@/lib/rutas-core'
import Tooltip from '@/components/ui/Tooltip'
import CampoFecha from '@/components/ui/CampoFecha'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import BotonCerrarModal from '@/components/ui/BotonCerrarModal';

interface GastoModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (data: { descripcion: string; valor: number; comprobante: File | null; categoriaId?: string; esPersonal?: boolean; fechaEfectiva?: string }) => void | Promise<void>
  cobradorId?: string
  rutaId?: string
  recaudoDia?: number
  gastosDia?: number
  /** Muestra el campo de fecha efectiva (solo roles que pueden elegirla). */
  permitirFechaEfectiva?: boolean
}

export default function GastoModal({ isOpen, onClose, onConfirm, cobradorId, rutaId, recaudoDia, gastosDia, permitirFechaEfectiva }: Readonly<GastoModalProps>) {
  const [descripcion, setDescripcion] = useState('')
  const [valorInput, setValorInput] = useState('')
  const [comprobante, setComprobante] = useState<File | null>(null)
  const [comprobantePreviewUrl, setComprobantePreviewUrl] = useState<string | null>(null)
  const [categoriaId, setCategoriaId] = useState('')
  const [saldoInfo, setSaldoInfo] = useState<SaldoDisponibleRuta | null>(null)
  const [loadingSaldo, setLoadingSaldo] = useState(false)
  const [errorSaldo, setErrorSaldo] = useState('')
  const [errorValidacion, setErrorValidacion] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [esPersonal, setEsPersonal] = useState(false)
  const [fechaEfectiva, setFechaEfectiva] = useState('')
  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  useModalDialog({
    abierto: isOpen,
    onClose: () => handleReset(),
  })

  // Cargar saldo disponible al abrir el modal
  useEffect(() => {
    if (!isOpen) return

    const cargarSaldo = async () => {
      setLoadingSaldo(true)
      setErrorSaldo('')
      try {
        const hoyClave = getBogotaDateKey(new Date())
        if (rutaId) {
          const saldo = await obtenerSaldoDisponibleRuta(rutaId, hoyClave)
          setSaldoInfo(saldo)
          if (
            Number(saldo.saldoDisponible || 0) === 0 &&
            Number(saldo.recaudoDelDia || 0) === 0 &&
            Number(saldo.gastosDelDia || 0) === 0
          ) {
            const s2 = await obtenerSaldoDisponibleRuta(rutaId)
            setSaldoInfo(s2)
          }
        } else if (cobradorId) {
          const rutas = await rutasService.obtenerRutas({ cobradorId, limit: 1 })
          if (rutas[0]) {
            const saldo = await obtenerSaldoDisponibleRuta(rutas[0].id, hoyClave)
            setSaldoInfo(saldo)
            if (
              Number(saldo.saldoDisponible || 0) === 0 &&
              Number(saldo.recaudoDelDia || 0) === 0 &&
              Number(saldo.gastosDelDia || 0) === 0
            ) {
              const s2 = await obtenerSaldoDisponibleRuta(rutas[0].id)
              setSaldoInfo(s2)
            }
          }
        } else {
          setErrorSaldo('No se pudo verificar el saldo disponible')
        }
      } catch (error) {
        console.error('Error al cargar saldo:', error)
        setErrorSaldo(mensajeDeError(error, 'No se pudo verificar el saldo disponible'))
      } finally {
        setLoadingSaldo(false)
      }
    }

    cargarSaldo()
  }, [isOpen, cobradorId, rutaId])

  // Cleanup preview URL on unmount
  useEffect(() => {
    return () => {
      if (comprobantePreviewUrl) URL.revokeObjectURL(comprobantePreviewUrl)
    }
  }, [comprobantePreviewUrl])

  if (!isOpen) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return;

    const valor = parseInt(valorInput.replace(/\D/g, '')) || 0

    // El form es noValidate: el aviso por campos vacíos lo da la app.
    if (!descripcion.trim()) {
      setErrorValidacion('Escribe la descripción del gasto.')
      return
    }
    if (!Number.isSafeInteger(valor) || valor <= 0) {
      setErrorValidacion('Ingresa un valor mayor a cero.')
      return
    }
    setErrorValidacion('')

    /*
     * El tope es el saldo en libros que manda el servidor (`saldoDisponible`
     * = `Caja.saldoActual`), la misma cifra contra la que valida el backend
     * al aprobar el gasto. «Recaudo del día − gastos del día» NO sirve de
     * respaldo: ignora la base de efectivo, los retiros y el saldo de dias
     * anteriores, y puede mostrar disponible plata que no esta en la caja.
     * Sin respuesta del servidor no hay tope local: la solicitud igual pasa
     * por aprobacion, que es donde el saldo se valida de verdad.
     */
    const maxDisponible =
      typeof saldoInfo?.saldoDisponible === 'number' && Number.isFinite(saldoInfo.saldoDisponible)
        ? saldoInfo.saldoDisponible
        : null
    if (maxDisponible !== null && valor > maxDisponible) {
      setErrorSaldo(`El gasto excede el saldo disponible ($${formatMilesCOP(maxDisponible)})`)
      return
    }
    
    setIsSubmitting(true)
    try {
      await onConfirm({ descripcion, valor, comprobante, categoriaId, esPersonal, ...(fechaEfectiva ? { fechaEfectiva } : {}) })
      handleReset()
    } catch (error) {
      console.error('Error al registrar gasto:', error)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleReset = () => {
    setDescripcion('')
    setValorInput('')
    setComprobante(null)
    if (comprobantePreviewUrl) URL.revokeObjectURL(comprobantePreviewUrl)
    setComprobantePreviewUrl(null)
    setCategoriaId('')
    setEsPersonal(false)
    setFechaEfectiva('')
    onClose()
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 capa-modal flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 md:backdrop-blur-sm animate-in fade-in duration-200"
        style={{ zIndex: MODAL_Z_INDEX }}
        onClick={handleReset}
      >
        <div
          className="flex w-full flex-col overflow-hidden bg-white shadow-2xl animate-in zoom-in-95 duration-200 h-[100dvh] sm:h-auto sm:max-h-[90vh] rounded-none sm:rounded-3xl sm:max-w-md"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="shrink-0 px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
            <div className="flex items-center gap-2">
              <div className="shrink-0 p-2 bg-rose-100 rounded-lg text-rose-600">
                <Receipt className="h-5 w-5" />
              </div>
              <h3 className="font-bold text-lg text-slate-900">Registrar Gasto</h3>
            </div>
            <BotonCerrarModal onClose={handleReset} />
          </div>

          {/* El formulario es la columna; dentro, el cuerpo hace scroll y los
              botones se quedan abajo. Antes la caja tenia overflow-hidden y
              ningun tope de alto: en un movil el boton de guardar quedaba
              recortado fuera de la pantalla. */}
          <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto p-6 space-y-4">
            {/* Saldo disponible */}
            {loadingSaldo ? (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-sm text-blue-800">
                Verificando saldo disponible...
              </div>
            ) : saldoInfo !== null || typeof recaudoDia === 'number' || typeof gastosDia === 'number' ? (
              <div className="bg-green-50 border border-green-200 rounded-xl p-3">
                {(() => {
                  const rec = typeof saldoInfo?.recaudoDelDia === 'number' && saldoInfo.recaudoDelDia > 0
                    ? saldoInfo.recaudoDelDia
                    : (recaudoDia ?? 0)
                  const gas = typeof saldoInfo?.gastosDelDia === 'number' && saldoInfo.gastosDelDia >= 0
                    ? saldoInfo.gastosDelDia
                    : (gastosDia ?? 0)
                  const saldo = typeof saldoInfo?.saldoDisponible === 'number' && Number.isFinite(saldoInfo.saldoDisponible)
                    ? saldoInfo.saldoDisponible
                    : null
                  return (
                    <>
                {saldo !== null && (
                <div className="flex items-center gap-2 text-sm">
                  <Banknote className="w-4 h-4 text-green-600" />
                  <span className="font-medium text-green-900">Saldo disponible:</span>
                  <span className="font-bold text-green-700">${formatMilesCOP(Number(saldo || 0))}</span>
                </div>
                )}
                <p className="text-xs text-green-700 mt-1">
                  Recaudo del día: ${formatMilesCOP(Number(rec || 0))} · Gastos: ${formatMilesCOP(Number(gas || 0))}
                </p>
                {saldo === null && !loadingSaldo && (
                  <p className="text-xs text-amber-700 mt-1">
                    El saldo en libros no se pudo verificar; la oficina lo confirma al aprobar el gasto.
                  </p>
                )}
                    </>
                  )
                })()}
              </div>
            ) : null}

            {/* Error de saldo o de validación de campos */}
            {(errorSaldo || errorValidacion) && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                <p className="text-sm text-red-800">{errorSaldo || errorValidacion}</p>
              </div>
            )}

            <div className="space-y-2 relative z-50">
               <SelectCategoria 
                 value={categoriaId} 
                 onChange={setCategoriaId}
                 tipo="GASTO_RUTA"
                 label="Categoría de Gasto"
                 placeholder="Seleccionar..."
               />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-bold text-slate-700">Descripción<span className="ml-1 text-red-500" aria-label="obligatorio">*</span></label>
              <textarea
                required
                rows={2}
                className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-rose-500/10 focus:border-rose-500 transition-all font-medium text-slate-900 resize-none"
                placeholder="Ej: Gasolina para la moto..."
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-bold text-slate-700">Valor<span className="ml-1 text-red-500" aria-label="obligatorio">*</span></label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  className="w-full pl-8 pr-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-rose-500/10 focus:border-rose-500 transition-all font-black text-slate-900 text-lg"
                  placeholder="0"
                  value={valorInput}
                  onChange={(e) => setValorInput(formatCOPInputValue(e.target.value))}
                />
              </div>
            </div>

            {permitirFechaEfectiva && (
              <div className="space-y-2">
                <CampoFecha value={fechaEfectiva} onChange={setFechaEfectiva}
                  etiqueta="Fecha del gasto"
                  max={getBogotaDateKey(new Date())} />
                <p className="text-[10px] text-slate-400">Opcional: si el gasto ya ocurrió, elige su fecha. Vacío = hoy.</p>
              </div>
            )}

            <div className="space-y-2">
               <label className="text-sm font-bold text-slate-700">Comprobante (Opcional)</label>
               {comprobantePreviewUrl ? (
                 <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-white">
                   <img
                     src={comprobantePreviewUrl}
                     alt="Comprobante"
                     className="w-full h-40 object-cover"
                   />
                   <div className="absolute top-2 right-2 flex items-center gap-1.5">
                     <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 uppercase tracking-widest flex items-center gap-1">
                       <CheckCircle2 className="w-3 h-3" />
                       Adjunto
                     </span>
                     <Tooltip texto="Quitar comprobante">
                       <button aria-label="Quitar comprobante"
                         type="button"
                         onClick={() => {
                           setComprobante(null)
                           setComprobantePreviewUrl(null)
                         }}
                         className="p-1.5 bg-white/90 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-200 transition-all shadow-sm"
                       >
                         <X className="w-3.5 h-3.5" />
                       </button>
                     </Tooltip>
                   </div>
                 </div>
               ) : (
                 <label className="flex flex-col items-center justify-center w-full h-24 border-2 border-slate-200 border-dashed rounded-2xl cursor-pointer bg-slate-50 hover:bg-slate-100 transition-all">
                   <div className="flex flex-col items-center justify-center pt-5 pb-6">
                     <Camera className="w-6 h-6 text-slate-400 mb-1" />
                     <p className="text-xs text-slate-500 font-bold">
                       Capturar o subir foto
                     </p>
                   </div>
                   <input
                     type="file"
                     className="hidden"
                     accept="image/*"
                     onChange={(e) => {
                       const file = e.target.files?.[0] || null
                       setComprobante(file)
                       if (file) {
                         const url = URL.createObjectURL(file)
                         setComprobantePreviewUrl(url)
                       } else {
                         setComprobantePreviewUrl(null)
                       }
                     }}
                   />
                 </label>
               )}
            </div>

            <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl mt-4">
              <input
                type="checkbox"
                id="esPersonalCheck"
                checked={esPersonal}
                onChange={(e) => setEsPersonal(e.target.checked)}
                className="w-5 h-5 text-rose-600 rounded border-slate-300 focus:ring-rose-500 cursor-pointer"
              />
              <label htmlFor="esPersonalCheck" className="text-sm font-bold text-slate-700 select-none cursor-pointer flex-1">
                Es Gasto Personal (Adelanto de nómina / Prestamo)
              </label>
            </div>

            {esPersonal ? (
              <div className="p-3 bg-blue-50 rounded-xl flex items-start gap-3 border border-blue-100 mt-2">
                <div className="shrink-0 p-1.5 bg-blue-100 rounded-lg text-blue-600 mt-0.5">
                  <Banknote className="h-4 w-4" />
                </div>
                <div className="text-[10px] text-blue-800 leading-tight">
                  <p className="font-bold mb-0.5 uppercase tracking-wider">Aviso de Aprobación</p>
                  <p>Este gasto requiere aprobación del coordinador antes de descargar del recaudo.</p>
                </div>
              </div>
            ) : (
              <div className="p-3 bg-amber-50 rounded-xl flex items-start gap-3 border border-amber-100 mt-2">
                <div className="shrink-0 p-1.5 bg-amber-100 rounded-lg text-amber-600 mt-0.5">
                  <AlertCircle className="h-4 w-4" />
                </div>
                <div className="text-[10px] text-amber-800 leading-tight">
                  <p className="font-bold mb-0.5 uppercase tracking-wider">GASTO OPERATIVO POR LEGALIZAR</p>
                  <p>Este gasto se descontará de la caja de ruta inmediatamente y quedará pendiente de revisión.</p>
                </div>
              </div>
            )}

            </div>

            <div className="shrink-0 flex gap-3 border-t border-slate-100 p-6">
              <button
                type="button"
                onClick={handleReset}
                className="flex-1 px-4 py-3 bg-white border border-slate-200 text-slate-700 font-bold rounded-2xl hover:bg-slate-50 transition-colors text-xs uppercase tracking-widest"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 px-4 py-3 bg-accion text-white font-bold rounded-2xl hover:bg-accion-fuerte shadow-lg shadow-accion/20 transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-widest disabled:opacity-50"
              >
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {isSubmitting ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </Portal>
  )
}
