'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import CampoFecha from '@/components/ui/CampoFecha'
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  UserRound,
} from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Selector } from '@/components/ui/Selector'
import Cifra from '@/components/ui/Cifra'
import FieldLabel from '@/components/ui/FieldLabel'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { PIE_HOJA_MODAL } from '@/lib/ui/hoja-modal'
import { cn, formatCOPDesdeNumero, formatCOPInputValue, formatCurrency, parseCOPInputToNumber } from '@/lib/utils'
import { pagosService } from '@/services/pagos-service'
import { prestamosService } from '@/services/prestamos-service'
import type { PrestamoDelListado } from '@/types/domain'
import { MetodoPago } from '@/types/enums'
import { useHoyBogota } from '@/hooks/use-hoy-bogota'
import { usePuedeElegirFechaEfectiva } from '@/hooks/use-puede-elegir-fecha-efectiva'

type ClienteDeCobro = { id: string; nombres: string; apellidos: string; dni?: string | null }
type Props = { cliente: ClienteDeCobro; onRegistrado?: () => void }

/** Los dos modos de registro que ya usa el cobrador en la calle. */
type ModoRegistro = 'PAGO' | 'ABONO'

/** El mismo mínimo de abono que exige el backend y el modal del cobrador. */
const MONTO_MINIMO_ABONO_COP = 1000

const CAMPO =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:bg-slate-50 disabled:text-slate-400'
const BOTON_PRINCIPAL =
  'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-accion px-5 text-sm font-bold text-white transition-colors hover:bg-accion-fuerte focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none'
const BOTON_SECUNDARIO =
  'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 disabled:opacity-50 sm:flex-none'

/**
 * El nombre con el que se reconoce un crédito sin mirar su identificador.
 *
 * `producto` es el artículo comprado o el tipo de crédito («Televisor»,
 * «Préstamo en efectivo»): lo que la persona ve en el mostrador. El
 * `numeroPrestamo` —PRES-000018, ART-000047— es la referencia comercial que
 * lo distingue de otro crédito igual; se muestra al lado, nunca encima.
 */
const nombreDelCredito = (credito: PrestamoDelListado) =>
  credito.producto?.trim() || 'Crédito'

/**
 * Cuánto cubre un PAGO: la cuota del plan (la primera del listado). Se recorta
 * al saldo por si el crédito ya está casi liquidado; si el listado no trae
 * cuota, el pago cubre todo el saldo. El backend vuelve a decidir de todos
 * modos, aquí solo es el valor con el que se abre el campo.
 */
const cuotaQueCubreUnPago = (credito: PrestamoDelListado | undefined) => {
  if (!credito) return 0
  const saldo = Math.trunc(credito.montoPendiente)
  return Math.min(Math.trunc(Number(credito.valorCuota) || 0) || saldo, saldo)
}

export function PagoOficinaModal({ onClose, ...props }: Props & { onClose: () => void }) {
  const enviando = useRef(false)
  // Mientras el pago viaja, ni el aspa del modal ni Cancelar cierran: el
  // registro ya salió y cerrar dejaría la operación a medias sin poder verla.
  const cerrar = () => {
    if (!enviando.current) onClose()
  }
  return (
    <Modal
      title="Registrar pago en oficina"
      isOpen
      size="lg"
      onClose={cerrar}
      /* El contenido trae su propio desplazamiento y su propio pie: el cuerpo
         del modal deja de desplazar para que el pie quede fijo abajo y los
         botones no se corten en una pantalla baja. */
      bodyClassName="flex min-h-0 flex-col overflow-hidden p-0"
    >
      <PagoOficina {...props} enviandoRef={enviando} onCancelar={cerrar} />
    </Modal>
  )
}

export function PagoOficina({ cliente, onRegistrado, onCancelar, enviandoRef }: Props & {
  enviandoRef?: { current: boolean }
  /** Si se pasa, se pinta el botón Cancelar (el modal lo cierra; la página no). */
  onCancelar?: () => void
}) {
  const [carga, setCarga] = useState<{ creditos: PrestamoDelListado[] } | { error: string } | null>(null)
  const idFormulario = useId()
  const [consulta, setConsulta] = useState(0)
  const [seleccion, setSeleccion] = useState('')
  const [modo, setModo] = useState<ModoRegistro>('PAGO')
  const [monto, setMonto] = useState('')
  const [notas, setNotas] = useState('')
  const hoyBogota = useHoyBogota()
  const puedeFechar = usePuedeElegirFechaEfectiva()
  const [fechaEfectiva, setFechaEfectiva] = useState(hoyBogota)
  const [enviando, setEnviando] = useState(false)
  const [errorPago, setErrorPago] = useState('')
  const [confirmacion, setConfirmacion] = useState<{ pendiente: boolean; saldoNuevo?: number } | null>(null)
  const envio = useRef(false)
  const intento = useRef<{ firma: string; llave: string } | null>(null)

  useEffect(() => {
    let vigente = true
    async function cargar() {
      try {
        const creditos = new Map<string, PrestamoDelListado>()
        for (let pagina = 1; vigente; pagina++) {
          const resultado = await prestamosService.obtenerPrestamos({ clienteId: cliente.id, page: pagina, limit: 100 }, { sinCache: true })
          const totalPaginas = resultado.paginacion?.totalPaginas
          if (!Number.isInteger(totalPaginas) || totalPaginas < 0) {
            throw new Error('No se pudo verificar el listado completo de créditos.')
          }
          for (const credito of resultado.prestamos) {
            if (credito.clienteId === cliente.id && ['ACTIVO', 'EN_MORA'].includes(credito.estado) &&
                Number.isFinite(credito.montoPendiente) && credito.montoPendiente > 0) {
              creditos.set(credito.id, credito)
            }
          }
          if (pagina >= totalPaginas) break
        }
        if (!vigente) return
        const opciones = Array.from(creditos.values())
        setSeleccion(opciones.length === 1 ? opciones[0].id : '')
        setCarga({ creditos: opciones })
      } catch (error) {
        if (vigente) setCarga({ error: mensajeDeError(error, 'No se pudieron consultar los créditos.') })
      }
    }
    void cargar()
    return () => { vigente = false }
  }, [cliente.id, consulta])

  const creditos = carga && 'creditos' in carga ? carga.creditos : []
  const credito = creditos.find((c) => c.id === seleccion)
  const importe = parseCOPInputToNumber(monto)
  // Misma regla que los demas roles (PagoModal / VistaCobrador del cobrador):
  // se deja pasar hasta un peso por encima del saldo para no frenar el pago por
  // diferencias de redondeo, y el backend sigue siendo quien valida el limite.
  const saldo = credito?.montoPendiente ?? 0
  // Un abono tiene un mínimo; un pago, no (cubre la cuota del crédito).
  const minimoDelModo = modo === 'ABONO' ? MONTO_MINIMO_ABONO_COP : 1
  const montoValido =
    !!credito && Number.isSafeInteger(importe) && importe >= minimoDelModo && importe <= saldo + 1
  const excedeSaldo = !!credito && Number.isSafeInteger(importe) && importe > saldo + 1
  const abonoInsuficiente =
    !!credito && modo === 'ABONO' && Number.isSafeInteger(importe) && importe > 0 && importe < MONTO_MINIMO_ABONO_COP
  const saldoEstimado = credito && montoValido ? Math.max(0, saldo - importe) : null

  // El modo decide el importe de partida, igual que en el modal del cobrador:
  // un PAGO abre con la cuota del crédito ya puesta (y el campo bloqueado), un
  // ABONO empieza en blanco porque el importe lo decide quien cobra.
  useEffect(() => {
    if (!credito) { setMonto(''); return }
    setMonto(modo === 'PAGO' ? formatCOPDesdeNumero(cuotaQueCubreUnPago(credito)) : '')
  }, [credito, modo])

  async function registrar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!credito || !montoValido || envio.current || confirmacion) return
    envio.current = true
    if (enviandoRef) enviandoRef.current = true
    setEnviando(true)
    setErrorPago('')
    try {
      const pago = { clienteId: cliente.id, prestamoId: credito.id, montoTotal: importe,
        metodoPago: MetodoPago.EFECTIVO, tipoRegistro: modo, notas: notas.trim() || undefined,
        // El dia en que se recibio el dinero. Solo viaja si de verdad es otro
        // dia: el caso normal sigue dejando que lo ponga el servidor. Entra en
        // la firma de idempotencia a proposito, porque cambiar la fecha
        // efectiva es registrar otra operacion.
        fechaPago: puedeFechar && fechaEfectiva && fechaEfectiva !== hoyBogota ? fechaEfectiva : undefined }
      const firma = JSON.stringify(pago)
      // La llave de idempotencia se ancla al CONTENIDO del pago: reintentar el
      // mismo envío tras un fallo de red reutiliza la llave y el servidor no
      // lo cuenta dos veces; cambiar el importe o la forma de registro (PAGO o
      // ABONO) sí genera un pago nuevo.
      if (intento.current?.firma !== firma) intento.current = { firma, llave: crypto.randomUUID() }
      const resultado = await pagosService.registrarPago({ ...pago, idempotencyKey: intento.current.llave })
      if (!resultado.esOffline && !resultado.pago) throw new Error('No se recibió confirmación del pago.')
      setConfirmacion({
        pendiente: Boolean(resultado.esOffline),
        saldoNuevo: resultado.esOffline ? undefined : resultado.descomposicion?.saldoNuevo,
      })
      if (!resultado.esOffline) onRegistrado?.()
    } catch (error) {
      setErrorPago(mensajeDeError(error, 'No se pudo registrar el pago.', { operacionFinanciera: true }))
    } finally {
      envio.current = false
      if (enviandoRef) enviandoRef.current = false
      setEnviando(false)
    }
  }

  // Clases del cuerpo que se desplaza: el contenido de arriba se mueve y el
  // pie con las acciones se queda fijo abajo. El relleno y el espacio son más
  // cortos en el móvil, donde cada píxel vertical cuenta.
  const cuerpoQueDesplaza =
    'min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:space-y-5 sm:px-6 sm:py-5'

  // Identificación del cliente. La cédula va en segundo nivel: identifica,
  // pero no compite con el nombre ni con la cifra que se va a registrar.
  const tarjetaDelCliente = (
    <div className="flex items-center gap-3 rounded-xl bg-slate-50 px-4 py-3">
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-primary ring-1 ring-slate-200"
        aria-hidden
      >
        <UserRound className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-slate-900">{cliente.nombres} {cliente.apellidos}</p>
        {cliente.dni ? <p className="truncate text-xs font-medium text-slate-500">CC {cliente.dni}</p> : null}
      </div>
    </div>
  )

  return (
    /* Columna que llena el diálogo (o la página): arriba, lo que se puede
       desplazar; abajo, el pie con las acciones, siempre a la vista. Antes los
       botones viajaban dentro del contenido y en una ventana baja quedaban
       cortados por el borde. */
    <div className="flex min-h-0 flex-1 flex-col">
      {!carga ? (
        <div className={cuerpoQueDesplaza}>
          {tarjetaDelCliente}
          <div role="status" className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-sm font-medium text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Consultando créditos…
          </div>
        </div>
      ) : 'error' in carga ? (
        <div className={cuerpoQueDesplaza}>
          {tarjetaDelCliente}
          <div role="alert" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-4">
            <p className="flex items-start gap-2 text-sm font-medium text-amber-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{carga.error}</span>
            </p>
            <button
              type="button"
              className={cn(BOTON_SECUNDARIO, 'sm:px-4')}
              onClick={() => { setCarga(null); setConsulta((n) => n + 1) }}
            >
              <RefreshCw size={16} aria-hidden /> Reintentar
            </button>
          </div>
        </div>
      ) : creditos.length === 0 ? (
        <div className={cuerpoQueDesplaza}>
          {tarjetaDelCliente}
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm font-medium text-slate-500">
            Este cliente no tiene créditos activos o en mora con saldo pendiente.
          </p>
        </div>
      ) : confirmacion ? (
        <div className={cuerpoQueDesplaza}>
          {tarjetaDelCliente}
          <div
            role="status"
            className={cn(
              'space-y-3 rounded-xl border px-4 py-5',
              confirmacion.pendiente ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50',
            )}
          >
            <p className={cn('flex items-center gap-2 text-sm font-bold', confirmacion.pendiente ? 'text-amber-800' : 'text-emerald-800')}>
              {confirmacion.pendiente ? <Clock size={18} aria-hidden /> : <CheckCircle2 size={18} aria-hidden />}
              {confirmacion.pendiente
                ? `${modo === 'ABONO' ? 'Abono' : 'Pago'} pendiente de sincronización`
                : `${modo === 'ABONO' ? 'Abono' : 'Pago'} registrado`}
            </p>
            <p className="break-words text-sm text-slate-600">
              {credito?.numeroPrestamo} · {formatCurrency(importe)}
            </p>
            {typeof confirmacion.saldoNuevo === 'number' && Number.isFinite(confirmacion.saldoNuevo) && (
              <p className="text-sm text-slate-600">
                Saldo restante: <span className="font-bold text-slate-900">{formatCurrency(confirmacion.saldoNuevo)}</span>
              </p>
            )}
            {onCancelar && (
              <button type="button" className={cn(BOTON_SECUNDARIO, 'w-full sm:w-auto')} onClick={onCancelar}>
                Cerrar
              </button>
            )}
          </div>
        </div>
      ) : (
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={registrar}>
          <div className={cuerpoQueDesplaza}>
            {tarjetaDelCliente}
          {/* Selección del crédito: primero el artículo o tipo de crédito, y
              debajo la referencia comercial con el saldo. Los dos créditos
              distintos de un mismo cliente se separan por esa referencia. */}
          <div>
            <FieldLabel htmlFor={`${idFormulario}-credito`} required>Crédito</FieldLabel>
            <Selector
              id={`${idFormulario}-credito`}
              value={seleccion}
              className="w-full"
              etiqueta="Crédito"
              placeholder="Selecciona el crédito que se va a pagar"
              required
              disabled={enviando}
              opciones={creditos.map((c) => ({
                value: c.id,
                // El rótulo del campo lleva el nombre y la referencia, sin la
                // cifra: en una línea que se trunca, el saldo al final se
                // cortaba a la mitad («$ 1.2…»). Entero, ya aparece en la
                // lista desplegable y en la tarjeta de abajo.
                label: `${nombreDelCredito(c)} · ${c.numeroPrestamo}`,
                contenido: (
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold text-slate-900">{nombreDelCredito(c)}</span>
                    <span className="truncate text-xs font-medium text-slate-500">
                      {c.numeroPrestamo} · Saldo {formatCurrency(c.montoPendiente)}
                    </span>
                  </span>
                ),
              }))}
              onChange={(id) => { setSeleccion(id); setErrorPago('') }}
            />
          </div>

          {/* Resumen de la operación. Una sola tarjeta, sin repetir bordes ni
              iconos: el saldo pendiente manda y el resto es contexto. */}
          {credito && (
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 bg-slate-50 px-4 py-3">
                <span className="text-sm font-semibold text-slate-600">Saldo pendiente</span>
                <Cifra valor={Number(credito.montoPendiente)} tamano="grande" as="span" className="font-black text-primary" />
              </div>
              <dl className="grid grid-cols-1 divide-y divide-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <DatoDeResumen etiqueta="Ruta" valor={credito.rutaNombre || '—'} />
                <DatoDeResumen etiqueta="Destino del efectivo" valor="Caja de Oficina" />
                <DatoDeResumen etiqueta="Método de pago" valor="Efectivo" />
              </dl>
            </div>
          )}

          {/* Forma de registro. Un PAGO cubre la cuota del crédito y su
              importe no se toca; un ABONO es un importe libre desde el mínimo,
              igual que el modal del cobrador en la calle. */}
          <div>
            <FieldLabel id="pago-oficina-modo" required>Forma de registro</FieldLabel>
            <div role="group" aria-labelledby="pago-oficina-modo" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={modo === 'PAGO'}
                disabled={!credito || enviando}
                onClick={() => { setModo('PAGO'); setErrorPago('') }}
                className={cn(
                  'min-h-11 rounded-xl border text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                  modo === 'PAGO' ? 'border-primary bg-primary text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
                )}
              >
                Pago
              </button>
              <button
                type="button"
                aria-pressed={modo === 'ABONO'}
                disabled={!credito || enviando}
                onClick={() => { setModo('ABONO'); setErrorPago('') }}
                className={cn(
                  'min-h-11 rounded-xl border text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                  modo === 'ABONO' ? 'border-primary bg-primary text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
                )}
              >
                Abono
              </button>
            </div>
            <p className="mt-2 text-xs font-medium text-slate-500">
              El pago cubre la cuota del crédito; el abono es un importe libre.
            </p>
          </div>

          {/* Registro del importe. En un PAGO el campo va bloqueado con la
              cuota del crédito; en un ABONO se escribe, con un mínimo. */}
          <div>
            <FieldLabel htmlFor={`${idFormulario}-monto`} required>Monto recibido (COP)</FieldLabel>
            {modo === 'ABONO' && (
              <p className={cn('mb-2 text-xs font-bold', abonoInsuficiente ? 'text-rose-700' : 'text-slate-500')}>
                Mínimo permitido: {formatCurrency(MONTO_MINIMO_ABONO_COP)}
              </p>
            )}
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400" aria-hidden>$</span>
              <input
                id={`${idFormulario}-monto`}
                className={cn(CAMPO, 'pl-8 text-base font-semibold tabular-nums', modo === 'PAGO' && 'bg-slate-50 text-slate-500')}
                inputMode="numeric"
                value={monto}
                required
                readOnly={modo === 'PAGO'}
                placeholder="0"
                disabled={!credito || enviando}
                onChange={modo === 'ABONO' ? (e) => { setMonto(formatCOPInputValue(e.target.value)); setErrorPago('') } : undefined}
              />
            </div>
            {excedeSaldo ? (
              <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm font-medium text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden /> El monto no puede exceder el saldo pendiente del préstamo ({formatCurrency(saldo)}).
              </p>
            ) : saldoEstimado !== null ? (
              <p className="mt-2 text-sm font-medium text-slate-600">
                Saldo resultante estimado: <span className="font-bold text-slate-900">{formatCurrency(saldoEstimado)}</span>
              </p>
            ) : null}
          </div>

          {puedeFechar && (
            <div>
              <FieldLabel
                id={`${idFormulario}-fecha-efectiva-etiqueta`}
                htmlFor={`${idFormulario}-fecha-efectiva`}
              >
                Fecha en que se recibió el dinero
              </FieldLabel>
              <p className="mb-2 text-xs font-bold text-slate-500">
                Déjala en hoy si el dinero entró hoy. Cámbiala solo para registrar una operación de un día anterior.
              </p>
              <CampoFecha
                id={`${idFormulario}-fecha-efectiva`}
                etiquetadoPor={`${idFormulario}-fecha-efectiva-etiqueta`}
                className={cn(CAMPO, 'font-semibold')}
                value={fechaEfectiva}
                max={hoyBogota}
                disabled={enviando}
                onChange={(valor) => { setFechaEfectiva(valor); setErrorPago('') }}
              />
              {fechaEfectiva && fechaEfectiva !== hoyBogota && (
                <p className="mt-2 text-sm font-bold text-amber-700">
                  Se registrará como recibido el {fechaEfectiva}, no hoy. La fecha en que lo registras queda guardada aparte.
                </p>
              )}
            </div>
          )}

          {/* Nota opcional. */}
          <div>
            <FieldLabel htmlFor={`${idFormulario}-nota`}>Nota (opcional)</FieldLabel>
            <textarea
              id={`${idFormulario}-nota`}
              className={cn(CAMPO, 'resize-none')}
              rows={2}
              value={notas}
              disabled={enviando}
              placeholder="Observación del pago (opcional)"
              onChange={(e) => setNotas(e.target.value)}
            />
          </div>

          {errorPago ? (
            <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{errorPago}</span>
            </p>
          ) : null}
          </div>

          {/* Acciones ancladas al pie: siguen a la vista aunque el contenido
              de arriba se desplace. El principal manda; el secundario, discreto. */}
          <footer className={cn(PIE_HOJA_MODAL, 'flex flex-col-reverse gap-2 sm:flex-row sm:justify-end')}>
            {onCancelar && (
              <button type="button" className={BOTON_SECUNDARIO} disabled={enviando} onClick={onCancelar}>
                Cancelar
              </button>
            )}
            <button type="submit" className={BOTON_PRINCIPAL} disabled={!montoValido || enviando}>
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Banknote size={18} aria-hidden />}
              {enviando ? 'Registrando…' : modo === 'ABONO' ? 'Registrar abono en efectivo' : 'Registrar pago en efectivo'}
            </button>
          </footer>
        </form>
      )}
    </div>
  )
}

/**
 * Una pareja etiqueta/valor del resumen. `div` envolviendo `dt`/`dd` porque el
 * `dl` es un grid: agrupa las dos celdas para que el borde entre columnas caiga
 * donde debe.
 */
function DatoDeResumen({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="min-w-0 px-4 py-2.5">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{etiqueta}</dt>
      <dd className="truncate text-sm font-semibold text-slate-900">{valor}</dd>
    </div>
  )
}
