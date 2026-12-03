'use client'

import { Skeleton } from '@/components/ui/Skeleton'
import { estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import Paginador from '@/components/ui/Paginador'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Database, Cloud, RefreshCw, HardDrive, ShieldCheck, Clock, Download, Loader2, AlertTriangle } from 'lucide-react'
import Tooltip from '@/components/ui/Tooltip'
import { apiRequest } from '@/lib/api/api'
import { exportService } from '@/services/export-service'

type BackupEstado = 'EXITOSO' | 'FALLIDO' | 'EN_PROCESO'
type BackupTipo = 'MANUAL' | 'PROGRAMADO'

type BackupRun = {
  id: string
  tipo: BackupTipo
  destino: 'LOCAL'
  estado: BackupEstado
  filePath?: string | null
  fileSize?: number | null
  startedAt: string
  finishedAt?: string | null
  durationMs?: number | null
  error?: string | null
  metadata?: { artifacts?: { dump?: { path?: string }; xlsx?: { path?: string } } } | null
}

const hayVolcado = (r: BackupRun) => r.estado === 'EXITOSO' &&
  Boolean(r.metadata?.artifacts?.dump?.path || r.filePath?.endsWith('.dump'))
const hayExcel = (r: BackupRun) => r.estado === 'EXITOSO' &&
  Boolean(r.metadata?.artifacts?.xlsx?.path)

const BackupsSistemaPage = () => {

  /*
   * `config` lo manda `GET /backup/status` y aquí se descartaba: el tipo solo
   * declaraba `lastRun`, así que `pgDumpDisponible` se perdía al llegar.
   */
  const [status, setStatus] = useState<{
    lastRun: BackupRun | null
    config?: {
      backupDir?: string | null
      pgDumpPath?: string | null
      pgDumpDisponible?: boolean | null
      pgDumpVersion?: string | null
      pgDumpError?: string | null
    } | null
  } | null>(null)
  const [history, setHistory] = useState<BackupRun[]>([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  /**
   * El respaldo generado en ESTA sesión, para ofrecer su descarga al momento.
   *
   * No es un adorno: el archivo se queda en el disco del servidor y en Render
   * ese disco es efímero. Un respaldo que no se descarga hoy no existe mañana,
   * así que en cuanto se genera la pantalla lo pone delante en vez de dejarlo
   * esperando en una fila del historial.
   */
  const [recienGenerado, setRecienGenerado] = useState<BackupRun | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checkingIntegrity, setCheckingIntegrity] = useState(false)
  const [integrity, setIntegrity] = useState<{ todoEnOrden: boolean; problemas: string[]; revisadoEn?: string } | null>(null)

  const lastRun = status?.lastRun ?? null

  const formatBytes = useCallback((bytes?: number | null) => {
    if (!bytes || bytes <= 0) return null
    const mb = bytes / (1024 * 1024)
    if (mb < 1024) return `${mb.toFixed(1)} MB`
    const gb = mb / 1024
    return `${gb.toFixed(2)} GB`
  }, [])

  const formatDateTime = useCallback((iso?: string | null) => {
    if (!iso) return '—'
    const d = new Date(iso)
    return d.toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  }, [])

  const lastRunLabel = useMemo(() => {
    if (!lastRun) return 'Sin respaldos'
    const t = lastRun.finishedAt || lastRun.startedAt
    return formatDateTime(t)
  }, [formatDateTime, lastRun])

  const lastRunSize = useMemo(() => formatBytes(lastRun?.fileSize), [formatBytes, lastRun?.fileSize])
  /*
   * Un respaldo que dice EXITOSO pero no dejó volcado.
   *
   * `filePath` es la ruta del dump: viene en `null` cuando `pg_dump` no estaba.
   * Se mira junto al estado para no avisar de nada cuando el respaldo falló del
   * todo —ahí el mensaje de fallo ya se ve— ni cuando está en proceso.
   */
  const sinVolcado = lastRun?.estado === 'EXITOSO' && !lastRun?.filePath
  /*
   * Lo mismo, pero SIN tener que correr un respaldo primero.
   *
   * `sinVolcado` solo se sabe después del primer respaldo, y el caso real es el
   * contrario: una instalación nueva dice «Sin respaldos» y no avisa de nada,
   * así que el dueño se enteraría el día que necesite restaurar. El servidor
   * ahora ejecuta `pg_dump --version` al pedir el estado y contesta si está.
   *
   * `=== false` a propósito, no `!`: mientras el estado carga el campo es
   * `undefined`, y un `!undefined` pintaría la alarma en cada recarga.
   */
  const noHayPgDump = status?.config?.pgDumpDisponible === false

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [s, h] = await Promise.all([
        apiRequest<typeof status>('GET', '/backup/status', undefined, { cacheTTL: 0 }),
        apiRequest<{ items: BackupRun[] }>('GET', '/backup/history', undefined, { cacheTTL: 0, params: { limit: 20 } }),
      ])
      setStatus(s || null)
      setHistory(Array.isArray(h?.items) ? h.items : [])
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo cargar el estado de backups'))
      setStatus(null)
      setHistory([])
    } finally {
      setLoading(false)
    }
  }, [])

  const pageSize = 5
  const totalPages = useMemo(() => {
    const total = history.length
    return Math.max(1, Math.ceil(total / pageSize))
  }, [history.length])

  const pagedHistory = useMemo(() => {
    const safePage = Math.min(Math.max(1, page), totalPages)
    const start = (safePage - 1) * pageSize
    return history.slice(start, start + pageSize)
  }, [history, page, totalPages])

  useEffect(() => {
    loadAll()
    const interval = setInterval(loadAll, 30_000)
    return () => clearInterval(interval)
  }, [loadAll])

  useEffect(() => {
    setPage(1)
  }, [history.length])

  /** Cual descarga esta en curso, como `id:tipo`, o null si ninguna. */
  const [descargando, setDescargando] = useState<string | null>(null)

  const downloadArtifact = useCallback(async (id: string, type: 'dump' | 'xlsx') => {
    // Un dump pesa; si se vuelve a pulsar mientras baja, se pide dos veces.
    if (descargando) return
    const ext = type === 'xlsx' ? 'xlsx' : 'dump'
    setError(null)
    setDescargando(`${id}:${type}`)
    try {
      await exportService.downloadFile(`backup/${id}/download`, { type }, `backup_${id}.${ext}`)
    } catch (e) {
      const status = estadoDeError(e)
      if (status === 404) {
        setError(
          type === 'dump'
            ? 'El dump no está disponible. Para descargarlo, el servidor debe tener pg_dump configurado y el backup debe generar el archivo.'
            : 'El Excel no está disponible. Si el backup está EN_PROCESO espera a que termine; si falla, revisa el detalle del error y vuelve a ejecutar.',
        )
        return
      }
      setError(mensajeDeError(e, 'No se pudo descargar el archivo'))
    } finally {
      setDescargando(null)
    }
  }, [descargando])

  const runBackup = useCallback(async () => {
    setRunning(true)
    setError(null)
    try {
      /*
       * La respuesta se guarda, no se tira.
       *
       * `POST /backup/run` devuelve el registro recien creado, con su
       * `id`. Antes se descartaba y solo se recargaba la lista. Se guarda
       * para poder ofrecer la descarga EN EL MOMENTO: el archivo se queda
       * en el disco del servidor y en Render ese disco es efimero, asi que
       * un respaldo que no se descarga hoy no existe mañana.
       */
      const generado = await apiRequest<BackupRun>(
        'POST',
        '/backup/run',
        undefined,
        { cacheTTL: 0, timeout: 15 * 60 * 1000 },
      )
      if (generado?.id) setRecienGenerado(generado)
      await loadAll()
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo ejecutar el backup'))
    } finally {
      setRunning(false)
    }
  }, [loadAll])

  const verificarIntegridad = useCallback(async () => {
    setCheckingIntegrity(true)
    setError(null)
    try {
      const res = await apiRequest<{ todoEnOrden: boolean; problemas: string[]; revisadoEn: string }>(
        'GET',
        '/accounting/integridad',
        undefined,
        { cacheTTL: 0 },
      )
      setIntegrity(res)
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo verificar la integridad contable'))
    } finally {
      setCheckingIntegrity(false)
    }
  }, [])

  return (
    <div className="min-h-screen bg-slate-50/50 relative">
      {/* Background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-blue-400 opacity-20 blur-[100px]"></div>
      </div>

      <div className="p-8 space-y-8 max-w-[1600px] mx-auto relative z-10">
        <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between animate-in fade-in slide-in-from-bottom-4 duration-700">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 tracking-wide font-bold border border-slate-200 mb-2">
              <Database className="h-3.5 w-3.5" />
              <span>Gestión de backups</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight">
              <span className="text-blue-600">Respaldo y </span><span className="text-orange-500">Recuperación</span>
            </h1>
          </div>
        </header>
        <div className="grid gap-6 md:grid-cols-2 mb-8">
          <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-4">
                <div className="shrink-0 p-3 bg-slate-100 text-slate-600 rounded-xl group-hover:scale-110 transition-transform duration-300">
                  <HardDrive className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Servidor Local</h2>
                  <p className="text-xs text-slate-500 font-medium">Base de datos principal</p>
                </div>
              </div>
              {/*
                «Activo» solo si el servidor contestó.

                Estaba escrito a mano, como el «Conectado» de la tarjeta de al
                lado: si `GET /backup/status` fallaba, la pantalla mostraba el
                error y, a su derecha, un punto verde diciendo que todo bien.
                Ahora sale del dato: si no hay estado, no se afirma nada.
              */}
              <div className="flex items-center gap-2">
                <div
                  className={`h-2 w-2 rounded-full ${
                    status ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                  }`}
                ></div>
                <span
                  className={`text-xs font-bold ${
                    status ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                >
                  {status ? 'Activo' : loading ? 'Comprobando…' : 'Sin datos'}
                </span>
              </div>
            </div>

            <div className="space-y-4">
              <div className="p-4 bg-slate-50/50 rounded-xl border border-slate-100">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs uppercase tracking-wider text-slate-500 font-bold">Último respaldo</span>
                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                </div>
                {/*
                  Un esqueleto del tamaño de la cifra, no la palabra
                  «Cargando...». El texto ocupa otro ancho que el dato, asi
                  que la tarjeta daba un salto al llegar; y «Cargando» en el
                  sitio de una fecha se lee como si fuera el valor.
                */}
                {loading ? (
                  <Skeleton className="h-7 w-40" />
                ) : (
                  <div className="text-xl font-bold text-slate-900">
                    {lastRunLabel}
                  </div>
                )}
                <div className="text-xs text-slate-400 mt-1 font-medium">
                  {lastRunSize ? `Tamaño: ${lastRunSize}` : 'Tamaño: —'}
                  {sinVolcado ? ' · sin volcado SQL' : null}
                </div>
                {/*
                  Si este servidor puede generar el volcado SQL, dicho ANTES de
                  que haga falta y comprobado de verdad: el servidor ejecuta
                  `pg_dump --version` al pedir el estado. La ruta configurada no
                  dice nada —por defecto es «pg_dump», o sea «búscalo en el
                  PATH»—, y si no está ahí el respaldo sale EXITOSO con el Excel
                  y sin la parte con la que se restaura la base.

                  Medido en producción el 2026-11-25: está, y es
                  `pg_dump (PostgreSQL) 18.7 (Debian 18.7-1.pgdg12+5)`. No hay
                  que configurar `PG_DUMP_PATH`.
                */}
                {noHayPgDump ? (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                    Este servidor no puede generar el volcado SQL: no encuentra
                    <code className="mx-1 rounded bg-amber-100 px-1">pg_dump</code>
                    en
                    <code className="mx-1 rounded bg-amber-100 px-1">
                      {status?.config?.pgDumpPath || 'pg_dump'}
                    </code>
                    . Sin ese volcado no hay respaldo restaurable. Revisa la variable
                    <code className="mx-1 rounded bg-amber-100 px-1">PG_DUMP_PATH</code>
                    en el servidor.
                  </p>
                ) : status?.config?.pgDumpVersion ? (
                  <p className="mt-2 text-xs font-medium text-slate-400">
                    Volcado SQL disponible · {status.config.pgDumpVersion}
                  </p>
                ) : null}
                {/*
                  El aviso del servidor, que antes se tiraba. `POST /backup/run`
                  contesta `estado: EXITOSO` si el Excel se generó: el volcado es
                  opcional a propósito. El campo ya llegaba y ya estaba tipado;
                  solo faltaba enseñarlo.
                */}
                {/*
                  El error crudo del servidor, SALVO cuando repite lo que el
                  aviso de arriba ya dijo mejor.

                  Visto en pantalla: con `pg_dump` ausente se apilaban tres
                  parrafos ambar diciendo lo mismo -el aviso propio, este error
                  («[pg_dump no disponible] No se encontro pg_dump…») y la nota
                  del Excel-. Tres veces el mismo mensaje se lee peor que una.
                */}
                {lastRun?.error &&
                !(noHayPgDump && /pg_dump/i.test(lastRun.error)) ? (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                    {lastRun.error}
                  </p>
                ) : null}
                {sinVolcado ? (
                  <p className="mt-2 text-xs font-medium text-amber-700">
                    Esta ejecución no dejó un volcado. No la uses para restaurar la base.
                  </p>
                ) : null}
              </div>

              <button
                onClick={runBackup}
                disabled={running}
                className="w-full py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 transition-all duration-300 flex items-center justify-center gap-2 group/btn disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4 group-hover/btn:rotate-180 transition-transform duration-500" />
                {running ? 'Ejecutando...' : 'Forzar respaldo manual'}
              </button>

              {/*
                Recién generado: descárgalo ya.

                El respaldo se escribe en el disco del servidor, y en Render ese
                disco es efímero: en el próximo despliegue el archivo deja de
                estar y la descarga pasa a dar 404. Antes el botón generaba el
                respaldo y no decía nada más; la descarga quedaba en una fila
                del historial, que es justo donde no se mira.
              */}
              {recienGenerado && recienGenerado.estado === 'EXITOSO' ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <p className="text-xs font-bold text-emerald-800">
                    Respaldo generado. Descárgalo ahora.
                  </p>
                  <p className="mt-1 text-xs font-medium text-emerald-700">
                    El archivo vive en el disco de este servidor y desaparece en
                    el próximo despliegue. Si no lo guardas en tu equipo, no
                    queda copia.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => downloadArtifact(recienGenerado.id, 'dump')}
                      disabled={!hayVolcado(recienGenerado) || descargando !== null}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {descargando === `${recienGenerado.id}:dump` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Volcado SQL
                    </button>
                    {hayExcel(recienGenerado) && <button
                      type="button"
                      onClick={() => downloadArtifact(recienGenerado.id, 'xlsx')}
                      disabled={descargando !== null}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {descargando === `${recienGenerado.id}:xlsx` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Excel
                    </button>}
                  </div>
                  {!recienGenerado.filePath ? (
                    <p className="mt-2 text-xs font-semibold text-amber-800">
                      Este registro no tiene un volcado para restaurar PostgreSQL.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-4">
                <div className="shrink-0 p-3 bg-sky-50 text-sky-600 rounded-xl group-hover:scale-110 transition-transform duration-300">
                  <Cloud className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Copia fuera del servidor
                  </h2>
                  <p className="text-xs text-slate-500 font-medium">
                    Dónde queda el respaldo
                  </p>
                </div>
              </div>
              {/*
                Esta tarjeta decía «Nube VPS · Respaldo remoto · Conectado», con
                un punto verde parpadeando y un escudo, y bajo «Última
                sincronización» repetía la fecha del respaldo LOCAL.

                Nada de eso existía. Comprobado en el código: el enum
                `BackupDestino` tiene **un solo valor**, `LOCAL`, y no hay en
                todo el módulo de respaldos una sola línea que suba un archivo a
                ningún sitio —ni S3, ni SFTP, ni VPS—. O sea que la pantalla le
                decía al dueño que tenía una copia fuera del servidor de su
                financiera cuando no la tiene.

                En una pantalla de respaldos esa es la frase más cara de
                equivocar, y encima se juntaba con que el disco de Render es
                efímero. Así que la tarjeta pasa a decir lo que de verdad pasa.
              */}
              <div className="flex items-center gap-2">
                <div className="h-2 w-2 rounded-full bg-amber-500"></div>
                <span className="text-xs font-bold text-amber-600">
                  No configurada
                </span>
              </div>
            </div>

            <div className="space-y-4">
              <div className="p-4 bg-amber-50/60 rounded-xl border border-amber-100">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs uppercase tracking-wider text-amber-700 font-bold">
                    Dónde se guarda
                  </span>
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                </div>
                <p className="text-sm font-bold text-slate-900">
                  Solo en el disco de este servidor
                </p>
                <p className="mt-1 text-xs font-medium text-slate-500">
                  El respaldo se escribe en{' '}
                  <code className="rounded bg-white/70 px-1">
                    {status?.config?.backupDir || 'la carpeta de respaldos'}
                  </code>
                  . El sistema no tiene ningún destino remoto configurado: no se
                  sube a ninguna parte.
                </p>
                <p className="mt-2 text-xs font-semibold text-amber-800">
                  En Render el disco es efímero: en cada despliegue o reinicio
                  estos archivos desaparecen. Para conservar una copia hay que
                  descargarla desde el historial en cuanto se genera.
                </p>
                <p className="mt-2 text-xs font-medium text-slate-500">
                  El PostgreSQL administrado de Render hace además sus propias
                  copias automáticas: ese es el plan de recuperación ante un
                  desastre. Esto de aquí es «llevarme una copia».
                </p>
              </div>

              <div className="pt-1">
                <span className="text-xs uppercase tracking-wider text-slate-500 font-bold">
                  Integridad contable
                </span>
              </div>

              <button
                onClick={verificarIntegridad}
                disabled={checkingIntegrity}
                className="w-full py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 transition-all duration-300 flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Cloud className={`h-4 w-4 ${checkingIntegrity ? 'animate-pulse' : ''}`} />
                {checkingIntegrity ? 'Verificando…' : 'Verificar integridad'}
              </button>

              {integrity && (
                <div
                  className={`rounded-xl border p-3 text-xs ${
                    integrity.todoEnOrden
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {integrity.todoEnOrden ? (
                    <div className="font-bold flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0" />
                      <span>Contabilidad íntegra: el libro cuadra y las cajas coinciden.</span>
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <div className="font-bold mb-1">
                        Se encontraron {integrity.problemas.length} problema(s):
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 break-words">
                        {integrity.problemas.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Tabla Historial - Desktop */}
        <section className="hidden md:block bg-white rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100 overflow-hidden">
          <div className="p-6 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">Historial de Operaciones</h3>
            <p className="text-sm text-slate-500 font-medium">Registro de las últimas actividades de respaldo.</p>
            {error && <p className="text-sm text-rose-600 font-bold mt-2">{error}</p>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">

              <thead className="bg-slate-50/50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-6 py-4 font-bold tracking-wider">Fecha</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Tipo</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Destino</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Estado</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Descargas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedHistory.map((r) => {
                  const estadoClass =
                    r.estado === 'EXITOSO'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                      : r.estado === 'FALLIDO'
                        ? 'bg-rose-50 text-rose-700 border-rose-100'
                        : 'bg-amber-50 text-amber-700 border-amber-100'
                  const tipoLabel = r.tipo === 'MANUAL' ? 'Manual' : 'Programado'
                  const canDownloadDump = hayVolcado(r)
                  const canDownloadExcel = hayExcel(r)
                  const bajandoDump = descargando === `${r.id}:dump`
                  const bajandoExcel = descargando === `${r.id}:xlsx`
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4 text-slate-900 font-medium">{formatDateTime(r.finishedAt || r.startedAt)}</td>
                      <td className="px-6 py-4 text-slate-600">{tipoLabel}</td>
                      <td className="px-6 py-4 text-slate-600">Local</td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${estadoClass}`}>{r.estado}</span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <Tooltip texto="Copia completa de la base de datos, para restaurarla">
                            <button
                              type="button"
                              aria-busy={bajandoDump}
                              onClick={() => downloadArtifact(r.id, 'dump')}
                              disabled={!canDownloadDump || descargando !== null}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 transition-all disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-slate-600 disabled:hover:border-slate-200"
                            >
                              {bajandoDump ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                              {bajandoDump ? 'Descargando…' : 'Dump'}
                            </button>
                          </Tooltip>
                          {canDownloadExcel && <Tooltip texto="Los datos del respaldo en una hoja de cálculo">
                            <button
                              type="button"
                              aria-busy={bajandoExcel}
                              onClick={() => downloadArtifact(r.id, 'xlsx')}
                              disabled={!canDownloadExcel || descargando !== null}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 transition-all disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-slate-600 disabled:hover:border-slate-200"
                            >
                              {bajandoExcel ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                              {bajandoExcel ? 'Descargando…' : 'Excel'}
                            </button>
                          </Tooltip>}
                        </div>
                      </td>
                    </tr>
                  )
                })}

                {!loading && history.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-6 py-6 text-center text-slate-400 font-bold">Sin historial</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {!loading && history.length > 0 && (
            <div className="p-4 border-t border-slate-100">
              <Paginador
                pagina={Math.min(page, totalPages)}
                totalPaginas={totalPages}
                onCambiar={setPage}
                className="mt-0"
              />
            </div>
          )}
        </section>

        {/* Vista de Cards - Móvil */}
        <section className="md:hidden space-y-4">

          <div className="bg-white rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100 p-4">
            <h3 className="text-base font-bold text-slate-900 mb-1">Historial de Operaciones</h3>
            <p className="text-xs text-slate-500 font-medium">Registro de las últimas actividades de respaldo.</p>
          </div>

          {error && (
            <div className="bg-white rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100 p-4 text-sm font-bold text-rose-600">
              {error}
            </div>
          )}

          {pagedHistory.map((r) => {
            const estadoClass =
              r.estado === 'EXITOSO'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                : r.estado === 'FALLIDO'
                  ? 'bg-rose-50 text-rose-700 border-rose-100'
                  : 'bg-amber-50 text-amber-700 border-amber-100'
            const tipoLabel = r.tipo === 'MANUAL' ? 'Manual' : 'Programado'
            const canDownloadDump = hayVolcado(r)
            const canDownloadExcel = hayExcel(r)
            const bajandoDump = descargando === `${r.id}:dump`
            const bajandoExcel = descargando === `${r.id}:xlsx`

            return (
              <div key={r.id} className="bg-white rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100 p-4">
                <div className="flex items-start justify-between mb-3 pb-3 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">Fecha</div>
                    <div className="font-bold text-slate-900">{formatDateTime(r.finishedAt || r.startedAt)}</div>
                  </div>
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${estadoClass}`}>{r.estado}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">Tipo</div>
                    <div className="text-sm font-medium text-slate-600">{tipoLabel}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">Destino</div>
                    <div className="text-sm font-medium text-slate-600">Local</div>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Tooltip texto="Copia completa de la base de datos, para restaurarla">
                    <button
                      type="button"
                      aria-busy={bajandoDump}
                      onClick={() => downloadArtifact(r.id, 'dump')}
                      disabled={!canDownloadDump || descargando !== null}
                      className="py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-slate-600 disabled:hover:border-slate-200"
                    >
                      {bajandoDump ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      {bajandoDump ? 'Descargando…' : 'Dump'}
                    </button>
                  </Tooltip>
                  {canDownloadExcel && <Tooltip texto="Los datos del respaldo en una hoja de cálculo">
                    <button
                      type="button"
                      aria-busy={bajandoExcel}
                      onClick={() => downloadArtifact(r.id, 'xlsx')}
                      disabled={!canDownloadExcel || descargando !== null}
                      className="py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-slate-600 disabled:hover:border-slate-200"
                    >
                      {bajandoExcel ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      {bajandoExcel ? 'Descargando…' : 'Excel'}
                    </button>
                  </Tooltip>}
                </div>
              </div>
            )
          })}

          {!loading && history.length === 0 && (
            <div className="bg-white rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100 p-4 text-center text-sm font-bold text-slate-400">
              Sin historial
            </div>
          )}

          {!loading && history.length > 0 && (
            <div className="bg-white rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100 p-4">
              <Paginador
                pagina={Math.min(page, totalPages)}
                totalPaginas={totalPages}
                onCambiar={setPage}
                className="mt-0"
              />
            </div>
          )}
        </section>

      </div>
    </div>
  )
}

export default BackupsSistemaPage
