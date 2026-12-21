'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import CampoFecha from '@/components/ui/CampoFecha'
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  UserRound,
} from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Selector } from '@/components/ui/Selector'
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

/** Una fila del registro en lote: un pago o un abono con su propia fecha. */
type FilaLote = {
  id: string
  tipo: 'PAGO' | 'ABONO'
  monto: string
  fecha: string
}

let contadorFilasLote = 0
const nuevaFilaLote = (fecha: string): FilaLote => ({
  id: `lote-${++contadorFilasLote}`,
  tipo: 'PAGO',
  monto: '',
  fecha,
})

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
  /* Cuota adicional: la tarjeta física llevaba una cuota más de las que el
     plan registra. El pago crea la cuota siguiente y el dinero cae desde
     ella, sin tocar el saldo que conservan las anteriores. */
  const [cuotaAdicional, setCuotaAdicional] = useState(false)
  const [valorCuotaAdicional, setValorCuotaAdicional] = useState('')
  const envio = useRef(false)
  const intento = useRef<{ firma: string; llave: string } | null>(null)

  /* ── Registro en lote ──────────────────────────────────────────────────
   * Para cartera importada la oficina reconstruye el historial real del
   * cliente: varios pagos/abonos del MISMO crédito, cada uno con su fecha.
   * Se envían en secuencia por el mismo POST /payments —cada fila lleva su
   * propia llave de idempotencia— así un fallo a la mitad no pierde lo ya
   * registrado ni duplica nada al reintentar.
   */
  const [varios, setVarios] = useState(false)
  const [filas, setFilas] = useState<FilaLote[]>([])
  const [pasoLote, setPasoLote] = useState<number | null>(null)
  const [errorLote, setErrorLote] = useState('')
  const [resumenLote, setResumenLote] = useState<{ registrados: number; pendientes: number; total: number; saldoNuevo?: number } | null>(null)
  const [resultadosLote, setResultadosLote] = useState<Record<number, 'ok' | 'pendiente'>>({})
  const llavesLote = useRef(new Map<string, { firma: string; llave: string }>())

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
  // Valor con el que nacería la cuota nueva si no se escribe otro: el de la
  // última cuota del plan (en artículos todas valen lo mismo).
  const valorCuotaNuevaPorDefecto = Math.trunc(Number(credito?.valorCuota) || 0)
  // Vacío = undefined (el servidor usa el valor de la última cuota). Ojo:
  // parseCOPInputToNumber('') devuelve 0, no undefined, así que el vacío se
  // detecta sobre el texto crudo antes de parsear.
  const valorAdicional =
    cuotaAdicional && valorCuotaAdicional.trim() !== ''
      ? parseCOPInputToNumber(valorCuotaAdicional)
      : undefined
  const valorAdicionalValido =
    !cuotaAdicional ||
    valorAdicional === undefined ||
    (Number.isSafeInteger(valorAdicional) && valorAdicional >= 1)
  // Con cuota adicional el techo sube en el valor de la cuota que se crea.
  const topeDelPago = saldo + (cuotaAdicional ? (valorAdicional ?? valorCuotaNuevaPorDefecto) : 0)
  // Un abono tiene un mínimo; un pago, no (cubre la cuota del crédito).
  const minimoDelModo = modo === 'ABONO' ? MONTO_MINIMO_ABONO_COP : 1
  const montoValido =
    !!credito && Number.isSafeInteger(importe) && importe >= minimoDelModo && importe <= topeDelPago + 1
  const excedeSaldo = !!credito && Number.isSafeInteger(importe) && importe > topeDelPago + 1
  const abonoInsuficiente =
    !!credito && modo === 'ABONO' && Number.isSafeInteger(importe) && importe > 0 && importe < MONTO_MINIMO_ABONO_COP
  const saldoEstimado = credito && montoValido ? Math.max(0, topeDelPago - importe) : null

  // El modo decide el importe de partida, igual que en el modal del cobrador:
  // un PAGO abre con la cuota del crédito ya puesta (y el campo bloqueado), un
  // ABONO empieza en blanco porque el importe lo decide quien cobra.
  useEffect(() => {
    if (!credito) { setMonto(''); return }
    setMonto(modo === 'PAGO' ? formatCOPDesdeNumero(cuotaQueCubreUnPago(credito)) : '')
  }, [credito, modo])

  // La cuota adicional es por crédito: al cambiar de crédito se reinicia.
  const creditoId = credito?.id
  useEffect(() => {
    setCuotaAdicional(false)
    setValorCuotaAdicional('')
  }, [creditoId])


  async function registrar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (envio.current || confirmacion) return
    // El form es noValidate: el aviso por campos vacíos lo da la app.
    if (!credito) { setErrorPago('Seleccione el crédito del cliente.'); return }
    if (!montoValido) {
      setErrorPago(
        abonoInsuficiente
          ? `Un abono no puede ser menor de ${formatCurrency(MONTO_MINIMO_ABONO_COP)}.`
          : 'Ingrese un monto válido para registrar el pago.',
      )
      return
    }
    if (!valorAdicionalValido) { setErrorPago('El valor de la cuota adicional no es válido.'); return }
    envio.current = true
    if (enviandoRef) enviandoRef.current = true
    setEnviando(true)
    setErrorPago('')
    try {
      const pago = { clienteId: cliente.id, prestamoId: credito.id, montoTotal: importe,
        metodoPago: MetodoPago.EFECTIVO, tipoRegistro: modo, notas: notas.trim() || undefined,
        cuotaAdicional: cuotaAdicional || undefined,
        valorCuotaAdicional: valorAdicional,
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

  /* ── Lógica del lote ─────────────────────────────────────────────────── */

  // La cuota del plan que cubre un PAGO dentro del lote. Se recorta al saldo
  // inicial igual que el registro de a uno; si no hay cuota en el listado, el
  // pago cubre el saldo completo.
  const montoCuotaPlan = credito
    ? Math.min(Math.trunc(Number(credito.valorCuota) || 0) || Math.trunc(credito.montoPendiente), Math.trunc(credito.montoPendiente))
    : 0

  // Lo que una fila enviaría de verdad: un PAGO manda la cuota recortada al
  // saldo que quede estimado después de las filas anteriores; un ABONO manda
  // el importe escrito.
  const montoEfectivoFilaEn = (fila: FilaLote, indice: number): number => {
    if (fila.tipo === 'PAGO') {
      const previos = filas.slice(0, indice).reduce((s, f, j) => {
        if (f.tipo === 'PAGO') return s + Math.min(montoCuotaPlan, Math.max(0, saldo - s))
        const v = parseCOPInputToNumber(f.monto)
        return s + (v ?? 0)
      }, 0)
      return Math.min(montoCuotaPlan, Math.max(0, saldo - previos))
    }
    return parseCOPInputToNumber(fila.monto) ?? Number.NaN
  }

  const filaLoteValida = (indice: number): boolean => {
    const fila = filas[indice]
    if (!fila) return false
    const monto = montoEfectivoFilaEn(fila, indice)
    if (!Number.isSafeInteger(monto) || monto < 1) return false
    if (fila.tipo === 'ABONO' && monto < MONTO_MINIMO_ABONO_COP) return false
    return true
  }

  const sumaLote = filas.reduce((s, f, i) => s + (filaLoteValida(i) ? montoEfectivoFilaEn(f, i) : 0), 0)
  const loteValido =
    !!credito && filas.length > 0 && filas.every((_, i) => filaLoteValida(i)) && sumaLote <= saldo + 1

  // El botón dice qué se va a registrar, no «registros»: 2 pagos, 3 abonos,
  // o la mezcla exacta («1 pago y 2 abonos»).
  const etiquetaLote = (() => {
    const pagos = filas.filter((f) => f.tipo === 'PAGO').length
    const abonos = filas.length - pagos
    const partes: string[] = []
    if (pagos > 0) partes.push(`${pagos} ${pagos === 1 ? 'pago' : 'pagos'}`)
    if (abonos > 0) partes.push(`${abonos} ${abonos === 1 ? 'abono' : 'abonos'}`)
    return partes.length > 0 ? `Registrar ${partes.join(' y ')}` : 'Registrar'
  })()

  const activarLote = () => {
    setVarios(true)
    setFilas([nuevaFilaLote(hoyBogota)])
    setErrorLote('')
    setResumenLote(null)
    setResultadosLote({})
    setPasoLote(null)
    llavesLote.current.clear()
  }

  const agregarFilaLote = () => setFilas((prev) => [...prev, nuevaFilaLote(hoyBogota)])
  const quitarFilaLote = (id: string) => setFilas((prev) => (prev.length > 1 ? prev.filter((f) => f.id !== id) : prev))
  const cambiarFilaLote = (id: string, cambios: Partial<FilaLote>) =>
    setFilas((prev) => prev.map((f) => (f.id === id ? { ...f, ...cambios } : f)))

  async function registrarLote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (envio.current) return
    if (!credito) { setErrorLote('Seleccione el crédito del cliente.'); return }
    if (!loteValido) { setErrorLote('Revisa los valores del lote antes de registrar.'); return }
    envio.current = true
    if (enviandoRef) enviandoRef.current = true
    setEnviando(true)
    setErrorLote('')
    setResumenLote(null)
    // Los resultados se acumulan en local además del estado: `setState` no se
    // ve dentro del mismo ciclo, y el resumen necesita el conteo real.
    const resultados: Record<number, 'ok' | 'pendiente'> = { ...resultadosLote }
    let ultimoSaldo: number | undefined
    try {
      for (const [indice, fila] of filas.entries()) {
        if (resultados[indice]) continue
        const montoTotal = montoEfectivoFilaEn(fila, indice)
        setPasoLote(indice)
        const pago = {
          clienteId: cliente.id, prestamoId: credito.id, montoTotal,
          metodoPago: MetodoPago.EFECTIVO, tipoRegistro: fila.tipo,
          notas: notas.trim() || undefined,
          fechaPago: puedeFechar && fila.fecha && fila.fecha !== hoyBogota ? fila.fecha : undefined,
        }
        const firma = JSON.stringify(pago)
        let llave = llavesLote.current.get(fila.id)
        if (!llave || llave.firma !== firma) {
          llave = { firma, llave: crypto.randomUUID() }
          llavesLote.current.set(fila.id, llave)
        }
        const resultado = await pagosService.registrarPago({ ...pago, idempotencyKey: llave.llave })
        if (!resultado.esOffline && !resultado.pago) throw new Error('No se recibió confirmación del pago.')
        if (!resultado.esOffline) ultimoSaldo = resultado.descomposicion?.saldoNuevo
        resultados[indice] = resultado.esOffline ? 'pendiente' : 'ok'
        setResultadosLote({ ...resultados })
      }
      const valores = Object.values(resultados)
      setResumenLote({
        registrados: valores.filter((r) => r === 'ok').length,
        pendientes: valores.filter((r) => r === 'pendiente').length,
        total: sumaLote,
        saldoNuevo: ultimoSaldo,
      })
      onRegistrado?.()
    } catch (error) {
      setResultadosLote({ ...resultados })
      setErrorLote(mensajeDeError(error, 'No se pudo registrar uno de los pagos.', { operacionFinanciera: true }))
      // Lo que ya entró sí cuenta: se refresca el detalle aunque el lote
      // quedó a medias.
      if (Object.values(resultados).includes('ok')) onRegistrado?.()
    } finally {
      envio.current = false
      if (enviandoRef) enviandoRef.current = false
      setEnviando(false)
      setPasoLote(null)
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
      ) : resumenLote ? (
        <div className={cuerpoQueDesplaza}>
          {tarjetaDelCliente}
          <div
            role="status"
            className={cn(
              'space-y-3 rounded-xl border px-4 py-5',
              resumenLote.pendientes > 0 ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50',
            )}
          >
            <p className={cn('flex items-center gap-2 text-sm font-bold', resumenLote.pendientes > 0 ? 'text-amber-800' : 'text-emerald-800')}>
              {resumenLote.pendientes > 0 ? <Clock size={18} aria-hidden /> : <CheckCircle2 size={18} aria-hidden />}
              {resumenLote.registrados} {resumenLote.registrados === 1 ? 'registro enviado' : 'registros enviados'}
              {resumenLote.pendientes > 0 ? ` · ${resumenLote.pendientes} pendiente(s) de sincronización` : ''}
            </p>
            <p className="break-words text-sm text-slate-600">
              {credito?.numeroPrestamo} · Total {formatCurrency(resumenLote.total)}
            </p>
            {typeof resumenLote.saldoNuevo === 'number' && Number.isFinite(resumenLote.saldoNuevo) && (
              <p className="text-sm text-slate-600">
                Saldo restante: <span className="font-bold text-slate-900">{formatCurrency(resumenLote.saldoNuevo)}</span>
              </p>
            )}
            {onCancelar && (
              <button type="button" className={cn(BOTON_SECUNDARIO, 'w-full sm:w-auto')} onClick={onCancelar}>
                Cerrar
              </button>
            )}
          </div>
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
        <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={varios ? registrarLote : registrar}>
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

          {/* Lote: varios pagos/abonos del mismo crédito, cada uno con su
              fecha. Es el caso de la cartera importada, donde la oficina
              reconstruye el historial real del cliente. */}
          <div>
            <button
              type="button"
              onClick={varios ? () => setVarios(false) : activarLote}
              disabled={enviando}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-600 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 disabled:opacity-50 sm:min-h-0 sm:py-1.5"
            >
              {varios ? 'Volver al registro de a uno' : '¿Varios pagos del mismo crédito? Registrar en lote'}
            </button>
          </div>

          {/* Resumen de la operación. Una sola tarjeta, sin repetir bordes ni
              iconos: el saldo pendiente manda y el resto es contexto. */}
          {credito && (
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 bg-slate-50 px-4 py-3">
                <span className="text-sm font-semibold text-slate-600">Saldo pendiente</span>
                {/* Cifra no va aquí: su contenedor `container-type` dentro de
                    un flex se sale del hueco. Fila de ancho completo: un span
                    con tamaño fijo no necesita medir el contenedor. */}
                <span className="text-lg font-black tabular-nums text-primary sm:text-xl">
                  {formatCurrency(Number(credito.montoPendiente))}
                </span>
              </div>
              <dl className="grid grid-cols-1 divide-y divide-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <DatoDeResumen etiqueta="Ruta" valor={credito.rutaNombre || '—'} />
                <DatoDeResumen etiqueta="Destino del efectivo" valor="Caja de Oficina" />
                <DatoDeResumen etiqueta="Método de pago" valor="Efectivo" />
              </dl>
            </div>
          )}

          {!varios ? (
          <>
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

          {/* Cuota adicional: el plan registraba una cuota menos de las que
              el cliente debe (efectivo o artículo). El pago crea la cuota
              siguiente y el dinero cae desde ella, sin tocar el saldo de
              las anteriores. */}
          {(
            <div className="rounded-xl border border-slate-200 px-4 py-3">
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  checked={cuotaAdicional}
                  disabled={enviando}
                  onChange={(e) => { setCuotaAdicional(e.target.checked); setErrorPago('') }}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-800">
                    El pago es por una cuota nueva
                  </span>
                  <span className="mt-0.5 block text-xs font-medium text-slate-500">
                    El plan tiene una cuota menos de las que el cliente debe.
                    {valorCuotaNuevaPorDefecto > 0 &&
                      ` Se creará la siguiente cuota por ${formatCurrency(valorCuotaNuevaPorDefecto)}`}
                    {' '}y este pago se aplicará desde ella, sin tocar el saldo de las anteriores.
                  </span>
                </span>
              </label>
              {cuotaAdicional && (
                <div className="mt-3">
                  <FieldLabel htmlFor={`${idFormulario}-valor-cuota-adicional`}>
                    Valor de la cuota nueva (opcional)
                  </FieldLabel>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400" aria-hidden>$</span>
                    <input
                      id={`${idFormulario}-valor-cuota-adicional`}
                      className={cn(CAMPO, 'pl-8 text-sm font-semibold tabular-nums')}
                      inputMode="numeric"
                      value={valorCuotaAdicional}
                      placeholder={valorCuotaNuevaPorDefecto > 0 ? formatCOPInputValue(String(valorCuotaNuevaPorDefecto)) : '0'}
                      disabled={enviando}
                      onChange={(e) => { setValorCuotaAdicional(formatCOPInputValue(e.target.value)); setErrorPago('') }}
                    />
                  </div>
                  <p className="mt-1.5 text-xs font-medium text-slate-500">
                    Vacío = el valor de la última cuota del plan.
                  </p>
                  {!valorAdicionalValido && (
                    <p role="alert" className="mt-1.5 flex items-center gap-1.5 text-sm font-medium text-rose-700">
                      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden /> El valor de la cuota debe ser un entero positivo.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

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
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden /> El monto no puede exceder {cuotaAdicional ? 'el saldo más la cuota nueva' : 'el saldo pendiente del préstamo'} ({formatCurrency(topeDelPago)}).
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
          </>
          ) : (
          <>
          {/* Lote: una fila por cada pago/abono del historial. Todas van al
              crédito elegido arriba; cada una lleva su tipo, su monto y su
              fecha. Los PAGO mandan la cuota del plan; los ABONO, importe libre. */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Registros a enviar ({filas.length})
              </p>
              <button
                type="button"
                onClick={agregarFilaLote}
                disabled={enviando || !!resumenLote}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 sm:min-h-0"
              >
                <Plus size={14} aria-hidden /> Agregar otro
              </button>
            </div>

            {!credito && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                Elige primero el crédito: todos los registros del lote van a ese mismo crédito.
              </p>
            )}

            {filas.map((fila, indice) => {
              const hecha = resultadosLote[indice]
              const monto = montoEfectivoFilaEn(fila, indice)
              const abonoCorto =
                fila.tipo === 'ABONO' && Number.isSafeInteger(monto) && monto > 0 && monto < MONTO_MINIMO_ABONO_COP
              return (
                <div
                  key={fila.id}
                  className={cn(
                    'rounded-xl border p-3',
                    hecha ? 'border-emerald-200 bg-emerald-50/60' : 'border-slate-200',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <div className="w-28 shrink-0 sm:w-32">
                      <Selector<'PAGO' | 'ABONO'>
                        etiqueta={`Tipo del registro ${indice + 1}`}
                        value={fila.tipo}
                        disabled={enviando || !!hecha}
                        opciones={[
                          { value: 'PAGO', label: 'Pago' },
                          { value: 'ABONO', label: 'Abono' },
                        ]}
                        onChange={(tipo) => cambiarFilaLote(fila.id, { tipo, monto: '' })}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      {fila.tipo === 'PAGO' ? (
                        <p className="flex h-10 items-center rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700">
                          {Number.isFinite(monto) && monto > 0 ? formatCurrency(monto) : '—'}
                          <span className="ml-2 text-[11px] font-medium text-slate-400">cuota del plan</span>
                        </p>
                      ) : (
                        <input
                          aria-label={`Monto del registro ${indice + 1} (COP)`}
                          className={cn(CAMPO, 'pl-8 text-base font-semibold tabular-nums')}
                          inputMode="numeric"
                          placeholder="0"
                          disabled={enviando || !!hecha}
                          value={fila.monto}
                          onChange={(e) => cambiarFilaLote(fila.id, { monto: formatCOPInputValue(e.target.value) })}
                        />
                      )}
                    </div>
                    {filas.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Quitar registro ${indice + 1}`}
                        disabled={enviando || !!hecha}
                        onClick={() => quitarFilaLote(fila.id)}
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 sm:min-h-0 sm:min-w-0"
                      >
                        <Trash2 size={16} aria-hidden />
                      </button>
                    )}
                  </div>
                  {fila.tipo === 'ABONO' && (
                    <p className={cn('mt-1.5 text-xs font-bold', abonoCorto ? 'text-rose-700' : 'text-slate-500')}>
                      Mínimo permitido: {formatCurrency(MONTO_MINIMO_ABONO_COP)}
                    </p>
                  )}
                  {puedeFechar && (
                    <div className="mt-2">
                      <CampoFecha
                        etiqueta={`Fecha del registro ${indice + 1}`}
                        className={cn(CAMPO, 'font-semibold')}
                        value={fila.fecha}
                        max={hoyBogota}
                        disabled={enviando || !!hecha}
                        onChange={(valor) => cambiarFilaLote(fila.id, { fecha: valor })}
                      />
                    </div>
                  )}
                  {hecha && (
                    <p className="mt-1.5 text-xs font-bold text-emerald-700">
                      {hecha === 'ok' ? 'Registrado' : 'Pendiente de sincronización'}
                    </p>
                  )}
                </div>
              )
            })}

            {/* La nota es una sola para todo el lote: suele contar lo mismo
                («pago según tarjeta»). */}
            <div>
              <FieldLabel htmlFor={`${idFormulario}-nota-lote`}>Nota del lote (opcional, se repite en cada registro)</FieldLabel>
              <textarea
                id={`${idFormulario}-nota-lote`}
                className={cn(CAMPO, 'resize-none')}
                rows={2}
                value={notas}
                disabled={enviando}
                placeholder="Observación que aplica a todos los registros (opcional)"
                onChange={(e) => setNotas(e.target.value)}
              />
            </div>

            <div className="flex items-baseline justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3">
              <span className="text-sm font-semibold text-slate-600">Total del lote</span>
              <span className="text-lg font-black tabular-nums text-primary sm:text-xl">
                {formatCurrency(Number.isFinite(sumaLote) ? sumaLote : 0)}
              </span>
            </div>
            {credito && sumaLote > saldo + 1 && (
              <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                El total del lote supera el saldo pendiente del crédito ({formatCurrency(saldo)}).
              </p>
            )}
            {pasoLote !== null && !resumenLote && (
              <p role="status" className="flex items-center gap-2 text-sm font-medium text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Enviando registro {pasoLote + 1} de {filas.length}…
              </p>
            )}
            {errorLote && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>
                  {errorLote}
                  {Object.values(resultadosLote).includes('ok') &&
                    ' Los registros ya marcados como registrados quedaron guardados; corrige y reintenta desde el que falló.'}
                </span>
              </p>
            )}
          </div>
          </>
          )}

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
            <button
              type="submit"
              className={BOTON_PRINCIPAL}
              disabled={enviando || (varios ? !loteValido || !!resumenLote : !montoValido)}
            >
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Banknote size={18} aria-hidden />}
              {enviando
                ? 'Registrando…'
                : varios
                  ? resumenLote
                    ? 'Lote registrado'
                    : etiquetaLote
                  : modo === 'ABONO' ? 'Registrar abono en efectivo' : 'Registrar pago en efectivo'}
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
