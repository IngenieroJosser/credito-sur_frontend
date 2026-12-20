'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, Calculator, Info, Loader2 } from 'lucide-react'
import CabeceraModal, { tonosModal } from '@/components/ui/CabeceraModal'
import FieldLabel from '@/components/ui/FieldLabel'
import { Selector } from '@/components/ui/Selector'
import Tooltip from '@/components/ui/Tooltip'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { categoriasPorTipo, mensajeEfectoMovimiento } from '@/lib/contable/categorias-movimiento'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { BARRA_DE_ARRASTRE, CUERPO_HOJA_MODAL, FONDO_HOJA_MODAL, PANEL_HOJA_MODAL, PIE_HOJA_MODAL } from '@/lib/ui/hoja-modal'
import { cn, formatCOPInputValue, formatCurrency, parseCOPInputToNumber } from '@/lib/utils'
import CampoFecha from '@/components/ui/CampoFecha'
import type { Caja, createTransaccion } from '@/services/contabilidad-service'

export type ModoMovimiento = 'EXTERNO' | 'TRANSFERENCIA'

type Props = {
  modoInicial: ModoMovimiento
  cajaInicial: string
  cajas: Pick<Caja, 'id' | 'nombre' | 'saldo'>[]
  onClose: () => void
  onRegistrar: (datos: Parameters<typeof createTransaccion>[0]) => Promise<void>
}

const control = 'min-h-11 w-full rounded-lg'
const segmento = 'flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors'
const seleccionado = 'bg-white text-sky-900 ring-1 ring-sky-200'
const disponible = 'text-slate-600 hover:bg-white/70'

export default function RegistrarMovimientoModal({ modoInicial, cajaInicial, cajas, onClose, onRegistrar }: Props) {
  const id = useId()
  const [modo, setModo] = useState(modoInicial)
  const [externo, setExterno] = useState({
    tipo: 'INGRESO' as 'INGRESO' | 'EGRESO', cajaId: cajaInicial, categoria: '', monto: '',
  })
  const [transferencia, setTransferencia] = useState({ origen: '', destino: cajaInicial, monto: '' })
  const [fechaMovimiento, setFechaMovimiento] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enCurso = useRef(false)
  const cerrar = () => { if (!enCurso.current) onClose() }
  const { contenedorRef, propsDialogo, capa } = useModalDialog({ onClose: cerrar })

  useEffect(() => {
    const anterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = anterior }
  }, [])

  const esTransferencia = modo === 'TRANSFERENCIA'
  const tono = esTransferencia ? 'cielo' : externo.tipo === 'INGRESO' ? 'menta' : 'rosa'
  const paleta = tonosModal[tono]
  const montoEscrito = esTransferencia ? transferencia.monto : externo.monto
  const monto = parseCOPInputToNumber(montoEscrito)
  const origen = esTransferencia ? cajas.find((c) => c.id === transferencia.origen) : undefined
  const destino = esTransferencia ? cajas.find((c) => c.id === transferencia.destino) : undefined
  const cajaExterna = !esTransferencia ? cajas.find((c) => c.id === externo.cajaId) : undefined
  const cajaQueEntrega = esTransferencia ? origen : externo.tipo === 'EGRESO' ? cajaExterna : undefined
  const fondosInsuficientes = cajaQueEntrega && monto > cajaQueEntrega.saldo
  const categoria = !esTransferencia
    ? categoriasPorTipo(externo.tipo).find((opcion) => opcion.code === externo.categoria)
    : undefined
  const efecto = categoria ? mensajeEfectoMovimiento({
    tipo: externo.tipo, categoriaCode: categoria.code, cajaNombre: cajaExterna?.nombre,
    montoFmt: monto > 0 ? formatCurrency(monto) : undefined,
  }) : null
  const puedeGuardar = Number.isSafeInteger(monto) && monto > 0 && !fondosInsuficientes &&
    (esTransferencia ? !!origen && !!destino && origen.id !== destino.id : !!cajaExterna && !!categoria)
  const accion = esTransferencia ? 'Transferir' : externo.tipo === 'INGRESO' ? 'Registrar ingreso' : 'Registrar egreso'

  async function guardar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    if (enCurso.current || !puedeGuardar) return
    const datos = esTransferencia && origen && destino
      ? { tipo: 'TRANSFERENCIA' as const, cajaId: destino.id, cajaOrigenId: origen.id,
          tipoReferencia: 'TRANSFERENCIA', descripcion: 'Transferencia entre cajas manual', monto,
          ...(fechaMovimiento ? { fechaEfectiva: fechaMovimiento } : {}) }
      : cajaExterna && categoria
        ? { tipo: externo.tipo, cajaId: cajaExterna.id, tipoReferencia: categoria.code,
            descripcion: 'Movimiento de Caja', monto,
            ...(fechaMovimiento ? { fechaEfectiva: fechaMovimiento } : {}) }
        : null
    if (!datos) return
    enCurso.current = true
    setGuardando(true)
    setError(null)
    try {
      await onRegistrar(datos)
      onClose()
    } catch (error) {
      setError(mensajeDeError(error, 'No se pudo registrar el movimiento.'))
    } finally {
      enCurso.current = false
      setGuardando(false)
    }
  }

  function campoCaja(
    campo: string, etiqueta: string, value: string, cambiar: (valor: string) => void,
    elegida?: Pick<Caja, 'saldo'>, excluir?: string,
  ) {
    const campoId = `${id}-${campo}`
    return (
      <div className="min-w-0">
        <FieldLabel htmlFor={campoId} required>{etiqueta}</FieldLabel>
        <Selector id={campoId} etiqueta={etiqueta} value={value} onChange={cambiar}
          className={control} placeholder="Seleccionar caja" required disabled={guardando}
          opciones={cajas.map((c) => ({ value: c.id, label: c.nombre, disabled: c.id === excluir }))}
        />
        <p className="mt-1.5 min-h-5 text-xs text-slate-600">
          {elegida ? <>Saldo actual: <span className="font-semibold tabular-nums">{formatCurrency(elegida.saldo)}</span></> : null}
        </p>
      </div>
    )
  }

  return createPortal(
    <div className={FONDO_HOJA_MODAL} style={{ zIndex: capa }}>
      <div ref={contenedorRef} {...propsDialogo} aria-labelledby={`${id}-titulo`}
        className={`${PANEL_HOJA_MODAL} max-w-xl`}>
        <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />
        <CabeceraModal idTitulo={`${id}-titulo`} titulo="Registrar movimiento"
          subtitulo={esTransferencia ? 'Transferencia entre cajas' : externo.tipo === 'INGRESO' ? 'Ingreso externo' : 'Egreso externo'}
          icono={esTransferencia ? ArrowLeftRight : Banknote} tono={tono} onClose={cerrar} cerrarDeshabilitado={guardando} />

        <form onSubmit={guardar} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className={`${CUERPO_HOJA_MODAL} space-y-5 overscroll-contain px-4 py-5 sm:px-6`}>
            <div role="group" aria-label="Clase de movimiento" className="grid grid-cols-2 gap-1 rounded-lg border border-sky-100 bg-sky-50 p-1">
              <button type="button" aria-pressed={!esTransferencia} disabled={guardando}
                onClick={() => { setModo('EXTERNO'); setError(null) }}
                className={cn(segmento, !esTransferencia ? seleccionado : disponible)}>
                <Banknote size={16} aria-hidden="true" className="hidden shrink-0 sm:block" /> Externo
              </button>
              <button type="button" aria-pressed={esTransferencia} disabled={guardando}
                onClick={() => { setModo('TRANSFERENCIA'); setError(null) }}
                className={cn(segmento, esTransferencia ? seleccionado : disponible)}>
                <ArrowLeftRight size={16} aria-hidden="true" className="hidden shrink-0 sm:block" /> Entre cajas
              </button>
            </div>

            {esTransferencia ? (
              <div className="grid grid-cols-1 gap-1 rounded-lg border border-sky-100 bg-sky-50/60 p-3 sm:grid-cols-[minmax(0,1fr)_44px_minmax(0,1fr)] sm:gap-3">
                {campoCaja('origen', 'Caja origen', transferencia.origen,
                  (valor) => setTransferencia((prev) => ({ ...prev, origen: valor })), origen, transferencia.destino)}
                <div className="flex justify-center sm:pt-7">
                  <Tooltip texto="Intercambiar origen y destino">
                    <button type="button" aria-label="Intercambiar origen y destino" disabled={guardando || (!origen && !destino)}
                      onClick={() => setTransferencia((prev) => ({ ...prev, origen: prev.destino, destino: prev.origen }))}
                      className="grid size-11 place-items-center rounded-lg border border-sky-200 bg-white text-sky-800 hover:border-sky-300 hover:bg-sky-100 disabled:opacity-40">
                      <ArrowLeftRight size={18} aria-hidden="true" className="rotate-90 sm:rotate-0" />
                    </button>
                  </Tooltip>
                </div>
                {campoCaja('destino', 'Caja destino', transferencia.destino,
                  (valor) => setTransferencia((prev) => ({ ...prev, destino: valor })), destino, transferencia.origen)}
              </div>
            ) : (
              <>
                <div role="group" aria-label="Sentido del movimiento" className="flex flex-wrap gap-2">
                  {([
                    { tipo: 'INGRESO', texto: 'Ingreso', Icono: ArrowDownLeft },
                    { tipo: 'EGRESO', texto: 'Egreso', Icono: ArrowUpRight },
                  ] as const).map(({ tipo, texto, Icono }) => (
                    <button key={tipo} type="button" aria-pressed={externo.tipo === tipo} disabled={guardando}
                      onClick={() => setExterno((prev) => prev.tipo === tipo ? prev : { ...prev, tipo, categoria: '' })}
                      className={cn('flex min-h-11 items-center gap-2 rounded-lg border px-4 text-sm font-semibold',
                        externo.tipo === tipo ? cn(paleta.superficie, paleta.texto) : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>
                      <Icono size={16} aria-hidden="true" />{texto}
                    </button>
                  ))}
                </div>
                {campoCaja('externa', externo.tipo === 'INGRESO' ? 'Caja que recibe' : 'Caja que entrega',
                  externo.cajaId, (valor) => setExterno((prev) => ({ ...prev, cajaId: valor })), cajaExterna)}
                <fieldset className="min-w-0">
                  <legend className="mb-2 text-sm font-semibold text-slate-700">
                    ¿Qué tipo de {externo.tipo === 'INGRESO' ? 'entrada' : 'salida'} es?
                    <span aria-hidden="true" className="ml-1 text-rose-600">*</span>
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {categoriasPorTipo(externo.tipo).map((opcion) => {
                      const activa = opcion.code === externo.categoria
                      return (
                        <button key={opcion.code} type="button" aria-pressed={activa} disabled={guardando}
                          onClick={() => setExterno((prev) => ({ ...prev, categoria: opcion.code }))}
                          className={cn('min-w-0 rounded-lg border p-3 text-left',
                            activa ? paleta.superficie : 'border-slate-200 hover:bg-slate-50')}>
                          <span className="block break-words text-sm font-semibold text-slate-900">{opcion.label}</span>
                          <span className="mt-1 block break-words text-xs text-slate-600">{opcion.efecto}</span>
                        </button>
                      )
                    })}
                  </div>
                </fieldset>
              </>
            )}

            <div>
              <FieldLabel htmlFor={`${id}-monto`} required>Monto</FieldLabel>
              <div className="relative">
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-semibold text-slate-600">$</span>
                <input id={`${id}-monto`} type="text" inputMode="numeric" required disabled={guardando}
                  value={montoEscrito} placeholder="0" aria-describedby={`${id}-moneda`}
                  onChange={(evento) => {
                    const valor = formatCOPInputValue(evento.target.value)
                    if (esTransferencia) setTransferencia((prev) => ({ ...prev, monto: valor }))
                    else setExterno((prev) => ({ ...prev, monto: valor }))
                  }}
                  className="min-h-12 w-full rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-14 text-base font-bold tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
                <span id={`${id}-moneda`} className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-slate-600">COP</span>
              </div>
            </div>

            <div>
              <FieldLabel htmlFor={`${id}-fecha`}>Fecha del movimiento</FieldLabel>
              <CampoFecha id={`${id}-fecha`} value={fechaMovimiento}
                onChange={setFechaMovimiento}
                max={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })}
                disabled={guardando}
              />
              <p className="mt-1 text-xs text-slate-500">Opcional. Si el movimiento ya ocurrió, elige su fecha; si se deja vacío se usa hoy.</p>
            </div>

            {esTransferencia && (
              <section aria-label="Vista previa de la transferencia" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm text-slate-700">
                <h3 className="mb-2 flex items-center gap-2 font-semibold text-emerald-950">
                  <Calculator size={16} aria-hidden="true" /> Vista previa
                </h3>
                {origen && destino && monto > 0 && !fondosInsuficientes && (
                  <dl className="mb-2 space-y-2 border-b border-emerald-200 pb-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <dt className="min-w-0 break-words">{origen.nombre}</dt>
                      <dd className="font-semibold tabular-nums text-rose-700">{formatCurrency(-monto)}</dd>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <dt className="min-w-0 break-words">{destino.nombre}</dt>
                      <dd className="font-semibold tabular-nums text-emerald-700">+{formatCurrency(monto)}</dd>
                    </div>
                  </dl>
                )}
                <p className="flex items-start gap-2 text-xs">
                  <Info size={15} aria-hidden="true" className="shrink-0" /> No afecta los ingresos ni los gastos del negocio.
                </p>
              </section>
            )}
            {efecto && (
              <section aria-label="Vista previa contable" className={cn('rounded-lg border p-3 text-sm',
                efecto.alerta ? 'border-amber-200 bg-amber-50 text-amber-900' : cn(paleta.superficie, paleta.texto))}>
                <h3 className="mb-1 flex items-center gap-2 font-semibold"><Calculator size={16} aria-hidden="true" /> Vista previa</h3>
                <p>{efecto.texto}</p>
              </section>
            )}
            {fondosInsuficientes && <p role="alert" className="flex gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              <AlertCircle size={17} aria-hidden="true" className="shrink-0" /> Saldo insuficiente en {cajaQueEntrega.nombre}.
            </p>}
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          </div>
          <footer className={`${PIE_HOJA_MODAL} flex flex-wrap justify-end gap-2`}>
            <button type="button" disabled={guardando} onClick={cerrar}
              className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              Cancelar
            </button>
            <button type="submit" disabled={!puedeGuardar || guardando}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accion px-4 text-sm font-semibold text-white hover:bg-accion-fuerte disabled:cursor-not-allowed disabled:opacity-45">
              {guardando && <Loader2 size={16} aria-hidden="true" className="animate-spin" />}
              {guardando ? 'Guardando…' : accion}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  )
}
