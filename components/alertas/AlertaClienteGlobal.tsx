'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ChevronDown,
  Eye,
  MapPin,
  Route,
  User,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import {
  alertasClientesService,
  type AlertaCliente,
  type AlertaClienteParaDetalle,
} from '@/services/alertas-clientes-service'
import AlertaClienteDetalleModal from '@/components/notificaciones/AlertaClienteDetalleModal'
import { formatCurrency, resolveMediaUrl, tiempoTranscurrido } from '@/lib/utils'
import { humanizeEnumLabel } from '@/lib/display-labels'
import { mensajeDeError } from '@/lib/mensaje-de-error'

/**
 * Franja global de "cliente no ubicado".
 *
 * La alerta no es un trámite de oficina: mientras un cliente no aparezca, el
 * dato le sirve a TODOS los que operan el sistema — el cobrador que vuelve a
 * pasar, el supervisor que lo busca, el punto de venta que recibe su pago.
 * Por eso vive en el armazón compartido (`ArmazonAdmin`, que envuelve todas
 * las vistas de todos los roles) y no dentro de una pantalla concreta.
 *
 * Se refresca sola cada minuto y al instante cuando el socket emite
 * `clientes_actualizados` (el backend lo dispara al crear o resolver).
 */

const ROLES_QUE_GESTIONAN = new Set([
  'SUPER_ADMINISTRADOR',
  'ADMIN',
  'COORDINADOR',
  'SUPERVISOR',
])

const POLL_MS = 60_000

function fotoPrimera(alerta: AlertaCliente): string | null {
  const evidencias = alerta.snapshotCliente?.evidencias
  if (!Array.isArray(evidencias)) return null
  for (const ev of evidencias) {
    const url = resolveMediaUrl(ev?.url || '')
    if (url && /\.(jpe?g|png|webp|gif)$/i.test(url)) return url
  }
  return null
}

function nombreAlerta(alerta: AlertaCliente): string {
  const snapshot = alerta.snapshotCliente?.cliente
  const cliente = alerta.cliente
  const nombre = [
    snapshot?.nombres || cliente?.nombres || '',
    snapshot?.apellidos || cliente?.apellidos || '',
  ]
    .join(' ')
    .trim()
  return nombre || 'Cliente sin nombre'
}

export default function AlertaClienteGlobal() {
  const { user } = useAuth()
  const [alertas, setAlertas] = useState<AlertaCliente[]>([])
  const [abierto, setAbierto] = useState(false)
  const [detalle, setDetalle] = useState<AlertaClienteParaDetalle | null>(null)
  const [cargandoDetalle, setCargandoDetalle] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Reloj de la última carga: el color del semáforo se calcula contra él, no
  // contra Date.now() en render (react-hooks/purity).
  const [ahora, setAhora] = useState(0)
  const xhrVivo = useRef(true)

  const cargar = useCallback(async () => {
    try {
      const data = await alertasClientesService.listar({ estado: 'ACTIVA' })
      if (!xhrVivo.current) return
      setAlertas(Array.isArray(data) ? data : [])
      setAhora(Date.now())
      setError(null)
    } catch (e) {
      // La franja no puede tumbar la pantalla: si falla, se queda como estaba.
      if (xhrVivo.current) {
        setError(mensajeDeError(e, 'Sin conexión con el servidor'))
      }
    }
  }, [])

  useEffect(() => {
    xhrVivo.current = true
    void cargar()
    const intervalo = setInterval(() => void cargar(), POLL_MS)
    return () => {
      xhrVivo.current = false
      clearInterval(intervalo)
    }
  }, [cargar])

  // El backend emite `clientes_actualizados` al crear o resolver una alerta.
  useRealtimeData(['clientes_actualizados'], () => void cargar())

  const abrirDetalle = async (alerta: AlertaCliente) => {
    setCargandoDetalle(true)
    setDetalle({ ...alerta, metadata: undefined })
    try {
      const completo = await alertasClientesService.obtenerDetalle(alerta.id)
      setDetalle(completo)
    } catch {
      // El modal ya muestra lo que traía la lista; no se cierra por el fallo.
    } finally {
      setCargandoDetalle(false)
    }
  }

  if (!user || alertas.length === 0) return null

  const rol = String(user.rol || '').toUpperCase()
  const puedeGestionar = ROLES_QUE_GESTIONAN.has(rol)
  // El supervisor entra por su propia ruta; admin/coordinador por /admin/revisiones
  // (la página del coordinador redirige ahí de todos modos).
  const urlRevisiones =
    rol === 'SUPERVISOR'
      ? '/supervisor/revisiones?tab=alertas-clientes'
      : '/admin/revisiones?tab=alertas-clientes'

  return (
    <>
      <div className="mx-3 mt-3 sm:mx-4 sm:mt-4">
        <div className="overflow-hidden rounded-2xl border-2 border-red-400 bg-white shadow-lg ring-1 ring-red-200">
          <button
            type="button"
            onClick={() => setAbierto((v) => !v)}
            aria-expanded={abierto}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-red-50/60"
          >
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white">
              <AlertTriangle className="h-5 w-5" />
              <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-900 px-1 text-[10px] font-black text-white ring-2 ring-white">
                {alertas.length}
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-black text-red-700">
                {alertas.length === 1
                  ? '1 cliente no ubicado'
                  : `${alertas.length} clientes no ubicados`}
              </span>
              <span className="block truncate text-[11px] font-semibold text-slate-500">
                {error ?? 'Toca para ver el detalle'}
              </span>
            </span>
            <ChevronDown
              className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${abierto ? 'rotate-180' : ''}`}
            />
          </button>

          {abierto && (
            <div className="max-h-[50vh] overflow-y-auto overscroll-contain border-t border-slate-100 bg-slate-50/70 px-3 py-3">
              <ul className="space-y-2">
                {alertas.map((alerta) => {
                  const foto = fotoPrimera(alerta)
                  const ruta =
                    alerta.snapshotCliente?.ruta?.nombre ||
                    alerta.snapshotCliente?.ruta?.codigo ||
                    ''
                  const saldo = Number(
                    alerta.snapshotCliente?.metricas?.saldoVencidoTotal ??
                      alerta.snapshotCliente?.metricas?.saldoPendienteTotal ??
                      0,
                  )
                  const horas =
                    ((ahora || Date.parse(alerta.creadoEn)) -
                      new Date(alerta.creadoEn).getTime()) /
                    3600000
                  return (
                    <li
                      key={alerta.id}
                      className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5"
                    >
                      {foto ? (
                        <img
                          src={foto}
                          alt=""
                          className="h-11 w-11 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-400">
                          <User className="h-5 w-5" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-black text-slate-900">
                          {nombreAlerta(alerta)}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-slate-500">
                          {ruta ? (
                            <span className="inline-flex items-center gap-1">
                              <Route className="h-3 w-3" /> {ruta}
                            </span>
                          ) : null}
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            {humanizeEnumLabel(alerta.motivo) || 'No ubicado'}
                          </span>
                          {saldo > 0 ? (
                            <span className="font-black text-red-600">
                              {formatCurrency(saldo)} vencido
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${
                          horas < 24
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {tiempoTranscurrido(alerta.creadoEn)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void abrirDetalle(alerta)}
                        className="flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-accion px-3 py-1.5 text-[11px] font-black text-white transition hover:brightness-110"
                      >
                        <Eye className="h-3.5 w-3.5" /> Ver
                      </button>
                    </li>
                  )
                })}
              </ul>
              {puedeGestionar && (
                <div className="mt-3 flex justify-end">
                  <Link
                    href={urlRevisiones}
                    className="rounded-lg px-3 py-1.5 text-[11px] font-black text-accion transition hover:bg-blue-50"
                  >
                    Gestionar en Revisiones →
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {detalle && (
        <AlertaClienteDetalleModal
          alerta={detalle}
          loading={cargandoDetalle}
          onClose={() => setDetalle(null)}
        />
      )}
    </>
  )
}
