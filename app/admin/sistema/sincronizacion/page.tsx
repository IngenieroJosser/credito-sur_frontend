'use client'
import { formatFechaBogota, formatHoraBogota } from '@/lib/format-date'

import { useState, useEffect, useCallback } from 'react'
import { 
  RefreshCw, 
  Clock, AlertTriangle, CheckCircle, 
  DownloadCloud,
  Database, Download,
  Cloud, CloudOff, Trash2
} from 'lucide-react'
import { cn, formatCurrency } from '@/lib/utils'
import { useOffline } from '@/hooks/useOffline'
import { usePermission } from '@/hooks/usePermission'
import { apiRequest } from '@/lib/api/api'
import { offlineQueue } from '@/lib/offline/offlineQueue'
import { offlineStore } from '@/lib/offline/offlineDb'
import type { OfflineQueueItem, SyncMeta } from '@/lib/offline/offlineDb'
import ListaConflictos from '@/components/conflictos/ListaConflictos'
import BotonAccion from '@/components/ui/BotonAccion'
import Tooltip from '@/components/ui/Tooltip'
import MenuAcciones from '@/components/ui/MenuAcciones'

/**
 * Un trabajo de la cola del servidor, tal como lo lista
 * `GET /configuracion/colas/status`.
 *
 * `data` es el cuerpo del trabajo: en la cola conviven todos los modelos, asi que es
 * `unknown` de verdad. Esta pantalla no lo interpreta, solo lo vuelca con
 * `JSON.stringify`, asi que no hace falta mas que eso. Antes la forma estaba escrita dos
 * veces (en el estado y en el generico de la peticion) y `data` era `any` en las dos.
 */
type TrabajoDeCola = {
  id: string
  name: string
  state: 'failed' | 'delayed' | 'active' | 'waiting'
  timestamp: number
  processedOn: number | null
  finishedOn: number | null
  attemptsMade: number
  failedReason: string | null
  stacktrace?: string[]
  data?: unknown
  model?: string | null
  action?: string | null
}

const SyncStatusPage = () => {
  const { isOnline, pendingOps, failedOps, isSyncing, syncNow, downloadForOffline } = useOffline(false)
  const { rol } = usePermission()
  const [clientTime, setClientTime] = useState<string>('')
  const [queueItems, setQueueItems] = useState<OfflineQueueItem[]>([])
  const [syncMeta, setSyncMeta] = useState<Record<string, SyncMeta | undefined>>({})
  const [recordCounts, setRecordCounts] = useState<Record<string, number>>({})
  const [lastSyncResult, setLastSyncResult] = useState<string | null>(null)
  const [serverQueueCounts, setServerQueueCounts] = useState<Record<string, number> | null>(null)
  const [serverQueueEnabled, setServerQueueEnabled] = useState<boolean | null>(null)
  const [serverQueueReason, setServerQueueReason] = useState<string | null>(null)
  const [serverQueueJobs, setServerQueueJobs] = useState<TrabajoDeCola[]>([])
  const [expandedServerJobId, setExpandedServerJobId] = useState<string | null>(null)


  const loadServerQueueStatus = useCallback(async () => {
    if (rol !== 'SUPER_ADMINISTRADOR' || !isOnline) {
      setServerQueueCounts(null)
      setServerQueueEnabled(null)
      setServerQueueReason(null)
      setServerQueueJobs([])
      return
    }

    try {
      const res = await apiRequest<{
        enabled?: boolean
        reason?: string
        counts?: Record<string, number>
        jobs?: TrabajoDeCola[]
      }>('GET', '/configuracion/colas/status', undefined, {
        cacheTTL: 0,
      })

      if (res?.enabled === false) {
        setServerQueueEnabled(false)
        setServerQueueReason(res?.reason || 'La replica al espejo no esta configurada')
        setServerQueueCounts(null)
        setServerQueueJobs([])
        return
      }

      setServerQueueEnabled(true)
      setServerQueueReason(null)
      setServerQueueCounts(res?.counts || null)
      setServerQueueJobs(Array.isArray(res?.jobs) ? (res.jobs) : [])
    } catch {
      setServerQueueCounts(null)
      setServerQueueEnabled(null)
      setServerQueueReason('No se pudo consultar el estado de la cola en el servidor')
      setServerQueueJobs([])
    }
  }, [isOnline, rol])

  const loadData = useCallback(async () => {
    const [items, cMeta, pMeta, rMeta, cCount, pCount, cuCount, rCount] = await Promise.all([
      offlineQueue.getAll(),
      offlineStore.getSyncMeta('clientes'),
      offlineStore.getSyncMeta('prestamos'),
      offlineStore.getSyncMeta('rutas'),
      offlineStore.count('clientes'),
      offlineStore.count('prestamos'),
      offlineStore.count('cuotas'),
      offlineStore.count('rutas'),
    ])
    setQueueItems(items)
    setSyncMeta({ clientes: cMeta, prestamos: pMeta, rutas: rMeta })
    setRecordCounts({ clientes: cCount, prestamos: pCount, cuotas: cuCount, rutas: rCount })
  }, [])

  useEffect(() => {
    const updateTime = () => {
      setClientTime(formatHoraBogota(new Date(), { hour12: true }))
    }
    updateTime()
    const timeInterval = setInterval(updateTime, 1000)
    return () => clearInterval(timeInterval)
  }, [])

  useEffect(() => {
    loadData()
    const interval = setInterval(loadData, 10_000)
    return () => clearInterval(interval)
  }, [loadData, pendingOps, failedOps])

  useEffect(() => {
    if (!isOnline) return
    loadServerQueueStatus()
    const interval = setInterval(loadServerQueueStatus, 5_000)
    return () => clearInterval(interval)
  }, [isOnline, loadServerQueueStatus])

  const handleSyncNow = async () => {
    const result = await syncNow()
    if (result) {
      setLastSyncResult(`Procesados: ${result.processed} | OK: ${result.succeeded} | Fallidos: ${result.failed}`)
      setTimeout(() => setLastSyncResult(null), 8000)
    }
    await loadData()
  }

  const handleDownload = async () => {
    const result = await downloadForOffline()
    if (result) {
      setLastSyncResult(`Descargados: ${result.clientes} clientes, ${result.prestamos} préstamos, ${result.rutas} rutas`)
      setTimeout(() => setLastSyncResult(null), 8000)
    }
    await loadData()
  }

  const handleClearCompleted = async () => {
    await offlineQueue.clearCompleted()
    await loadData()
  }

  const handleRetry = async (id: string) => {
    await offlineQueue.updateStatus(id, 'pending')
    await loadData()
  }

  const handleRemove = async (id: string) => {
    await offlineQueue.remove(id)
    await loadData()
  }

  const formatSyncTime = (iso?: string) => {
    if (!iso) return 'Nunca'
    const d = new Date(iso)
    const now = new Date()
    const diffMs = now.getTime() - d.getTime()
    const diffMin = Math.floor(diffMs / 60000)
    if (diffMin < 1) return 'Hace un momento'
    if (diffMin < 60) return `Hace ${diffMin} min`
    const diffHrs = Math.floor(diffMin / 60)
    if (diffHrs < 24) return `Hace ${diffHrs}h`
    return formatFechaBogota(d, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  }

  const renderServerQueuePanel = () => {
    if (rol !== 'SUPER_ADMINISTRADOR') return null

    if (serverQueueEnabled === false) {
      return (
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-slate-700 uppercase tracking-wider">Réplica al espejo</span>
            <span className="text-[11px] font-bold text-slate-400">Deshabilitada</span>
          </div>
          <div className="mt-2 text-xs font-bold text-slate-500">{serverQueueReason || 'La réplica al espejo no está configurada en este entorno.'}</div>
        </div>
      )
    }

    return (
      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-slate-700 uppercase tracking-wider">Réplica al espejo</span>
          {/*
            Aqui habia un boton «Ver detalles» que abria Bull Board, el panel
            de la cola de BullMQ, en una pestaña nueva y con su propia
            contraseña. Se fue con la cola: la replica la lleva ahora el
            outbox, que es una tabla de Postgres, y lo que haga falta mirar
            esta en la tabla de abajo.
          */}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          <div className="bg-white border border-slate-200 rounded-lg p-2 text-center">
            <div className="text-sm font-black text-slate-900">{serverQueueCounts?.waiting ?? 0}</div>
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Pendientes</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-2 text-center">
            <div className="text-sm font-black text-slate-900">{serverQueueCounts?.active ?? 0}</div>
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Enviando</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-2 text-center">
            <div className="text-sm font-black text-slate-900">{serverQueueCounts?.delayed ?? 0}</div>
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">En espera</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-2 text-center">
            <div className="text-sm font-black text-slate-900">{serverQueueCounts?.failed ?? 0}</div>
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Fallidos</div>
          </div>
        </div>

        <div className="mt-3 hidden md:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-slate-500">
                <th className="text-left font-black uppercase tracking-wider py-2 pr-2">Estado</th>
                <th className="text-left font-black uppercase tracking-wider py-2 pr-2">Evento</th>
                <th className="text-right font-black uppercase tracking-wider py-2 pr-2">Intentos</th>
                <th className="text-right font-black uppercase tracking-wider py-2">Fecha</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {(serverQueueJobs || [])
                .slice(0, 6)
                .flatMap((j) => {
                  const stateClass =
                    j.state === 'failed'
                      ? 'bg-rose-100 text-rose-700 border-rose-200'
                      : j.state === 'delayed'
                        ? 'bg-amber-100 text-amber-700 border-amber-200'
                        : j.state === 'active'
                          ? 'bg-sky-100 text-sky-700 border-sky-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'

                  const stateLabel =
                    j.state === 'failed'
                      ? 'FAILED'
                      : j.state === 'delayed'
                        ? 'DELAYED'
                        : j.state === 'active'
                          ? 'ACTIVE'
                          : 'WAITING'

                  const isExpanded = expandedServerJobId === String(j.id)

                  const baseRow = (
                    <Tooltip texto="Click para ver detalle">
                      <tr
                        key={`${j.state}-${j.id}`}
                        className="text-slate-700 hover:bg-white/60 cursor-pointer"
                        onClick={() =>
                          setExpandedServerJobId((prev) => (prev === String(j.id) ? null : String(j.id)))
                        }
                      >
                        <td className="py-2 pr-2 align-top">
                          <span className={`px-2 py-0.5 rounded-md border font-black ${stateClass}`}>{stateLabel}</span>
                        </td>
                        <td className="py-2 pr-2 align-top">
                          <div className="font-bold text-slate-900">#{String(j.id)}</div>
                          {(j.model || j.action) && (
                            <div className="text-[10px] text-slate-500 font-black uppercase tracking-wider">
                              {j.model || '—'} {j.action ? `/${j.action}` : ''}
                            </div>
                          )}
                          {j.failedReason ? (
                            <Tooltip texto={(j.failedReason) || ''}><div className="text-[10px] text-rose-600 truncate max-w-[380px]">
                              {j.failedReason}
                            </div></Tooltip>
                          ) : (
                            <Tooltip texto={(j.name) || ''}><div className="text-[10px] text-slate-400 truncate max-w-[380px]">
                              {j.name}
                            </div></Tooltip>
                          )}
                        </td>
                        <td className="py-2 pr-2 text-right font-black text-slate-900 align-top">{j.attemptsMade ?? '-'}</td>
                        <td className="py-2 text-right text-slate-500 font-bold align-top">
                          {j.timestamp
                            ? formatHoraBogota(j.timestamp, {
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: true,
                              })
                            : '-'}
                        </td>
                      </tr>
                    </Tooltip>
                  )

                  const expandedRow = isExpanded ? (
                    <tr key={`${j.state}-${j.id}-expanded`}>
                      <td colSpan={4} className="pb-3">
                        <div className="mt-2 rounded-lg border border-slate-200 bg-white p-3">
                          {j.failedReason && (
                            <div className="text-[11px] font-bold text-rose-700 mb-2 whitespace-pre-wrap">
                              {j.failedReason}
                            </div>
                          )}

                          {Array.isArray(j.stacktrace) && j.stacktrace.length > 0 && (
                            <div className="mb-2">
                              <div className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Stacktrace</div>
                              <pre className="text-[10px] text-slate-700 whitespace-pre-wrap">{j.stacktrace.join('\n')}</pre>
                            </div>
                          )}

                          {typeof j.data !== 'undefined' && (
                            <div>
                              <div className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Payload</div>
                              <pre className="text-[10px] text-slate-800 bg-slate-50 border border-slate-200 rounded-md p-2 overflow-x-auto">
                                {JSON.stringify(j.data, null, 2)}
                              </pre>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : null

                  return expandedRow ? [baseRow, expandedRow] : [baseRow]
                })}

              {(serverQueueJobs || []).length === 0 && (
                <tr>
                  <td colSpan={4} className="py-3 text-center text-slate-400 font-bold">Sin eventos recientes</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Móvil: cada evento de la réplica es una tarjeta que se despliega */}
        <div className="mt-3 md:hidden space-y-2">
          {(serverQueueJobs || []).length === 0 && (
            <div className="py-3 text-center text-slate-400 font-bold text-xs">Sin eventos recientes</div>
          )}
          {(serverQueueJobs || []).map((j) => (
            <TarjetaTrabajoCola
              key={`${j.state}-${j.id}`}
              trabajo={j}
              expandido={expandedServerJobId === String(j.id)}
              onToggle={() =>
                setExpandedServerJobId((prev) => (prev === String(j.id) ? null : String(j.id)))
              }
            />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-slate-400 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 p-6 md:p-8 space-y-8 max-w-[1600px] mx-auto">
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 animate-in fade-in slide-in-from-bottom-4 duration-700">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <div className="p-2 bg-blue-600 rounded-lg shadow-md shadow-blue-600/20">
                <RefreshCw className={`w-4 h-4 text-white ${isSyncing ? 'animate-spin' : ''}`} />
              </div>
              <h1 className="text-3xl font-bold tracking-tight">
                <span className="text-blue-600">Estado de </span><span className="text-orange-500">Sincronización</span>
              </h1>
            </div>
            <p className="text-sm font-medium text-slate-500 max-w-xl">
              Monitoreo en tiempo real de la conectividad y gestión de la cola de operaciones offline.
            </p>
          </div>
          
          <div className="flex flex-wrap items-center gap-3">
            <div className="px-4 py-2 bg-white/80 backdrop-blur-sm rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
              <Clock className="w-4 h-4 text-slate-400" />
              <span className="text-sm font-bold text-slate-700" suppressHydrationWarning>{clientTime}</span>
            </div>
            <Tooltip texto="Descargar datos del servidor para trabajar offline">
              <button 
                onClick={handleDownload}
                disabled={isSyncing || !isOnline}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 disabled:opacity-50 transition-all font-bold text-sm shadow-sm active:scale-95"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Descargar Datos</span>
                <span className="sm:hidden">Descargar</span>
              </button>
            </Tooltip>
            <button 
              onClick={handleSyncNow}
              disabled={isSyncing || !isOnline}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-accion border border-blue-500 text-white rounded-xl hover:bg-accion-fuerte disabled:opacity-50 transition-all font-bold text-sm shadow-sm active:scale-95"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Sincronizando...' : 'Sincronizar'}
            </button>
          </div>
        </header>

        {lastSyncResult && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-3 animate-in fade-in duration-300">
            <CheckCircle className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            <span className="text-sm font-bold text-emerald-800">{lastSyncResult}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-8">
          <div className="lg:col-span-1 space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
              <h2 className="text-lg font-bold text-slate-900 mb-6 flex items-center gap-2">
                {isOnline ? <Cloud className="w-5 h-5 text-emerald-500" /> : <CloudOff className="w-5 h-5 text-slate-400" />}
                Estado de Conexión
              </h2>
              
              <div className={`p-4 rounded-xl border flex items-center justify-between mb-4 ${
                isOnline ? 'bg-emerald-50 border-emerald-100' : 'bg-slate-50 border-slate-200'
              }`}>
                <div className="flex items-center gap-3">
                  <div className={`p-2 rounded-lg bg-white shadow-sm ${isOnline ? 'text-emerald-600' : 'text-slate-400'}`}>
                    {isOnline ? <Cloud className="w-4 h-4" /> : <CloudOff className="w-4 h-4" />}
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Servidor</p>
                    <p className={`text-sm font-bold ${isOnline ? 'text-emerald-600' : 'text-slate-500'}`}>
                      {isOnline ? 'Conectado' : 'Sin conexión'}
                    </p>
                  </div>
                </div>
                {isOnline && <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-100 text-center">
                  <p className="text-xl md:text-2xl font-black text-amber-700">{pendingOps}</p>
                  <p className="text-[10px] font-bold text-amber-600 uppercase tracking-wider">Pendientes</p>
                </div>
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-100 text-center">
                  <p className="text-xl md:text-2xl font-black text-rose-700">{failedOps}</p>
                  <p className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">Fallidos</p>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
              <h2 className="text-lg font-bold text-slate-900 mb-6 flex items-center gap-2">
                <Database className="w-5 h-5 text-slate-400" />
                Datos Offline
              </h2>
              <div className="space-y-4">
                {(['clientes', 'prestamos', 'cuotas', 'rutas'] as const).map((store) => (
                  <div key={store} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <div className="min-w-0">
                      <span className="text-sm font-bold text-slate-700 capitalize">{store}</span>
                      <p className="text-[10px] text-slate-400">{formatSyncTime(syncMeta[store]?.lastSyncAt)}</p>
                    </div>
                    <span className="text-sm font-black text-slate-900 bg-white px-3 py-1 rounded-lg border border-slate-200">
                      {recordCounts[store] || 0}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
              <div className="p-4 md:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-base md:text-lg font-bold text-slate-900 flex items-center gap-2">
                  <DownloadCloud className="w-5 h-5 text-slate-400" />
                  Cola de Sincronización
                </h2>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-3 md:gap-4 text-xs">
                    <div className="flex items-center gap-1.5">
                      <div className="w-2 h-2 rounded-full bg-amber-500" />
                      <span className="font-bold text-slate-500 uppercase tracking-wider">Pendiente</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-2 h-2 rounded-full bg-rose-500" />
                      <span className="font-bold text-slate-500 uppercase tracking-wider">Fallido</span>
                    </div>
                  </div>
                  {queueItems.length > 0 && (
                    <BotonAccion
                      onClick={handleClearCompleted}
                      textoCargando="Limpiando…"
                      className="text-xs font-bold text-slate-500 hover:text-slate-700 px-3 py-1.5 rounded-lg hover:bg-slate-50 transition-colors"
                    >
                      Limpiar
                    </BotonAccion>
                  )}
                </div>
              </div>

              {queueItems.length === 0 ? (
                <div className="p-12 text-center">
                  <div className="shrink-0 p-4 rounded-3xl bg-emerald-50 border border-emerald-100 inline-block mb-4">
                    <CheckCircle className="h-8 w-8 text-emerald-500" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-700 mb-1">¡Todo sincronizado!</h3>
                  <p className="text-xs text-slate-500">No hay operaciones pendientes en la cola.</p>
                  <div className="mt-6 text-left">{renderServerQueuePanel()}</div>
                </div>
              ) : (
                <div className="p-4 md:p-6">
                  <div className="mb-4">{renderServerQueuePanel()}</div>
                  <div className="overflow-x-auto hidden md:block -mx-4 md:-mx-6">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="bg-slate-50/50">
                          <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase tracking-wider">ID / Fecha</th>
                          <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase tracking-wider">Operación</th>
                          <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase tracking-wider text-right">Monto</th>
                          <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase tracking-wider">Estado</th>
                          <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase tracking-wider text-center">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {queueItems.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-50/50 transition-colors">
                            <td className="px-6 py-4">
                              <div className="flex flex-col">
                                <span className="text-sm font-bold text-slate-900">{item.id.slice(0, 16)}</span>
                                <span className="text-xs font-medium text-slate-400">
                                  {new Date(item.createdAt).toLocaleString('es-CO', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}
                                </span>
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <div className="flex flex-col">
                                <span className="text-sm font-bold text-slate-700">{item.description}</span>
                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{item.type}</span>
                              </div>
                            </td>
                            <td className="px-6 py-4 text-right">
                              <span className="text-sm font-bold text-slate-900">
                                {item.amount ? formatCurrency(item.amount) : '-'}
                              </span>
                            </td>
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-2">
                                {item.status === 'pending' && <Clock className="w-4 h-4 text-amber-500" />}
                                {item.status === 'syncing' && <RefreshCw className="w-4 h-4 text-sky-500 animate-spin" />}
                                {item.status === 'failed' && <AlertTriangle className="w-4 h-4 text-rose-500" />}
                                <div>
                                  <span className={`text-xs font-bold uppercase tracking-wider ${
                                    item.status === 'pending' ? 'text-amber-600' :
                                    item.status === 'syncing' ? 'text-blue-600' :
                                    'text-rose-600'
                                  }`}>
                                    {item.status === 'pending' ? 'Pendiente' : item.status === 'syncing' ? 'Enviando' : 'Fallido'}
                                  </span>
                                  {item.lastError && (
                                    <p className="text-[10px] text-rose-500 truncate max-w-[200px]">{item.lastError}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-4 text-center">
                              <div className="flex items-center justify-center gap-1">
                                {item.status === 'failed' && (
                                  <Tooltip texto="Reintentar">
                                    <button aria-label="Reintentar" 
                                      onClick={() => handleRetry(item.id)}
                                      className="p-2 hover:bg-blue-50 text-blue-600 rounded-lg transition-colors"
                                    >
                                      <RefreshCw className="w-4 h-4" />
                                    </button>
                                  </Tooltip>
                                )}
                                <Tooltip texto="Eliminar">
                                  <button aria-label="Eliminar" 
                                    onClick={() => handleRemove(item.id)}
                                    className="p-2 hover:bg-rose-50 text-rose-400 hover:text-rose-600 rounded-lg transition-colors"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </Tooltip>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {/* Móvil: cada operación de la cola es una tarjeta */}
                  <div className="md:hidden -mx-4 md:-mx-6 divide-y divide-slate-100">
                    {queueItems.map((item) => (
                      <TarjetaOperacionCola
                        key={item.id}
                        item={item}
                        onReintentar={() => handleRetry(item.id)}
                        onEliminar={() => handleRemove(item.id)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
            
            {/* Sección de Conflictos Centralizados */}
            <ListaConflictos />
          </div>
        </div>
      </div>
    </div>
  )
}

export default SyncStatusPage

/**
 * Tarjeta móvil de una operación de la cola offline: descripción y tipo
 * arriba, fecha/monto/estado siempre visibles, error al final; reintentar y
 * eliminar van en el menú de tres puntos.
 */
function TarjetaOperacionCola({
  item, onReintentar, onEliminar,
}: {
  item: OfflineQueueItem
  onReintentar: () => void
  onEliminar: () => void
}) {
  const acciones = [
    ...(item.status === 'failed'
      ? [{ etiqueta: 'Reintentar', icono: <RefreshCw className="h-4 w-4" />, onClick: onReintentar }]
      : []),
    { etiqueta: 'Eliminar', icono: <Trash2 className="h-4 w-4" />, onClick: onEliminar, peligrosa: true },
  ]
  return (
    <article className="px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold text-slate-900 truncate">{item.description}</div>
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{item.type}</div>
        </div>
        <MenuAcciones etiqueta={`Acciones de ${item.description}`} acciones={acciones} />
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Fecha</div>
          <div className="font-bold text-slate-900 text-sm">
            {new Date(item.createdAt).toLocaleString('es-CO', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}
          </div>
        </div>
        <div className="text-right shrink-0">
          {item.amount ? (
            <div className="font-black text-slate-900 tabular-nums">{formatCurrency(item.amount)}</div>
          ) : (
            <div className="text-slate-400">-</div>
          )}
          <span className={cn(
            'inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider',
            item.status === 'pending' ? 'text-amber-600' :
            item.status === 'syncing' ? 'text-blue-600' :
            item.status === 'failed' ? 'text-rose-600' : 'text-emerald-600'
          )}>
            {item.status === 'pending' && <Clock className="w-3 h-3" />}
            {item.status === 'syncing' && <RefreshCw className="w-3 h-3 animate-spin" />}
            {item.status === 'failed' && <AlertTriangle className="w-3 h-3" />}
            {item.status === 'pending' ? 'Pendiente' : item.status === 'syncing' ? 'Enviando' : item.status === 'failed' ? 'Fallido' : 'Completado'}
          </span>
        </div>
      </div>

      {item.lastError && (
        <p className="mt-2 text-xs text-rose-500 truncate">{item.lastError}</p>
      )}
    </article>
  )
}

const ESTILO_ESTADO_COLA: Record<TrabajoDeCola['state'], { clase: string; etiqueta: string }> = {
  failed: { clase: 'bg-rose-100 text-rose-700 border-rose-200', etiqueta: 'FAILED' },
  delayed: { clase: 'bg-amber-100 text-amber-700 border-amber-200', etiqueta: 'DELAYED' },
  active: { clase: 'bg-sky-100 text-sky-700 border-sky-200', etiqueta: 'ACTIVE' },
  waiting: { clase: 'bg-slate-100 text-slate-700 border-slate-200', etiqueta: 'WAITING' },
}

/**
 * Tarjeta móvil de un evento de la réplica al espejo: estado con color y
 * evento arriba, intentos y hora siempre visibles; el detalle (error,
 * stacktrace, payload) se despliega al tocarla — igual que la fila
 * expandible de la tabla de escritorio.
 */
function TarjetaTrabajoCola({
  trabajo: j, expandido, onToggle,
}: {
  trabajo: TrabajoDeCola
  expandido: boolean
  onToggle: () => void
}) {
  const estado = ESTILO_ESTADO_COLA[j.state] ?? ESTILO_ESTADO_COLA.waiting
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expandido}
      className="w-full text-left bg-white border border-slate-200 rounded-xl p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-bold text-slate-900">#{String(j.id)}</div>
          {(j.model || j.action) && (
            <div className="text-[10px] text-slate-500 font-black uppercase tracking-wider truncate">
              {j.model || '—'} {j.action ? `/${j.action}` : ''}
            </div>
          )}
        </div>
        <span className={cn('px-2 py-0.5 rounded-md border text-[10px] font-black shrink-0', estado.clase)}>
          {estado.etiqueta}
        </span>
      </div>

      <div className="mt-1.5 text-[11px] text-slate-500 truncate">
        {j.failedReason || j.name}
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px] font-bold">
        <span className="text-slate-500">Intentos: <span className="text-slate-900">{j.attemptsMade ?? '-'}</span></span>
        <span className="text-slate-500">
          {j.timestamp
            ? formatHoraBogota(j.timestamp, { hour: '2-digit', minute: '2-digit', hour12: true })
            : '-'}
        </span>
      </div>

      {expandido && (
        <div className="mt-2 border-t border-slate-100 pt-2 space-y-2">
          {j.failedReason && (
            <div className="text-[11px] font-bold text-rose-700 whitespace-pre-wrap">{j.failedReason}</div>
          )}
          {Array.isArray(j.stacktrace) && j.stacktrace.length > 0 && (
            <div>
              <div className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Stacktrace</div>
              <pre className="text-[10px] text-slate-700 whitespace-pre-wrap">{j.stacktrace.join('\n')}</pre>
            </div>
          )}
          {typeof j.data !== 'undefined' && (
            <div>
              <div className="text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1">Payload</div>
              <pre className="text-[10px] text-slate-800 bg-slate-50 border border-slate-200 rounded-md p-2 overflow-x-auto">
                {JSON.stringify(j.data, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </button>
  )
}
