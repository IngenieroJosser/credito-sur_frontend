'use client'

import { mensajeDeError } from '@/lib/mensaje-de-error'
/**
 * ============================================================================
 * PagoDetalleModal
 * ============================================================================
 * Modal dedicado para mostrar el detalle completo de un pago registrado.
 * Se activa desde NotificacionDetalleModal cuando la notificación es de
 * entidad='PAGO' (transferencia o efectivo).
 *
 * Paleta de colores del sistema:
 *  - Fondo principal:  blanco / bg-slate-50
 *  - Bordes:           border-slate-100 / border-slate-200
 *  - Texto principal:  text-slate-900 (negro intenso)
 *  - Etiquetas:        text-[10px] text-slate-400 uppercase font-black
 *  - Acento positivo:  emerald (capital, saldo pagado)
 *  - Acento advertencia: amber (interés)
 *  - Acento mora:      rose
 *  - Acento info:      blue-600 (etiquetas destacadas)
 *  - Header/footer:    bg-white con border-b / border-t border-slate-100
 *  - Botón primario:   bg-slate-900 text-white
 * ============================================================================
 */

import React, { useEffect, useId, useRef, useState } from 'react'
import {
  X,
  CheckCircle2,
  FileImage,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  Hash,
  Calendar,
  ReceiptText,
  Banknote,
  ArrowRight,
  Info,
  User,
  CreditCard,
  TrendingDown,
  TrendingUp,
  Undo2,
} from 'lucide-react'
import { Portal } from '@/components/dashboards/shared/CobradorElements'
import { formatCurrency, resolveMediaUrl } from '@/lib/utils'
import { pagosService, Pago, type ArchivoMultimediaPago, type DetallePago } from '@/services/pagos-service'
import { Skeleton, SkeletonTexto } from '@/components/ui/Skeleton'
import Tooltip from '@/components/ui/Tooltip'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import TipoCreditoIndicador from '@/components/creditos/TipoCreditoIndicador'
import { resolverTipoCreditoDeEntidad } from '@/lib/creditos/tipo-credito'
import { formatFechaBogota, formatFechaHumanaBogota } from '@/lib/format-date'
import Cifra from '@/components/ui/Cifra'
import CampoFecha from '@/components/ui/CampoFecha'

// ─── Tipos ────────────────────────────────────────────────────────────────────

export interface PagoDetalleModalProps {
  isOpen: boolean
  onClose: () => void
  onRevertido?: () => void
  /** Solo Admin/Superadmin: habilita la corrección administrativa de la fecha del pago. */
  puedeCorregirFecha?: boolean
  /** Se llama tras corregir la fecha para que el padre recargue sus datos. */
  onCorregido?: () => void
  /** metadata de la notificación de pago */
  metadata: {
    pagoId?: string
    numeroPago?: string
    numeroPrestamo?: string
    prestamoId?: string
    metodoPago?: string
    numeroReferencia?: string | null
    tieneComprobante?: boolean
    cliente?: string
    clienteId?: string
    clienteDni?: string | null
    monto?: number
    capitalRecuperado?: number
    interesRecuperado?: number
    saldoNuevo?: number
    saldoAnterior?: number
    prestamoQuedaPagado?: boolean
    cuotasAfectadas?: number
    /** Los comprobantes del pago; el mismo tipo que declara `pagos-service`. */
    archivos?: ArchivoMultimediaPago[]
    fechaOperativaRuta?: string | null
    origenGestion?: string | null
    notaAdministrativa?: string | null
    notas?: string | null
  }
}

// ─── Helpers internos ─────────────────────────────────────────────────────────

/** Fila de dato clave-valor con el estilo del sistema */
const DataFila = ({
  label,
  value,
  bold,
}: {
  label: string
  value: React.ReactNode
  bold?: boolean
}) => (
  <div className="flex justify-between items-center py-2.5 border-b border-slate-100 last:border-0">
    <span className="text-[10px] text-slate-400 uppercase font-black tracking-wide shrink-0 mr-3">
      {label}
    </span>
    <span
      className={`text-sm text-right ${bold ? 'font-black text-slate-900' : 'font-bold text-slate-700'}`}
    >
      {value}
    </span>
  </div>
)

/** Pequeño badge de método de pago */
const MetodoBadge = ({ metodo }: { metodo: string }) => {
  const esTransferencia = metodo === 'TRANSFERENCIA'
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest border ${
        esTransferencia
          ? 'bg-blue-50 text-blue-700 border-blue-200'
          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
      }`}
    >
      {esTransferencia ? <Banknote className="h-3 w-3" /> : <ReceiptText className="h-3 w-3" />}
      {esTransferencia ? 'Transferencia' : 'Efectivo'}
    </span>
  )
}

// ─── Componente principal ─────────────────────────────────────────────────────

function montoProrrateado(tieneDesglose: boolean, crudo: number, ratio: number, total: number): number {
  if (tieneDesglose) return crudo
  return ratio > 0 ? total * ratio : 0
}

function cuotaLabel(det: DetallePago, fallbackIndex: number): string {
  // Solo `cuota.numeroCuota`: `numeroCuota` y `cuotaNumero` al nivel del detalle no
  // son columnas de `DetallePago` (schema.prisma:455), y `cuota.numero` tampoco
  // existe en `Cuota`. De los cuatro eslabones, resolvia uno.
  const n = det?.cuota?.numeroCuota
  if (typeof n === 'number' && Number.isFinite(n)) return `Cuota ${n}`
  return `Cuota ${fallbackIndex + 1}`
}

function SeccionCuotasAfectadas({ detalles, totalAplicado, capitalTotal, interesTotal, moraTotal }: Readonly<{
  detalles: DetallePago[]
  totalAplicado: number
  capitalTotal: number
  interesTotal: number
  moraTotal: number
}>) {
  return (
    <div className="bg-white rounded-2xl border border-slate-100 p-5">
      <div className="flex items-center gap-2 mb-3 pb-2 border-b border-slate-100">
        <CreditCard className="h-4 w-4 text-slate-400" />
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
          Cuotas Afectadas ({detalles.length})
        </p>
      </div>
      <div className="space-y-2">
        {detalles.map((det, idx) => {
          const detMonto = Number(det?.monto || 0)
          const detCapitalRaw = Number(det?.montoCapital || 0)
          const detInteresRaw = Number(det?.montoInteres || 0)
          const detMoraRaw = Number(det?.montoInteresMora || 0)
          const detTieneDesglose = detCapitalRaw + detInteresRaw + detMoraRaw > 0
          const ratio = totalAplicado > 0 ? detMonto / totalAplicado : 0
          const detCapitalUI = montoProrrateado(detTieneDesglose, detCapitalRaw, ratio, capitalTotal)
          const detInteresUI = montoProrrateado(detTieneDesglose, detInteresRaw, ratio, interesTotal)
          const detMoraUI = montoProrrateado(detTieneDesglose, detMoraRaw, ratio, moraTotal)
          return (
            <div
              key={det.id || idx}
              className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-xs"
            >
              <span className="font-black text-slate-700">
                {cuotaLabel(det, idx)}
              </span>
              <div className="flex gap-4">
                <div className="text-right">
                  <p className="text-[9px] text-slate-400">Capital</p>
                  <p className="font-bold text-emerald-600">
                    {formatCurrency(detCapitalUI)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[9px] text-slate-400">Interés</p>
                  <p className="font-bold text-amber-500">
                    {formatCurrency(detInteresUI)}
                  </p>
                </div>
                {detMoraUI > 0 && (
                  <div className="text-right">
                    <p className="text-[9px] text-slate-400">Mora</p>
                    <p className="font-bold text-rose-500">
                      {formatCurrency(detMoraUI)}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function SeccionComprobantes({ cargando, comprobantes, tieneComprobante, onExpandir }: Readonly<{
  cargando: boolean
  comprobantes: ArchivoMultimediaPago[]
  tieneComprobante?: boolean
  onExpandir: (url: string) => void
}>) {
  return (
    <div className="bg-white rounded-2xl border border-slate-100 p-5">
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <FileImage className="h-4 w-4 text-slate-400" />
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
            Comprobante
          </p>
        </div>
        {cargando && <RefreshCw className="h-3.5 w-3.5 text-slate-300 animate-spin" />}
      </div>

      {/* Esperando carga */}
      {cargando && <SkeletonTexto lineas={3} className="py-4" />}

      {/* Sin comprobante */}
      {!cargando && comprobantes.length === 0 && (
        <div className="text-center py-6">
          <FileImage className="h-10 w-10 text-slate-200 mx-auto mb-2" />
          <p className="text-xs text-slate-400 font-medium">
            {tieneComprobante
              ? 'El comprobante aún se está procesando'
              : 'No se adjuntó comprobante para este pago'}
          </p>
        </div>
      )}

      {/* Comprobante(s) */}
      {comprobantes.length > 0 && (
        <div className="space-y-3">
          {comprobantes.map((archivo, idx) => {
            const url = archivo.url || archivo.ruta || ''
            const fullUrl = resolveMediaUrl(url)
            const mime = (archivo.tipoArchivo || '').toLowerCase()
            const ext = (fullUrl.split('.').pop() || '').toLowerCase()
            const isImage =
              mime.startsWith('image/') || /(jpg|jpeg|png|gif|webp)$/i.test(ext)

            return (
              <div
                key={archivo.id || idx}
                className="rounded-2xl border border-slate-100 overflow-hidden bg-slate-50"
              >
                {/* Cabecera */}
                <div className="px-4 py-2.5 flex items-center justify-between bg-white border-b border-slate-100">
                  <span className="text-[10px] font-black text-slate-700 uppercase tracking-wide">
                    {archivo.nombreOriginal || 'Comprobante'}
                  </span>
                  <a
                    href={fullUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 text-[10px] font-bold text-blue-500 hover:text-blue-700 transition-colors"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Abrir
                  </a>
                </div>

                {/* Vista previa imagen */}
                {isImage && (
                  <button
                    onClick={() => onExpandir(fullUrl)}
                    className="w-full"
                  >
                    <img
                      src={fullUrl}
                      alt={archivo.nombreOriginal || 'Comprobante'}
                      className="w-full max-h-72 object-contain bg-slate-100 hover:opacity-90 transition-opacity cursor-zoom-in"
                    />
                  </button>
                )}

                {/* Archivo genérico (si no es imagen, se muestra link) */}
                {!isImage && (
                  <div className="p-6 flex flex-col items-center gap-3">
                    <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center border border-slate-200">
                      <FileImage className="h-7 w-7 text-slate-400" />
                    </div>
                    <p className="text-xs text-slate-500 font-medium text-center break-all">
                      {archivo.nombreOriginal || 'Archivo adjunto'}
                    </p>
                    <a
                      href={fullUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-5 py-2 rounded-xl bg-accion text-white text-[11px] font-black uppercase tracking-widest hover:bg-accion-fuerte transition-colors"
                    >
                      Descargar / Ver
                    </a>
                  </div>
                )}

                {/* Metadata del archivo */}
                <div className="px-4 py-2 border-t border-slate-100 flex justify-between text-[10px] text-slate-400">
                  <span>
                    {archivo.tamanoBytes > 0
                      ? `${(archivo.tamanoBytes / 1024).toFixed(0)} KB`
                      : ''}
                  </span>
                  <span>
                    {new Date(archivo.creadoEn).toLocaleString('es-CO', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function FormularioReversion({ numeroPago, monto, formularioId, motivo, onMotivoChange, error, guardando, onSubmit, onCancelar, campoRef }: Readonly<{
  numeroPago: string
  monto: number
  formularioId: string
  motivo: string
  onMotivoChange: (valor: string) => void
  error: string | null
  guardando: boolean
  onSubmit: (evento: React.FormEvent) => void
  onCancelar: () => void
  campoRef: React.RefObject<HTMLTextAreaElement | null>
}>) {
  return (
    <form id={formularioId} onSubmit={onSubmit} className="space-y-3 rounded-lg bg-rose-50 p-4">
      <h4 className="font-semibold text-rose-950">Reversar {numeroPago}</h4>
      <p className="text-sm text-rose-900">Se descontarán {formatCurrency(monto)} de la caja que recibió el pago. El registro original se conserva.</p>
      <label htmlFor={`${formularioId}-motivo`} className="block text-sm font-semibold text-slate-900">
        Motivo de la reversión <span aria-hidden="true">*</span>
      </label>
      <textarea id={`${formularioId}-motivo`} ref={campoRef} value={motivo} onChange={e => onMotivoChange(e.target.value)}
        required maxLength={500} rows={3} disabled={guardando}
        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 font-normal" />
      {error && <p role="alert" className="text-sm text-rose-900">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={guardando} onClick={onCancelar} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold">Cancelar</button>
        <button type="submit" disabled={guardando || !motivo.trim()}
          className="rounded-lg bg-critica px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {guardando ? 'Reversando…' : 'Confirmar reversión'}
        </button>
      </div>
    </form>
  )
}

function FormularioFecha({ formularioId, numeroPago, nuevaFecha, onNuevaFecha, motivoFecha, onMotivoFecha, error, guardando, onSubmit, onCancelar }: Readonly<{
  formularioId: string
  numeroPago: string
  nuevaFecha: string
  onNuevaFecha: (valor: string) => void
  motivoFecha: string
  onMotivoFecha: (valor: string) => void
  error: string | null
  guardando: boolean
  onSubmit: (evento: React.FormEvent) => void
  onCancelar: () => void
}>) {
  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg bg-blue-50 p-4">
      <h4 className="font-semibold text-blue-950">Corregir fecha de {numeroPago}</h4>
      <p className="text-sm text-blue-900">
          Actualiza la fecha del pago, del movimiento y del asiento asociados. No cambia los importes ni el saldo de caja.
      </p>
      <div>
        <label htmlFor={`${formularioId}-fecha`} className="block text-sm font-semibold text-slate-900">
          Nueva fecha del pago <span aria-hidden="true">*</span>
        </label>
        <div className="mt-1">
          <CampoFecha id={`${formularioId}-fecha`} value={nuevaFecha}
            onChange={onNuevaFecha} required disabled={guardando}
            max={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })} />
        </div>
      </div>
      <label htmlFor={`${formularioId}-motivo-fecha`} className="block text-sm font-semibold text-slate-900">
        Motivo de la corrección <span aria-hidden="true">*</span>
      </label>
      <textarea id={`${formularioId}-motivo-fecha`} value={motivoFecha} onChange={e => onMotivoFecha(e.target.value)}
        required minLength={10} maxLength={500} rows={3} disabled={guardando}
        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 font-normal" />
      {error && <p role="alert" className="text-sm text-rose-900">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={guardando} onClick={onCancelar} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold">Cancelar</button>
        <button type="submit" disabled={guardando || !nuevaFecha || motivoFecha.trim().length < 10}
          className="rounded-lg bg-accion px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {guardando ? 'Guardando…' : 'Confirmar fecha'}
        </button>
      </div>
    </form>
  )
}

type MetadataPago = PagoDetalleModalProps['metadata']

interface ResumenPago {
  detallesAfectados: DetallePago[]
  computedMontoAplicado: number
  computedMora: number
  capitalRec: number
  interesRec: number
  cuotasAfectadas: number
  monto: number
  saldoActual: number | null
  reversion: Pago['reversion']
  mostrarSaldosDelPago: boolean
  quedoPagado: boolean
  metodoPago: string
  esTransferencia: boolean
  numeroPago: string
  numeroPrestamo: string
  tipoCredito: ReturnType<typeof resolverTipoCreditoDeEntidad>
  clienteNombre: string
  clienteDni: string
  cobrador: string
  registradoPor: string | null
  registradoPorDistinto: boolean
  fechaPago: string
  esRegularizado: boolean
  esPagoOficina: boolean
  notaRegularizacion: string
  fechaOperativaLabel: string
  comprobantes: ArchivoMultimediaPago[]
}

// ── Datos combinados: API primero, metadata como fallback ─────────────────
function resumirPago(pago: Pago | null, metadata: MetadataPago): ResumenPago {
  const detallesAfectados = (pago?.detalles ?? []).filter((d) => {
    const capital = Number(d?.montoCapital || 0)
    const interes = Number(d?.montoInteres || 0)
    const mora = Number(d?.montoInteresMora || 0)
    const monto = Number(d?.monto || 0)
    return capital + interes + mora > 0 || monto > 0
  })

  const computedCapital = detallesAfectados.reduce(
    (s: number, d) => s + Number(d.montoCapital || 0),
    0,
  )
  const computedInteres = detallesAfectados.reduce(
    (s: number, d) => s + Number(d.montoInteres || 0),
    0,
  )
  const computedMora = detallesAfectados.reduce(
    (s: number, d) => s + Number(d.montoInteresMora || 0),
    0,
  )
  const computedCuotasAfectadas = detallesAfectados.length

  const computedMontoAplicado = detallesAfectados.reduce(
    (s: number, d) => s + Number(d.monto || 0),
    0,
  )

  const monto = (() => {
    const apiTotal = Number(pago?.montoTotal ?? 0)
    if (Number.isFinite(apiTotal) && apiTotal > 0) return apiTotal
    const sumDetalles =
      Number(computedCapital || 0) + Number(computedInteres || 0) + Number(computedMora || 0)
    if (Number.isFinite(sumDetalles) && sumDetalles > 0) return sumDetalles
    const meta = Number(metadata?.monto ?? 0)
    return Number.isFinite(meta) ? meta : 0
  })()

  const saldoActual =
    pago?.prestamo?.saldoPendiente != null ? Number(pago.prestamo.saldoPendiente) : null
  const reversion = pago?.reversion
  const mostrarSaldosDelPago = !reversion && metadata.saldoAnterior != null && metadata.saldoNuevo != null

  const capitalRec =
    metadata.capitalRecuperado != null ? metadata.capitalRecuperado : computedCapital
  const interesRec =
    metadata.interesRecuperado != null ? metadata.interesRecuperado : computedInteres
  const cuotasAfectadas =
    metadata.cuotasAfectadas != null ? metadata.cuotasAfectadas : computedCuotasAfectadas
  const quedoPagado = !reversion && metadata.prestamoQuedaPagado === true
  const metodoPago = pago?.metodoPago ?? metadata.metodoPago ?? 'EFECTIVO'
  const esTransferencia = metodoPago === 'TRANSFERENCIA'
  const numeroPago = pago?.numeroPago ?? metadata.numeroPago ?? '—'
  const numeroPrestamo = pago?.prestamo?.numeroPrestamo ?? metadata.numeroPrestamo ?? '—'

  // A que credito fue el pago. Un cliente con un prestamo Y un credito de articulo
  // recibia dos recibos identicos salvo por el numero, y habia que buscarlo aparte
  // para saber cual era cual.
  //
  // Se mira el tipo del prestamo y, si no viene, el prefijo del numero: los creditos
  // de articulo se numeran `ART-` y los de dinero `PRES-`.
  const tipoCredito = resolverTipoCreditoDeEntidad({
    ...pago?.prestamo,
    numeroPrestamo,
  })
  const clienteNombre = pago?.cliente
    ? `${pago.cliente.nombres} ${pago.cliente.apellidos}`
    : (metadata.cliente ?? '—')
  const clienteDni = pago?.cliente?.dni ?? metadata.clienteDni ?? '—'
  const cobrador = pago?.cobrador ? `${pago.cobrador.nombres} ${pago.cobrador.apellidos}` : '—'
  // Quien lo digito de verdad (oficina, coordinador, supervisor o el propio
  // cobrador). `cobrador` solo dice a quien se le abona el recaudo.
  const registradoPor = pago?.registradoPor
    ? `${pago.registradoPor.nombres} ${pago.registradoPor.apellidos}`
    : null
  const registradoPorDistinto =
    registradoPor !== null && registradoPor !== cobrador
  const fechaPago = pago?.fechaPago ? formatFechaHumanaBogota(pago.fechaPago) : '—'
  const origenGestion = String(pago?.origenGestion ?? metadata.origenGestion ?? '').toUpperCase()
  const fechaOperativaRuta = pago?.fechaOperativaRuta ?? metadata.fechaOperativaRuta ?? null
  const esRegularizado = origenGestion === 'CIERRE_PENDIENTE'
  // Pago recibido en la sede: `cobradorId` es el cobrador de la RUTA (así lo
  // exige el recaudo y la meta), pero quien lo digitó fue oficina. Sin esta
  // marca el modal insinuaba que lo había cobrado el cobrador en la calle.
  const esPagoOficina = origenGestion === 'OFICINA'
  const notaRegularizacion = pago?.notas ?? metadata.notaAdministrativa ?? metadata.notas ?? ''

  const fechaOperativaLabel = fechaOperativaRuta
    ? formatFechaBogota(`${fechaOperativaRuta}T00:00:00-05:00`, {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : '—'

  const comprobantes = (pago?.archivos ?? metadata.archivos ?? []).filter(
    (a) => a.tipoContenido === 'COMPROBANTE_TRANSFERENCIA',
  )

  return {
    detallesAfectados,
    computedMontoAplicado,
    computedMora,
    capitalRec,
    interesRec,
    cuotasAfectadas,
    monto,
    saldoActual,
    reversion,
    mostrarSaldosDelPago,
    quedoPagado,
    metodoPago,
    esTransferencia,
    numeroPago,
    numeroPrestamo,
    tipoCredito,
    clienteNombre,
    clienteDni,
    cobrador,
    registradoPor,
    registradoPorDistinto,
    fechaPago,
    esRegularizado,
    esPagoOficina,
    notaRegularizacion,
    fechaOperativaLabel,
    comprobantes,
  }
}

function SeccionMontos({ monto, metodoPago, reversion, revertidoPor, esRegularizado, fechaOperativaLabel, notaRegularizacion,
  mostrarSaldosDelPago, saldoAnterior, saldoNuevo, saldoActual, quedoPagado, capitalRec, interesRec, cuotasAfectadas }: Readonly<{
  monto: number
  metodoPago: string
  reversion: Pago['reversion']
  revertidoPor: Pago['revertidoPor']
  esRegularizado: boolean
  fechaOperativaLabel: string
  notaRegularizacion: string
  mostrarSaldosDelPago: boolean
  saldoAnterior: number | undefined
  saldoNuevo: number | undefined
  saldoActual: number | null
  quedoPagado: boolean
  capitalRec: number
  interesRec: number
  cuotasAfectadas: number
}>) {
  return (
    <>
      {/* ── 1. Monto principal ──────────────────────────────────────────── */}
      <div className="bg-slate-50 rounded-2xl border border-slate-100 p-5">
        <div className="flex items-start justify-between mb-1">
          <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
            {reversion ? 'Monto original' : 'Monto pagado'}
          </label>
          <MetodoBadge metodo={metodoPago} />
        </div>
        <Cifra
          valor={monto}
          tamano="enorme"
          className="font-black text-slate-900 mb-3"
        />

        {quedoPagado && (
          <div className="shrink-0 flex items-center gap-2 p-3 bg-emerald-50 rounded-xl border border-emerald-100">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <p className="text-[11px] font-black text-emerald-700 uppercase tracking-wide">
              ¡Préstamo saldado completamente!
            </p>
          </div>
        )}
      </div>

      {reversion && (
        <output className="block rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p className="font-semibold">Pago revertido</p>
          <p className="mt-1">{formatFechaHumanaBogota(reversion.revertidoEn)}</p>
          {revertidoPor && (
            <p className="mt-1 font-semibold">
              Revertido por: {revertidoPor.nombres} {revertidoPor.apellidos}
            </p>
          )}
          {reversion.motivo && <p className="mt-1 break-words">{reversion.motivo}</p>}
        </output>
      )}

      {esRegularizado && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-start gap-3">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">
                Pago regularizado
              </p>
              <p className="mt-1 text-xs font-bold leading-relaxed text-amber-800">
                El dinero entra contablemente en la fecha real del pago, pero se asocia
                operativamente a la jornada {fechaOperativaLabel}.
              </p>
              {notaRegularizacion && (
                <p className="mt-2 rounded-xl border border-amber-200 bg-white/70 p-2 text-[11px] font-semibold text-amber-900">
                  {notaRegularizacion}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── 2. Descomposición capital / interés / saldo ─────────────────── */}
      <div className="bg-white rounded-2xl border border-slate-100 p-5">
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-100">
          <TrendingDown className="h-4 w-4 text-slate-400" />
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
            Descomposición del Pago
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-3">
          {/* Capital */}
          <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 min-w-0">
            <p className="text-[9px] text-slate-400 font-black uppercase mb-1">Capital</p>
            <Cifra valor={Number(capitalRec)} tamano="grande" className="font-black text-emerald-600" />
          </div>
          {/* Interés */}
          <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 min-w-0">
            <p className="text-[9px] text-slate-400 font-black uppercase mb-1">Interés</p>
            <Cifra valor={Number(interesRec)} tamano="grande" className="font-black text-amber-500" />
          </div>
        </div>

        {mostrarSaldosDelPago ? <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
          <p className="text-[9px] text-slate-400 font-black uppercase mb-2">
            Saldo del Préstamo
          </p>
          <div className="flex items-center gap-2 justify-between">
            <div className="text-center">
              <p className="text-[9px] text-slate-400 font-bold mb-0.5">Anterior</p>
              <p className="text-base font-black text-slate-600">
                {formatCurrency(saldoAnterior!)}
              </p>
            </div>
            <ArrowRight
              className={`h-4 w-4 shrink-0 ${quedoPagado ? 'text-emerald-500' : 'text-slate-300'}`}
            />
            <div className="text-center">
              <p className="text-[9px] text-slate-400 font-bold mb-0.5">Nuevo</p>
              <p
                className={`text-base font-black ${quedoPagado ? 'text-emerald-600' : 'text-slate-900'}`}
              >
                {formatCurrency(saldoNuevo!)}
              </p>
            </div>
          </div>
        </div> : saldoActual != null && Number.isFinite(saldoActual) && (
          <div className="bg-slate-50 rounded-lg p-3">
            <p className="text-xs font-semibold text-slate-600">Saldo actual del crédito</p>
            <p className="mt-1 text-base font-bold text-slate-900">{formatCurrency(saldoActual)}</p>
          </div>
        )}

        {cuotasAfectadas > 0 && (
          <div className="flex items-center gap-2 mt-3 px-3 py-2 bg-slate-50 rounded-xl border border-slate-100">
            <Info className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <p className="text-[11px] text-slate-600 font-medium">
              {reversion ? 'Aplicación original: ' : 'Aplicado a '}<strong>{cuotasAfectadas}</strong> cuota
              {cuotasAfectadas > 1 ? 's' : ''}
            </p>
          </div>
        )}
      </div>

      {/* ── 3. Ganancia / Utilidad ──────────────────────────────────────── */}
      {!reversion && interesRec > 0 && (
        <div className="bg-gradient-to-br from-emerald-50 to-green-50 rounded-2xl border border-emerald-100 p-5">
          <div className="flex items-center gap-2 mb-3 pb-2 border-b border-emerald-100">
            <TrendingUp className="h-4 w-4 text-emerald-600" />
            <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700">
              Ganancia / Utilidad
            </p>
          </div>
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-[10px] text-emerald-600 font-bold uppercase mb-1">
                Interés Recaudado
              </p>
              <Cifra
                valor={interesRec}
                tamano="enorme"
                className="font-black text-emerald-700"
              />
              <p className="text-[10px] text-emerald-500 font-medium mt-1">
                {capitalRec > 0
                  ? `${((interesRec / (capitalRec + interesRec)) * 100).toFixed(1)}% del pago total`
                  : ''}
              </p>
            </div>
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 border border-emerald-200 flex items-center justify-center">
              <TrendingUp className="h-7 w-7 text-emerald-600" />
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default function PagoDetalleModal({ isOpen, onClose, onRevertido, puedeCorregirFecha, onCorregido, metadata }: Readonly<PagoDetalleModalProps>) {
  const [pago, setPago] = useState<Pago | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [imgExpanded, setImgExpanded] = useState(false)
  const [expandedUrl, setExpandedUrl] = useState('')
  const [mostrarReversion, setMostrarReversion] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [errorReversion, setErrorReversion] = useState<string | null>(null)
  const [mostrarFecha, setMostrarFecha] = useState(false)
  const [nuevaFecha, setNuevaFecha] = useState('')
  const [motivoFecha, setMotivoFecha] = useState('')
  const [errorFecha, setErrorFecha] = useState<string | null>(null)
  const enviando = useRef(false)
  const campoMotivo = useRef<HTMLTextAreaElement>(null)
  const botonReversion = useRef<HTMLButtonElement>(null)
  const tituloId = useId()
  const formularioId = useId()
  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  const { contenedorRef, propsDialogo } = useModalDialog<HTMLDivElement>({
    abierto: isOpen,
    onClose: () => handleClose(),
  })

  // ── Cargar detalle completo del pago ──────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return
    const id = metadata?.pagoId
    if (!id) return

    let vigente = true
    setPago(null)
    setMostrarReversion(false)
    setMotivo('')
    setErrorReversion(null)
    setMostrarFecha(false)
    setNuevaFecha('')
    setMotivoFecha('')
    setErrorFecha(null)
    setLoading(true)
    setError(null)
    pagosService
      .obtenerPagoPorId(id)
      .then((data) => { if (vigente) setPago(data) })
      .catch((err) => { if (vigente) setError(mensajeDeError(err, 'No se pudo cargar el pago')) })
      .finally(() => { if (vigente) setLoading(false) })
    return () => { vigente = false }
  }, [isOpen, metadata?.pagoId])

  useEffect(() => {
    if (mostrarReversion) campoMotivo.current?.focus()
  }, [mostrarReversion])

  const handleClose = () => {
    if (enviando.current) return
    setPago(null)
    setError(null)
    setImgExpanded(false)
    onClose()
  }

  async function confirmarReversion(evento: React.FormEvent) {
    evento.preventDefault()
    const razon = motivo.trim()
    if (!pago || pago.reversion || !onRevertido || !razon || enviando.current) return
    enviando.current = true
    setGuardando(true)
    setErrorReversion(null)
    try {
      const resultado = await pagosService.reversarPago(pago.id, razon)
      setPago({
        ...pago,
        reversion: { revertidoEn: resultado.revertidoEn, monto: resultado.montoReversado, motivo: razon },
        ...(pago.prestamo && { prestamo: { ...pago.prestamo, saldoPendiente: resultado.saldoPrestamo } }),
      })
      setMostrarReversion(false)
      onRevertido()
    } catch (err) {
      setErrorReversion(mensajeDeError(err, 'No se pudo reversar el pago.', { operacionFinanciera: true }))
    } finally {
      enviando.current = false
      setGuardando(false)
    }
  }

  async function confirmarFecha(evento: React.FormEvent) {
    evento.preventDefault()
    const razon = motivoFecha.trim()
    if (!pago || pago.reversion || !nuevaFecha || !razon || enviando.current) return
    enviando.current = true
    setGuardando(true)
    setErrorFecha(null)
    try {
      const resultado = await pagosService.corregirFechaPago(pago.id, nuevaFecha, razon)
      setPago({ ...pago, fechaPago: resultado.fechaPago })
      setMostrarFecha(false)
      onCorregido?.()
    } catch (err) {
      setErrorFecha(mensajeDeError(err, 'No se pudo corregir la fecha del pago.', { operacionFinanciera: true }))
    } finally {
      enviando.current = false
      setGuardando(false)
    }
  }

  if (!isOpen) return null

  const {
    detallesAfectados, computedMontoAplicado, computedMora, capitalRec, interesRec,
    cuotasAfectadas, monto, saldoActual, reversion, mostrarSaldosDelPago, quedoPagado,
    metodoPago, esTransferencia, numeroPago, numeroPrestamo, tipoCredito, clienteNombre,
    clienteDni, cobrador, registradoPor, registradoPorDistinto, fechaPago,
    esRegularizado, esPagoOficina, notaRegularizacion, fechaOperativaLabel, comprobantes,
  } = resumirPago(pago, metadata)

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <Portal>
      {/* Backdrop — mismo estilo que NotificacionDetalleModal */}
      <div
        className="fixed inset-0 capa-modal flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={(e) => {
          if (e.target === e.currentTarget) handleClose()
        }}
      >
        {/* Panel — mismo estilo border-radius que el resto del sistema */}
        <div
          ref={contenedorRef}
          {...propsDialogo}
          aria-labelledby={tituloId}
          className="bg-white shadow-2xl w-full flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 border border-slate-100 h-[100dvh] sm:h-auto sm:max-h-[90vh] rounded-none sm:rounded-[2.5rem] sm:max-w-lg"
        >
          {/* ── Header ──────────────────────────────────────────────────────── */}
          <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-white sticky top-0 z-10">
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-xl border shadow-sm ${
                  esTransferencia
                    ? 'bg-blue-50 text-blue-600 border-blue-100'
                    : 'bg-emerald-50 text-emerald-600 border-emerald-100'
                }`}
              >
                {esTransferencia ? (
                  <Banknote className="h-5 w-5" />
                ) : (
                  <ReceiptText className="h-5 w-5" />
                )}
              </div>
              <div className="min-w-0">
                <h3 id={tituloId} className="text-sm font-black text-slate-900 uppercase tracking-tight leading-tight">
                  Detalle del Pago
                </h3>
                <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1 mt-0.5">
                  <Hash className="h-3 w-3" />
                  {numeroPago} · {numeroPrestamo}
                </div>
              </div>
            </div>
            <Tooltip texto="Cerrar">
              <button
                onClick={handleClose}
                disabled={guardando}
                className="shrink-0 p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-400"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </Tooltip>
          </div>

          {/* ── Contenido scrollable ─────────────────────────────────────────── */}
          <div className="p-6 space-y-5 overflow-y-auto flex-1 custom-scrollbar">
            {/* Spinner de carga */}
            {loading && (
              <div className="space-y-4 py-2" aria-busy="true">
                <span className="sr-only">Cargando detalle del pago…</span>
                <div className="grid grid-cols-2 gap-3">
                  <Skeleton className="h-16 rounded-2xl" />
                  <Skeleton className="h-16 rounded-2xl" />
                </div>
                <SkeletonTexto lineas={3} />
              </div>
            )}

            {/* Error no fatal (se siguen mostrando datos de la metadata) */}
            {error && !loading && (
              <div className="shrink-0 flex items-start gap-3 p-4 bg-amber-50 rounded-2xl border border-amber-100">
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-black text-amber-700">Datos parciales</p>
                  <p className="text-[11px] text-amber-600 mt-0.5">
                    No se pudo cargar el detalle completo (cuotas, cobrador). Se muestran los datos
                    de la notificación.
                  </p>
                </div>
              </div>
            )}

            <SeccionMontos
              monto={monto}
              metodoPago={metodoPago}
              reversion={reversion}
              revertidoPor={pago?.revertidoPor}
              esRegularizado={esRegularizado}
              fechaOperativaLabel={fechaOperativaLabel}
              notaRegularizacion={notaRegularizacion}
              mostrarSaldosDelPago={mostrarSaldosDelPago}
              saldoAnterior={metadata.saldoAnterior}
              saldoNuevo={metadata.saldoNuevo}
              saldoActual={saldoActual}
              quedoPagado={quedoPagado}
              capitalRec={capitalRec}
              interesRec={interesRec}
              cuotasAfectadas={cuotasAfectadas}
            />


            {/* ── 4. Datos del pago ───────────────────────────────────────────── */}
            <div className="bg-white rounded-2xl border border-slate-100 p-5">
              <div className="flex items-center gap-2 mb-3 pb-2 border-b border-slate-100">
                <Hash className="h-4 w-4 text-slate-400" />
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                  Datos del Pago
                </p>
              </div>
              <DataFila label="N° Pago" value={numeroPago} bold />
              <DataFila label="N° Préstamo" value={numeroPrestamo} />
              <DataFila
                label="Tipo de crédito"
                value={
                  tipoCredito ? (
                    <TipoCreditoIndicador tipo={tipoCredito} />
                  ) : (
                    '—'
                  )
                }
              />
              <DataFila label="Método" value={<MetodoBadge metodo={metodoPago} />} />
              {esTransferencia && (pago?.numeroReferencia || metadata.numeroReferencia) && (
                <DataFila
                  label="N° Referencia"
                  value={pago?.numeroReferencia || metadata.numeroReferencia || '—'}
                />
              )}
              <DataFila
                label="Fecha"
                value={
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    {fechaPago}
                  </span>
                }
              />
              {esRegularizado && (
                <DataFila label="Jornada regularizada" value={fechaOperativaLabel} />
              )}
              {esPagoOficina && <DataFila label="Registrado en" value="Oficina" bold />}
              <DataFila label={esPagoOficina ? 'Cobrador de ruta' : 'Cobrador'} value={cobrador} />
              {registradoPorDistinto && (
                <DataFila label="Registrado por" value={registradoPor} bold />
              )}
            </div>

            {/* ── 5. Cliente ──────────────────────────────────────────────────── */}
            <div className="bg-white rounded-2xl border border-slate-100 p-5">
              <div className="flex items-center gap-2 mb-3 pb-2 border-b border-slate-100">
                <User className="h-4 w-4 text-slate-400" />
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                  Cliente
                </p>
              </div>
              <DataFila label="Nombre" value={clienteNombre} bold />
              <DataFila label="CC" value={clienteDni} />
            </div>

            {/* ── 6. Detalle por cuotas (solo si disponible desde API) ─────────── */}
            {detallesAfectados.length > 0 && (
              <SeccionCuotasAfectadas
                detalles={detallesAfectados}
                totalAplicado={computedMontoAplicado}
                capitalTotal={capitalRec}
                interesTotal={interesRec}
                moraTotal={pago ? computedMora : 0}
              />
            )}

            {/* ── 7. Comprobante de transferencia ─────────────────────────────── */}
            {/* ── 7. Comprobante de transferencia ─────────────────────────────── */}
            {esTransferencia && (
              <SeccionComprobantes
                cargando={loading}
                comprobantes={comprobantes}
                tieneComprobante={metadata.tieneComprobante}
                onExpandir={(url) => {
                  setExpandedUrl(url)
                  setImgExpanded(true)
                }}
              />
            )}
            {mostrarReversion && !reversion && (
              <FormularioReversion
                numeroPago={numeroPago}
                monto={monto}
                formularioId={formularioId}
                motivo={motivo}
                onMotivoChange={setMotivo}
                error={errorReversion}
                guardando={guardando}
                onSubmit={confirmarReversion}
                onCancelar={() => {
                  setMostrarReversion(false)
                  setErrorReversion(null)
                  botonReversion.current?.focus()
                }}
                campoRef={campoMotivo}
              />
            )}
            {mostrarFecha && !reversion && (
              <FormularioFecha
                formularioId={formularioId}
                numeroPago={numeroPago}
                nuevaFecha={nuevaFecha}
                onNuevaFecha={setNuevaFecha}
                motivoFecha={motivoFecha}
                onMotivoFecha={setMotivoFecha}
                error={errorFecha}
                guardando={guardando}
                onSubmit={confirmarFecha}
                onCancelar={() => {
                  setMostrarFecha(false)
                  setErrorFecha(null)
                }}
              />
            )}
          </div>

          <div className="flex flex-wrap gap-2 p-4 bg-slate-50 border-t border-slate-100">
            {onRevertido && pago && !loading && !reversion && detallesAfectados.length > 0 && (
              <button type="button" ref={botonReversion} aria-expanded={mostrarReversion}
                aria-controls={mostrarReversion ? formularioId : undefined} disabled={guardando}
                onClick={() => setMostrarReversion(true)}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-800">
                <Undo2 className="h-4 w-4" aria-hidden="true" /> Reversar pago
              </button>
            )}
            {puedeCorregirFecha && pago && !loading && !reversion && (
              <button type="button" disabled={guardando}
                onClick={() => {
                  setMostrarFecha(v => !v)
                  setMostrarReversion(false)
                  setErrorFecha(null)
                }}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-white px-4 text-sm font-semibold text-blue-800">
                <Calendar className="h-4 w-4" aria-hidden="true" /> Corregir fecha
              </button>
            )}
            <button
              onClick={handleClose}
              disabled={guardando}
              className="min-h-11 flex-1 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              Cerrar detalle
            </button>
          </div>
        </div>
      </div>

      {/* ── Lightbox de imagen expandida ──────────────────────────────────────── */}
      {imgExpanded && (
        <div
          className="fixed inset-0 capa-modal-encima flex items-center justify-center bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none"
          onClick={(e) => {
            if (e.target === e.currentTarget) setImgExpanded(false)
          }}
        >
          <img
            src={expandedUrl}
            alt="Comprobante ampliado"
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-2xl shadow-2xl"
          />
          <button aria-label="Cerrar"
            onClick={() => setImgExpanded(false)}
            className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors"
          >
            <X className="h-6 w-6 text-white" />
          </button>
        </div>
      )}
    </Portal>
  )
}
