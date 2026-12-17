'use client'

import React from 'react'
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Image as ImageIcon,
  MapPin,
  Phone,
  Route,
  ShieldAlert,
  User,
  Users,
  Video,
  X,
} from 'lucide-react'
import Portal, { MODAL_Z_INDEX } from '@/components/ui/Portal'
import { formatCurrency, resolveMediaUrl, tiempoTranscurrido } from '@/lib/utils'
import Tooltip from '@/components/ui/Tooltip'
import Cifra from '@/components/ui/Cifra'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import type { AlertaClienteParaDetalle, SnapshotClienteAlerta } from '@/services/alertas-clientes-service'

import { humanizeEnumLabel } from '@/lib/display-labels'

interface AlertaClienteDetalleModalProps {
  alerta: AlertaClienteParaDetalle | null
  onClose: () => void
  loading?: boolean
}

const text = (...values: unknown[]) => {
  for (const value of values) {
    if (value === null || value === undefined) continue

    let candidate: unknown = value
    if (value instanceof Date) {
      candidate = value.toISOString()
    } else if (typeof value === 'object') {
      // Los diez nombres que este helper prueba cuando le llega un objeto, en un tipo: es
      // la lista de formas con las que el backend manda "lo mismo" segun el endpoint, y
      // con `any[]` no habia donde verla.
      const posible = value as {
        label?: unknown
        nombre?: unknown
        valor?: unknown
        value?: unknown
        fechaPago?: unknown
        fecha?: unknown
        fechaVisita?: unknown
        creadoEn?: unknown
        date?: unknown
        iso?: unknown
      }
      candidate =
        posible.label ??
        posible.nombre ??
        posible.valor ??
        posible.value ??
        posible.fechaPago ??
        posible.fecha ??
        posible.fechaVisita ??
        posible.creadoEn ??
        posible.date ??
        posible.iso
      if (candidate === null || candidate === undefined || candidate === value) {
        continue
      }
    }

    const str = String(candidate ?? '').trim()
    if (str && str !== 'undefined' && str !== 'null' && str !== '—') return str
  }
  return ''
}

const money = (value: unknown) => formatCurrency(Number(value || 0))

const formatDate = (value: unknown) => {
  // La fecha llega con seis nombres distintos segun el endpoint, o suelta. `text` ya prueba
  // esa misma lista cuando recibe un objeto, asi que aqui basta con pasarle el valor: se
  // quitaron las seis lecturas repetidas, que con `any` compilaban sobre cualquier cosa.
  const raw = text(value)
  if (!raw) return 'Sin fecha'
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return raw
  return date.toLocaleString('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/**
 * Los estados de un crédito, desde el sitio compartido.
 *
 * Este mapa decía «Pendiente de revisión» donde `lib/display-labels` dice
 * «Pendiente de aprobación». Es el mismo estado del mismo crédito, y el
 * backend también lo llama «Pendiente de aprobación» en sus mensajes.
 */
const estadoLabel = (estado?: string | null) => humanizeEnumLabel(estado)

/** El credito del snapshot, derivado del propio tipo del snapshot. */
type CreditoDelSnapshot = NonNullable<SnapshotClienteAlerta['creditos']>[number]

const esCarteraActiva = (credito: CreditoDelSnapshot) => {
  if (credito?.esCarteraActiva === true) return true
  if (credito?.esCarteraActiva === false) return false

  const estado = String(credito?.estado || '').toUpperCase()
  const estadoAprobacion = String(credito?.estadoAprobacion || '').toUpperCase()
  return (
    ['ACTIVO', 'EN_MORA', 'INCUMPLIDO'].includes(estado) &&
    !['PENDIENTE', 'RECHAZADO'].includes(estadoAprobacion)
  )
}

function Stat({
  label,
  value,
  tone = 'slate',
  importe,
}: {
  label: string
  value: string
  tone?: 'slate' | 'red' | 'amber' | 'emerald'
  importe?: number
}) {
  const tones = {
    slate: 'border-slate-200 bg-slate-50 text-slate-900',
    red: 'border-red-200 bg-red-50 text-red-900',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  }

  return (
    <div className={`rounded-xl border px-3 py-3 ${tones[tone]}`}>
      <p className="text-[10px] font-black uppercase tracking-widest opacity-60">
        {label}
      </p>
      {importe !== undefined ? (
        <Cifra valor={importe} tamano="normal" as="p" className="mt-1 font-black" />
      ) : (
        <p className="mt-1 truncate text-lg font-black">{value}</p>
      )}
    </div>
  )
}

function Field({
  icon,
  label,
  value,
  accion,
}: {
  icon: React.ReactNode
  label: string
  // Lo que se pinta en la fila: texto o numero ya formateado, o un nodo cuando la fila
  // lleva una insignia. `any` aqui dejaba pasar un objeto, que sale como "[object Object]".
  value?: React.ReactNode
  accion?: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-3">
      <div className="mt-0.5 text-slate-400">{icon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
          {label}
        </p>
        <p className="mt-1 break-words text-sm font-bold text-slate-800">
          {text(value) || 'No registrado'}
        </p>
      </div>
      {accion}
    </div>
  )
}

/**
 * El teléfono solo sirve si se puede marcar: en móvil `tel:` abre el teclado
 * y en escritorio el handler del SO. Se limpian los espacios y se deja solo
 * dígitos/con `+` para que el marcador no falle con formatos raros.
 */
const hrefTelefono = (telefono?: unknown) => {
  const limpio = String(telefono ?? '').replace(/[^\d+]/g, '')
  return limpio.length >= 7 ? `tel:${limpio}` : null
}

function BotonLlamar({ telefono }: { telefono?: unknown }) {
  const href = hrefTelefono(telefono)
  if (!href) return null
  return (
    <a
      href={href}
      aria-label="Llamar"
      className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-emerald-600 transition hover:bg-emerald-100"
    >
      <Phone className="h-4 w-4" />
    </a>
  )
}

function Section({
  title,
  icon,
  children,
}: {
  title: string
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-4 flex items-center gap-2">
        <div className="rounded-lg bg-slate-100 p-2 text-slate-500">{icon}</div>
        <h3 className="text-xs font-black uppercase tracking-widest text-slate-700">
          {title}
        </h3>
      </div>
      {children}
    </section>
  )
}

export default function AlertaClienteDetalleModal({
  alerta,
  onClose,
  loading = false,
}: AlertaClienteDetalleModalProps) {
  // Escape para salir y foco al abrir. El hook lleva una pila, asi que con
  // modales anidados Escape cierra solo el de encima.
  useModalDialog({
    onClose: onClose,
    // Modal de solo lectura: no hay campo que enfocar.
    enfocarAlAbrir: false,
  })

  const metadata = alerta?.metadata || {}
  const snapshot = alerta?.snapshotCliente || metadata.snapshotCliente || {}
  const cliente: NonNullable<SnapshotClienteAlerta['cliente']> =
    snapshot.cliente || alerta?.cliente || {}
  const ruta = snapshot.ruta || {}
  const cobrador = ruta?.cobrador || snapshot.cobrador || {}
  const referencias = Array.isArray(snapshot.referencias) ? snapshot.referencias : []
  const creditos = Array.isArray(snapshot.creditos) ? snapshot.creditos : []
  const visitas = Array.isArray(snapshot.historialVisitas) ? snapshot.historialVisitas : []
  const evidencias = Array.isArray(snapshot.evidencias) ? snapshot.evidencias : []
  const pagos = creditos.flatMap((credito) =>
    Array.isArray(credito.pagosRecientes) ? credito.pagosRecientes : [],
  )
  const rawMetricas = snapshot.metricas || metadata || {}
  const saldoCarteraActivaCalculado = creditos
    .filter(esCarteraActiva)
    .reduce((sum: number, credito: CreditoDelSnapshot) => sum + Number(credito.saldoPendiente || 0), 0)
  const saldoPendienteRevisionCalculado = creditos
    .filter((credito) => !esCarteraActiva(credito))
    .reduce((sum: number, credito: CreditoDelSnapshot) => sum + Number(credito.saldoPendiente || 0), 0)
  const cuotasVencidasCalculadas = creditos
    .filter(esCarteraActiva)
    .reduce((sum: number, credito: CreditoDelSnapshot) => sum + Number(credito.cuotasVencidas || 0), 0)
  const metricas = {
    ...rawMetricas,
    saldoPendienteTotal:
      rawMetricas.saldoPendienteCarteraActiva ??
      saldoCarteraActivaCalculado,
    saldoPendientePendienteRevision:
      rawMetricas.saldoPendientePendienteRevision ??
      saldoPendienteRevisionCalculado,
    cuotasVencidas:
      rawMetricas.saldoPendienteCarteraActiva !== undefined
        ? rawMetricas.cuotasVencidas
        : cuotasVencidasCalculadas,
  }

  const clienteNombre = text(
    metadata.clienteNombre,
    `${cliente.nombres || ''} ${cliente.apellidos || ''}`,
  )
  const documento = text(metadata.documento, cliente.dni)
  const estado = text(alerta?.estado, metadata.estadoAlerta, 'ACTIVA')
  const activa = estado.toUpperCase() === 'ACTIVA'
  const reportante = text(
    alerta?.reportadoPor
      ? `${alerta.reportadoPor.nombres || ''} ${alerta.reportadoPor.apellidos || ''}`.trim()
      : '',
  )
  const resueltoPor = text(
    alerta?.resueltoPor
      ? `${alerta.resueltoPor.nombres || ''} ${alerta.resueltoPor.apellidos || ''}`.trim()
      : '',
  )

  return (
    <Portal>
      <div
        className="fixed inset-0 capa-modal flex items-end justify-center bg-slate-950/65 p-0 backdrop-blur-sm sm:items-center sm:p-4 animate-in fade-in duration-200 motion-reduce:animate-none"
        style={{ zIndex: MODAL_Z_INDEX + 30 }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-slate-50 shadow-2xl sm:rounded-3xl">
          <div className="border-b border-slate-200 bg-white px-5 py-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-widest ${
                      activa
                        ? 'bg-red-100 text-red-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {activa ? 'Alerta activa' : 'Alerta resuelta'}
                  </span>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-slate-500">
                    Cliente no ubicado
                  </span>
                </div>
                <h2 className="truncate text-2xl font-black text-slate-950">
                  {clienteNombre || 'Cliente sin nombre'}
                </h2>
                <p className="mt-1 text-sm font-bold text-slate-500">
                  {documento ? `Documento ${documento}` : 'Sin documento'} ·{' '}
                  {text(metadata.rutaNombre, ruta.nombre) || 'Sin ruta asignada'}
                </p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-slate-400">
                  {alerta?.creadoEn ? (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      Reportada {tiempoTranscurrido(alerta.creadoEn)}
                      {formatDate(alerta.creadoEn) !== 'Sin fecha'
                        ? ` · ${formatDate(alerta.creadoEn)}`
                        : ''}
                    </span>
                  ) : null}
                  {reportante ? (
                    <>
                      <span className="text-slate-300">·</span>
                      <span>por {reportante}</span>
                    </>
                  ) : null}
                </p>
              </div>

              <Tooltip texto="Cerrar">
                <button
                  type="button"
                  onClick={onClose}
                  className="shrink-0 rounded-2xl bg-slate-100 p-2 text-slate-500 transition hover:bg-slate-200 hover:text-slate-900"
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" />
                </button>
              </Tooltip>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-2 xl:grid-cols-4">
              <Stat
                label="Saldo cartera activa"
                value={money(metricas.saldoPendienteTotal)}
                importe={Number(metricas.saldoPendienteTotal || 0)}
                tone="red"
              />
              <Stat
                label="Cuotas vencidas"
                value={String(metricas.cuotasVencidas || 0)}
                tone={Number(metricas.cuotasVencidas || 0) > 0 ? 'amber' : 'emerald'}
              />
              <Stat label="Obligaciones" value={String(creditos.length || 0)} />
              <Stat label="Evidencias" value={String(evidencias.length || 0)} />
            </div>
            {Number(metricas.saldoPendientePendienteRevision || 0) > 0 ? (
              <p className="mt-3 text-xs font-bold text-slate-500">
                En revisión sin sumar al saldo activo:{' '}
                <span className="text-slate-800">
                  {money(metricas.saldoPendientePendienteRevision)}
                </span>
              </p>
            ) : null}
          </div>

          <div className="overflow-y-auto p-4 sm:p-5">
            {loading ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-bold text-slate-500">
                Cargando detalle de la alerta...
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.25fr]">
                <div className="space-y-4">
                  <Section title="Reporte" icon={<ShieldAlert className="h-4 w-4" />}>
                    <div className="space-y-3">
                      <div className="rounded-xl bg-red-50 px-3 py-3 text-sm font-bold text-red-950">
                        {text(alerta?.descripcion, metadata.descripcion) ||
                          'Sin descripción registrada.'}
                      </div>
                      <Field
                        icon={<AlertTriangle className="h-4 w-4" />}
                        label="Motivo"
                        value={humanizeEnumLabel(text(alerta?.motivo, metadata.motivo))}
                      />
                      <Field
                        icon={<MapPin className="h-4 w-4" />}
                        label="Última ubicación conocida"
                        value={text(alerta?.ultimaUbicacionConocida, metadata.ultimaUbicacionConocida)}
                      />
                      <Field
                        icon={<FileText className="h-4 w-4" />}
                        label="Observaciones"
                        value={text(alerta?.observacionesReportante, metadata.observacionesReportante)}
                      />
                    </div>
                  </Section>

                  <Section title="Contacto y ruta" icon={<User className="h-4 w-4" />}>
                    <div className="grid gap-3">
                      <Field
                        icon={<Phone className="h-4 w-4" />}
                        label="Teléfono"
                        value={text(cliente.telefono, metadata.telefono)}
                        accion={<BotonLlamar telefono={text(cliente.telefono, metadata.telefono)} />}
                      />
                      <Field icon={<MapPin className="h-4 w-4" />} label="Dirección" value={text(cliente.direccion, metadata.direccion)} />
                      <Field icon={<Route className="h-4 w-4" />} label="Ruta" value={text(ruta.nombre, metadata.rutaNombre)} />
                      <Field
                        icon={<Users className="h-4 w-4" />}
                        label="Cobrador"
                        value={text(
                          metadata.cobradorNombre,
                          `${cobrador.nombres || ''} ${cobrador.apellidos || ''}`,
                        )}
                      />
                    </div>
                  </Section>

                  <Section title="Referencias personales" icon={<Users className="h-4 w-4" />}>
                    {referencias.length > 0 ? (
                      <div className="grid gap-3">
                        {referencias.map((ref, index) => (
                          <div key={`${ref.tipo || 'ref'}-${index}`} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-sm font-black text-slate-900">
                                {text(ref.nombre) || 'Referencia sin nombre'}
                              </p>
                              <BotonLlamar telefono={ref.telefono} />
                            </div>
                            <p className="mt-1 text-sm font-bold text-slate-600">
                              {text(ref.telefono) || 'Sin teléfono'}
                            </p>
                            <p className="mt-2 text-[10px] font-black uppercase tracking-widest text-slate-400">
                              {humanizeEnumLabel(text(ref.tipo)) || `Referencia ${index + 1}`}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm font-bold text-slate-400">Sin referencias registradas.</p>
                    )}
                  </Section>
                </div>

                <div className="space-y-4">
                  <Section title="Obligaciones asociadas" icon={<CreditCard className="h-4 w-4" />}>
                    {creditos.length > 0 ? (
                      <div className="space-y-3">
                        {creditos.map((credito) => {
                          const vencidas = Number(credito.cuotasVencidas || 0)
                          const sumaSaldoActivo = esCarteraActiva(credito)
                          return (
                            <div key={credito.id || credito.numeroPrestamo} className="rounded-xl border border-slate-200 bg-white px-3 py-3">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-black text-slate-900">
                                    {credito.numeroPrestamo || credito.id || 'Crédito'}
                                  </p>
                                  <p className="mt-1 text-xs font-bold text-slate-500">
                                    {estadoLabel(String(credito.estado || '').toUpperCase()) ||
                                      humanizeEnumLabel(text(credito.estado)) ||
                                      'Sin estado'}
                                  </p>
                                </div>
                                <div className="text-right">
                                  <p className="text-sm font-black text-slate-900">
                                    {money(credito.saldoPendiente)}
                                  </p>
                                  <p className={`mt-1 text-[10px] font-black uppercase tracking-widest ${vencidas > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                                    {vencidas > 0 ? `${vencidas} vencidas` : sumaSaldoActivo ? 'Al día' : 'No suma'}
                                  </p>
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="text-sm font-bold text-slate-400">Sin créditos asociados.</p>
                    )}
                  </Section>

                  <Section title="Evidencias cargadas" icon={<ImageIcon className="h-4 w-4" />}>
                    {evidencias.length > 0 ? (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {evidencias.map((ev) => {
                          const url = resolveMediaUrl(ev.url || '')
                          const kind = String(ev.tipoContenido || '').toLowerCase()
                          const isVideo = kind.includes('video') || /\.(mp4|mov|webm)$/i.test(url)
                          const isImage = kind.includes('foto') || kind.includes('imagen') || /\.(jpg|jpeg|png|webp|gif)$/i.test(url)

                          return (
                            <div key={ev.id || url} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                              {url && isImage ? (
                                <img src={url} alt={text(ev.descripcion, 'Evidencia')} className="h-40 w-full object-cover" />
                              ) : url && isVideo ? (
                                <video src={url} controls className="h-40 w-full bg-black object-cover" />
                              ) : (
                                <div className="flex h-32 items-center justify-center gap-2 text-sm font-bold text-slate-500">
                                  {isVideo ? <Video className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                                  Evidencia
                                </div>
                              )}
                              <div className="px-3 py-2">
                                <p className="truncate text-xs font-black text-slate-800">
                                  {text(ev.descripcion, ev.tipoContenido, 'Evidencia')}
                                </p>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="text-sm font-bold text-slate-400">Sin evidencias cargadas.</p>
                    )}
                  </Section>

                  <div className="grid gap-4 xl:grid-cols-2">
                    <Section title="Últimos pagos" icon={<CheckCircle2 className="h-4 w-4" />}>
                      {pagos.length > 0 ? (
                        <div className="space-y-2">
                          {pagos.slice(0, 5).map((pago, index) => (
                            <div key={pago.id || `pago-${index}`} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold text-slate-600">{formatDate(pago)}</p>
                                {pago.metodoPago ? (
                                  <p className="mt-0.5 text-[10px] font-black uppercase tracking-widest text-slate-400">
                                    {humanizeEnumLabel(text(pago.metodoPago))}
                                  </p>
                                ) : null}
                              </div>
                              <p className="text-sm font-black text-emerald-700">{money(pago.montoTotal)}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm font-bold text-slate-400">Sin pagos recientes.</p>
                      )}
                    </Section>

                    <Section title="Últimas gestiones" icon={<Calendar className="h-4 w-4" />}>
                      {visitas.length > 0 ? (
                        <div className="space-y-2">
                          {visitas.slice(0, 5).map((visita) => (
                            <div key={visita.id || `${visita.fechaVisita}-${visita.estadoVisita}`} className="rounded-xl bg-slate-50 px-3 py-2">
                              <p className="text-xs font-black text-slate-800">
                                {text(visita.fechaVisita)} · {humanizeEnumLabel(text(visita.estadoVisita)) || 'Sin estado'}
                              </p>
                              <p className="mt-1 line-clamp-2 text-xs font-semibold text-slate-500">
                                {text(visita.notas) || 'Sin observaciones'}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm font-bold text-slate-400">Sin visitas registradas.</p>
                      )}
                    </Section>
                  </div>
                </div>
              </div>
            )}

            {!loading && !activa ? (
              <div className="mt-4 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div className="min-w-0 text-sm">
                  <p className="font-black text-emerald-900">Alerta resuelta</p>
                  <p className="mt-0.5 font-semibold text-emerald-800">
                    {resueltoPor ? `por ${resueltoPor}` : 'Por el equipo'}
                    {alerta?.resueltoEn ? ` · ${formatDate(alerta.resueltoEn)}` : ''}
                    {tiempoTranscurrido(alerta?.resueltoEn) ? ` (${tiempoTranscurrido(alerta?.resueltoEn)})` : ''}
                  </p>
                  {text(alerta?.motivoResolucion) ? (
                    <p className="mt-1 font-semibold text-emerald-700">
                      {text(alerta?.motivoResolucion)}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Portal>
  )
}
