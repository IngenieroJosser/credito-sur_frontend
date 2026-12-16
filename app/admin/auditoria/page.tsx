'use client'

import BarraDeFiltros from '@/components/filtros/BarraDeFiltros'
import React, { useEffect, useState, useCallback } from 'react'
import { useMemo } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { Shield, Search, Clock, User, AlertCircle, Calendar, Eye, Laptop } from 'lucide-react'
import Paginador from '@/components/ui/Paginador'
import { auditoriaService, type RegistroAuditoria } from '@/services/auditoria-service'
import { routesService, type Route } from '@/services/routes-service'
import { cn } from '@/lib/utils'
import { exportService } from '@/services/export-service'
import { toast } from 'sonner'
import { ExportButton } from '@/components/ui/ExportButton'
import { usePermission } from '@/hooks/usePermission'
import { SkeletonTabla } from '@/components/ui/Skeleton'

import { mensajeDeError } from '@/lib/mensaje-de-error'
import { Modal } from '@/components/ui/Modal'
import CambiosCliente from '@/components/auditoria/CambiosCliente'
import CambiosGenerales from '@/components/auditoria/CambiosGenerales'
import { formatRoleLabel, humanizeEnumLabel } from '@/lib/display-labels'
import Tooltip from '@/components/ui/Tooltip'

import GrupoDeFiltros from '@/components/filtros/GrupoDeFiltros'
const AuditoriaSistemaPage = () => {
  const { can, canForPath } = usePermission()
  const permitido = useMemo(
    () => can('AUDIT_VIEW') || canForPath('/admin/auditoria') || canForPath('/auditoria'),
    [can, canForPath],
  )
  const [busqueda, setBusqueda] = useState('')
  const [termino, setTermino] = useState('')
  const solicitud = React.useRef(0)
  const cargado = React.useRef(false)
  const [filtroNivel, setFiltroNivel] = useState<
    'TODOS' | 'INFORMATIVO' | 'ADVERTENCIA' | 'CRITICO'
  >('TODOS')
  const [selectedLog, setSelectedLog] = useState<LogItem | null>(null)
  const [logs, setLogs] = useState<LogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filtroRuta, setFiltroRuta] = useState<string>('Todas')
  const [rutas, setRutas] = useState<Route[]>([])
  // Paginación
  const [pagina, setPagina] = useState(1)
  const [totalPaginas, setTotalPaginas] = useState(1)
  const [totalRegistros, setTotalRegistros] = useState(0)
  const [eventosHoy, setEventosHoy] = useState(0)
  // Registros por pagina. El listado es de lectura y cada fila es ancha:
  // cinco caben sin desbordar la tarjeta ni obligar a desplazar la pagina.
  const LIMITE = 5

  interface LogItem {
    id: string
    usuario: string
    rol: string
    /** La acción en español, resuelta por el backend. */
    frase: string
    accion: string
    modulo: string
    detalle: string
    fecha: string
    ip: string
    nivel: 'INFORMATIVO' | 'ADVERTENCIA' | 'CRITICO'
    /** El registro completo, para el modal de detalle (valores anterior/posterior). */
    registro: RegistroAuditoria
  }

  const deriveNivel = (accion: string): LogItem['nivel'] => {
    const a = (accion || '').toUpperCase()
    if (a.includes('FALLIDO') || a.includes('ERROR') || a.includes('RECHAZ')) return 'ADVERTENCIA'
    if (a.includes('APROBAR') || a.includes('ELIMINAR') || a.includes('CERRAR')) return 'CRITICO'
    return 'INFORMATIVO'
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setTermino(busqueda.trim())
      setPagina(1)
    }, 350)
    return () => clearTimeout(timer)
  }, [busqueda])

  useEffect(() => {
    if (!permitido) return
    let activo = true
    routesService.getAll({ limit: 1000 }).then(res => {
      if (activo) setRutas(res.data ?? [])
    }).catch(e => {
      if (activo) toast.error(mensajeDeError(e, 'No se pudieron cargar las rutas'))
    })
    return () => { activo = false }
  }, [permitido])

  const cargarDatos = useCallback(async () => {
    if (!permitido) return
    const peticion = ++solicitud.current
    try {
      setLoading(true)
      setError(null)
      const registrosResp = await auditoriaService.obtenerRegistrosPaginados(pagina, LIMITE, {
        search: termino, nivel: filtroNivel, rutaId: filtroRuta,
      })
      if (peticion !== solicitud.current) return
      cargado.current = true
      const registros = registrosResp.registros ?? registrosResp
      const total = registrosResp.total ?? registros.length
      const totPag = registrosResp.totalPaginas ?? 1
      setTotalRegistros(total)
      setTotalPaginas(totPag)
      // El indicador "Eventos hoy" lo calcula el backend sobre todo el
      // historial con el día operativo Bogotá; la página visible no basta.
      setEventosHoy(registrosResp.totalHoy ?? 0)
      const items: LogItem[] = registros.map((r: RegistroAuditoria) => ({
        id: r.id,
        // Sin usuario ni usuarioId el evento es del sistema (mora, procesos
        // automáticos): se muestra como tal en vez de un identificador vacío.
        usuario: r.usuario
          ? `${r.usuario.nombres} ${r.usuario.apellidos}`
          : r.usuarioId || 'Sistema',
        // El rol se muestra con su nombre en español («Super Administrador»),
        // nunca el enum crudo con guiones bajos.
        rol: formatRoleLabel(r.rolUsuario || r.usuario?.rol || (r.usuarioId ? 'DESCONOCIDO' : 'SISTEMA')),
        frase: r.frase || humanizeEnumLabel(r.accion),
        accion: r.accion,
        // La entidad llega como enum o texto suelto («PRESTAMO», 'Prestamo'):
        // se muestra en español, nunca en mayusculas.
        modulo: humanizeEnumLabel(r.entidad) || r.entidad,
        // El nombre de la entidad ("Crédito P-0012 — Juan Pérez") antes que
        // el UUID; el endpoint sigue teniendo prioridad porque describe la
        // operación real invocada.
        detalle: r.endpoint
          ? `${r.endpoint}`
          : r.entidadNombre || r.entidadId || '',
        fecha: r.creadoEn,
        ip: r.direccionIP || '',
        nivel: deriveNivel(r.accion),
        registro: r,
      }))
      setLogs(items)
    } catch (error) {
      if (peticion !== solicitud.current) return
      setLogs([])
      setTotalRegistros(0)
      setTotalPaginas(1)
      setError(mensajeDeError(error, 'No se pudo cargar auditoría'))
    } finally {
      if (peticion === solicitud.current) setLoading(false)
    }
  }, [pagina, filtroNivel, filtroRuta, termino, permitido])

  useEffect(() => {
    cargarDatos()
  }, [cargarDatos])

  // Tiempo real: refrescar log cuando haya actividad en el sistema
  useRealtimeData(
    [
      'usuarios_actualizados',
      'prestamos_actualizados',
      'pagos_actualizados',
      'clientes_actualizados',
      'dashboards_actualizados',
    ],
    cargarDatos,
  )

  const handleExportExcel = async () => {
    try {
      await exportService.exportAudit('excel')
      toast.success('Log de auditoría Excel descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar log de auditoría'))
    }
  }
  const handleExportPDF = async () => {
    try {
      await exportService.exportAudit('pdf')
      toast.success('Log de auditoría PDF descargado')
    } catch (error) {
      toast.error(mensajeDeError(error, 'Error al exportar log de auditoría'))
    }
  }

  const logsFiltrados = logs

  const alertasCriticas = logs.filter((l) => l.nivel === 'CRITICO').length
  const usuariosActivos = new Set(logs.map((l) => l.usuario)).size

  const formatDate = (dateString: string) => {
    const date = new Date(dateString)
    return new Intl.DateTimeFormat('es-CO', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date)
  }

  /**
   * Un bloque JSON del registro (valor anterior, nuevo o cambios). Solo se
   * pinta cuando tiene contenido: la mayoria de los eventos no guardan
   * valores y un bloque vacio solo hace ruido.
   */
  const renderJsonAuditoria = (
    titulo: string,
    valor: RegistroAuditoria['valoresAnteriores'],
  ) => {
    if (!valor || typeof valor !== 'object' || Object.keys(valor).length === 0) {
      return null
    }
    return (
      <div className="space-y-2">
        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
          {titulo}
        </span>
        <pre className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-xs text-slate-600 overflow-auto max-h-56 whitespace-pre-wrap break-words">
          {JSON.stringify(valor, null, 2)}
        </pre>
      </div>
    )
  }

  const getNivelBadge = (nivel: string) => {
    switch (nivel) {
      case 'CRITICO':
        return 'bg-rose-50 text-rose-700 border-rose-100'
      case 'ADVERTENCIA':
        return 'bg-amber-50 text-amber-700 border-amber-100'
      case 'INFORMATIVO':
        return 'bg-blue-50 text-blue-700 border-blue-100'
      default:
        return 'bg-slate-50 text-slate-700 border-slate-100'
    }
  }

  if (!permitido) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 font-bold border border-slate-200">
            <Shield className="h-3.5 w-3.5" />
            <span>Acceso no autorizado</span>
          </div>
          <p className="mt-4 text-slate-500 font-medium">No tienes permisos para ver Auditoría.</p>
        </div>
      </div>
    )
  }

  // La primera pintada ya tiene la forma de la pantalla: antes salia en
  // blanco y daba un salto al llegar los datos.
  if (loading && !cargado.current) {
    return (
      <div className="p-4 sm:p-6">
        <SkeletonTabla />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Fondo arquitectónico standard */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-slate-400 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 w-full px-6 md:px-8 py-8 space-y-8">
        <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between animate-in fade-in slide-in-from-bottom-4 duration-700">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 tracking-wide font-bold border border-slate-200">
              <Shield className="h-3.5 w-3.5" />
              <span>Auditoría del Sistema</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight">
              <span className="text-blue-600">Trazabilidad de </span>
              <span className="text-orange-500">Eventos</span>
            </h1>
            <p className="text-slate-500 mt-2 font-medium text-sm max-w-2xl">
              Registro inmutable de todas las acciones críticas, cambios de configuración y
              movimientos financieros.
            </p>
          </div>
          <div className="flex gap-3">
            <ExportButton
              label="Exportar "
              onExportExcel={handleExportExcel}
              onExportPDF={handleExportPDF}
            />
          </div>
        </header>

        {/* Tarjetas de Resumen */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center gap-4">
              <div className="shrink-0 p-3 bg-blue-50 rounded-xl text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-all duration-300 border border-blue-100">
                <Clock className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Eventos Hoy
                </p>
                <h3 className="text-3xl font-bold text-slate-900 tracking-tight">{eventosHoy}</h3>
              </div>
            </div>
          </div>
          <div className="bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center gap-4">
              <div className="shrink-0 p-3 bg-rose-50 rounded-xl text-rose-600 group-hover:bg-rose-600 group-hover:text-white transition-all duration-300 border border-rose-100">
                <AlertCircle className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Alertas críticas en página
                </p>
                <h3 className="text-3xl font-bold text-slate-900 tracking-tight">
                  {alertasCriticas}
                </h3>
              </div>
            </div>
          </div>
          <div className="bg-white/80 backdrop-blur-sm p-6 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center gap-4">
              <div className="shrink-0 p-3 bg-sky-50 rounded-xl text-primary group-hover:bg-primary group-hover:text-white transition-all duration-300 border border-sky-100">
                <User className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Usuarios en página
                </p>
                <h3 className="text-3xl font-bold text-slate-900 tracking-tight">
                  {usuariosActivos}
                </h3>
              </div>
            </div>
          </div>
        </div>

        {/* Filtros y Tabla */}
        <section className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300">
          {/*
            Medido a 1366 de ancho: el grupo de Ruta tenia 231 px y pedia 247,
            asi que se partia en tres lineas (83 px de alto) compitiendo con
            el buscador y con los niveles.

            Y los niveles salian en crudo: «TODOS», «INFORMATIVO»,
            «ADVERTENCIA», «CRITICO», el enum tal cual en mayusculas. Ahora
            se leen como palabras.
          */}
          <div className="border-b border-slate-100 bg-slate-50/50 p-6">
            <BarraDeFiltros
              className="border-0 bg-transparent p-0 shadow-none sm:bg-transparent sm:backdrop-blur-none"
              buscador={
                <div className="buscador-3d">
                  <Search className="icon h-4 w-4" />
                  <input
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                    aria-label="Buscar en auditoría"
                    placeholder="Buscar usuario, acción o cliente..."
                    className="buscador-3d-input"
                  />
                </div>
              }
            >
              <GrupoDeFiltros
                sinMarco
                nombre="Nivel"
                valor={filtroNivel}
                onChange={v => { setPagina(1); setFiltroNivel(v as typeof filtroNivel) }}
                opciones={[
                  { id: 'TODOS', label: 'Todos' },
                  { id: 'INFORMATIVO', label: 'Informativo' },
                  { id: 'ADVERTENCIA', label: 'Advertencia' },
                  { id: 'CRITICO', label: 'Crítico' },
                ]}
              />

              {/*
                * Las rutas del filtro salen de las rutas que hay, no de una
                * lista escrita a mano.
                *
                * Aqui estaban los cuatro nombres —«Ruta Centro», «Ruta
                * Norte», «Ruta Este», «Ruta Sur - Expansion»— cruzados contra
                * las reales con un `.filter`. La pantalla ya cargaba las
                * rutas de verdad en `rutas` para traducir los ids de los
                * registros, asi que una ruta nueva salia en la tabla y NO se
                * podia filtrar.
                */}
              <GrupoDeFiltros
                sinMarco
                nombre="Ruta"
                valor={filtroRuta}
                onChange={v => { setPagina(1); setFiltroRuta(v) }}
                opciones={[
                  { id: 'Todas', label: 'Todas' },
                  ...rutas
                    .filter(r => r.nombre)
                    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
                    .map(r => ({ id: r.id, label: r.nombre })),
                ]}
              />
            </BarraDeFiltros>
          </div>

          {/* Tabla - Desktop */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-100">
                <tr>
                  <th className="px-6 py-4 font-bold tracking-wider">Fecha / Hora</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Usuario</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Módulo / Acción</th>
                  <th className="px-6 py-4 font-bold tracking-wider">ID</th>
                  <th className="px-6 py-4 font-bold tracking-wider text-center">Nivel</th>
                  <th className="px-6 py-4 font-bold tracking-wider text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {logsFiltrados.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/80 transition-colors group">
                    <td className="px-6 py-4 whitespace-nowrap text-slate-500">
                      <div className="flex items-center gap-2 font-mono text-xs font-medium">
                        <Calendar className="h-3.5 w-3.5 text-slate-400 group-hover:text-slate-600 transition-colors" />
                        {formatDate(log.fecha)}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-xl bg-slate-100 flex items-center justify-center text-xs font-bold text-slate-600 group-hover:bg-slate-900 group-hover:text-white transition-colors uppercase border border-slate-200">
                          {log.usuario.charAt(0)}
                        </div>
                        <div>
                          <div className="font-bold text-slate-900">{log.usuario}</div>
                          <div className="text-xs text-slate-500 font-medium">{log.rol}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col">
                        <span className="font-bold text-slate-900">
                          {log.frase}
                        </span>
                        <span className="text-xs text-slate-400 font-medium">
                          {log.modulo}
                        </span>
                      </div>
                    </td>
                    <Tooltip texto={(log.detalle) || ''}><td
                      className="px-6 py-4 max-w-xs truncate text-slate-600 font-medium"
                    >
                      {log.detalle}
                    </td></Tooltip>
                    <td className="px-6 py-4 text-center">
                      <span
                        className={cn(
                          'inline-flex px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wide uppercase border',
                          getNivelBadge(log.nivel),
                        )}
                      >
                        {log.nivel}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <Tooltip texto="Ver Detalle">
                        <button aria-label="Ver detalle"
                          onClick={() => setSelectedLog(log)}
                          className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Vista de Cards - Móvil */}
          <div className="md:hidden space-y-4 p-4">
            {logsFiltrados.map((log) => (
              <div
                key={log.id}
                className="bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4"
              >
                {/* Fecha y Usuario */}
                <div className="flex items-start justify-between mb-3 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className="h-10 w-10 rounded-xl bg-slate-100 flex items-center justify-center text-xs font-bold text-slate-600 uppercase border border-slate-200 flex-shrink-0">
                      {log.usuario.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-slate-900 truncate">{log.usuario}</div>
                      <div className="text-xs text-slate-500 font-medium">{log.rol}</div>
                    </div>
                  </div>
                  <span
                    className={cn(
                      'inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase border flex-shrink-0 ml-2',
                      getNivelBadge(log.nivel),
                    )}
                  >
                    {log.nivel}
                  </span>
                </div>

                {/* Módulo/Acción */}
                <div className="mb-3 pb-3 border-b border-slate-100">
                  <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">
                    Módulo / Acción
                  </div>
                  <div className="font-bold text-slate-900">{log.frase}</div>
                  <div className="text-xs text-slate-400 font-medium mt-0.5">
                    {log.modulo}
                  </div>
                </div>

                {/* Detalle */}
                <div className="mb-3 pb-3 border-b border-slate-100">
                  <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">
                    Detalle
                  </div>
                  <div className="text-sm text-slate-600 font-medium break-words">
                    {log.detalle}
                  </div>
                </div>

                {/* Fecha y Acción */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    {formatDate(log.fecha)}
                  </div>
                  <button
                    onClick={() => setSelectedLog(log)}
                    className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Ver detalle
                  </button>
                </div>
              </div>
            ))}
          </div>

          {logsFiltrados.length === 0 && (
            <div className="py-16 text-center">
              <div className="shrink-0 inline-flex p-4 rounded-full bg-slate-50 mb-4 border border-slate-100">
                <Search className="h-8 w-8 text-slate-300" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">No se encontraron registros</h3>
              <p className="text-slate-500 mt-1 font-medium">
                Intenta ajustar los términos de búsqueda o filtros.
              </p>
            </div>
          )}

          <div className="p-4 border-t border-slate-100 bg-slate-50/30">
            <Paginador
              pagina={pagina}
              totalPaginas={totalPaginas}
              onCambiar={setPagina}
              cargando={loading}
              resumen={`Mostrando ${logs.length} de ${totalRegistros} registros`}
              className="mt-0"
            />
          </div>
        </section>
      </div>

      {/* Modal de Detalle */}
      {selectedLog && (
        <Modal isOpen title="Detalle del evento" onClose={() => setSelectedLog(null)} size="lg">
            <div className="space-y-6">
              {/* Info Usuario */}
              <div className="flex items-center gap-4 p-4 bg-slate-50 rounded-xl border border-slate-100">
                <div className="h-12 w-12 rounded-xl bg-white flex items-center justify-center text-lg font-bold text-slate-700 shadow-sm border border-slate-200 uppercase">
                  {selectedLog.usuario.charAt(0)}
                </div>
                <div>
                  <div className="font-bold text-slate-900">{selectedLog.usuario}</div>
                  <div className="text-xs text-slate-500 font-medium flex items-center gap-2">
                    <span className="bg-slate-200 text-slate-600 px-2 py-0.5 rounded-md text-[10px] uppercase tracking-wider font-bold">
                      {selectedLog.rol}
                    </span>
                    <span className="flex items-center gap-1">
                      <Laptop className="h-3 w-3" />
                      {selectedLog.ip}
                    </span>
                  </div>
                </div>
              </div>

              {/* Grid de Detalles */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Fecha y Hora
                  </span>
                  <p className="font-medium text-slate-900 flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-slate-400" />
                    {formatDate(selectedLog.fecha)}
                  </p>
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Nivel
                  </span>
                  <div>
                    <span
                      className={cn(
                        'inline-flex px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wide uppercase border',
                        getNivelBadge(selectedLog.nivel),
                      )}
                    >
                      {selectedLog.nivel}
                    </span>
                  </div>
                </div>
                <div className="space-y-1 col-span-2">
                  <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Módulo / Acción
                  </span>
                  <p className="font-medium text-slate-900">
                    {selectedLog.modulo} <span className="text-slate-300">/</span>{' '}
                    {selectedLog.frase}
                  </p>
                  <p className="text-xs text-slate-400 font-medium">{humanizeEnumLabel(selectedLog.accion)}</p>
                </div>
              </div>

              {/* Detalle Texto */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Detalle del Registro
                </span>
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-sm text-slate-600 font-medium leading-relaxed">
                  {selectedLog.detalle}
                  {selectedLog.registro.entidadId && (
                    <p className="mt-2 text-[10px] font-mono text-slate-400 break-all">
                      ID: {selectedLog.registro.entidadId}
                    </p>
                  )}
                </div>
              </div>

              {selectedLog.accion === 'ACTUALIZAR_CLIENTE' ? (
                <CambiosCliente registro={selectedLog.registro} />
              ) : (
                <CambiosGenerales registro={selectedLog.registro} />
              )}

              {/*
                * El JSON crudo sigue disponible, pero como opcion técnica:
                * el usuario normal lee los cambios en la vista amigable de
                * arriba; el detalle completo queda a un clic para soporte.
                */}
              {[
                selectedLog.registro.valoresAnteriores,
                selectedLog.registro.valoresNuevos,
                selectedLog.registro.cambios,
              ].some((v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0) && (
              <details className="group rounded-xl border border-slate-200 bg-slate-50/60">
                <summary className="cursor-pointer select-none px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between hover:text-slate-700 transition-colors">
                  Ver datos técnicos (JSON)
                  <span className="text-slate-400 group-open:rotate-180 transition-transform" aria-hidden>▾</span>
                </summary>
                <div className="px-4 pb-4 space-y-4">
                  {renderJsonAuditoria('Valores anteriores', selectedLog.registro.valoresAnteriores)}
                  {renderJsonAuditoria('Valores nuevos', selectedLog.registro.valoresNuevos)}
                  {renderJsonAuditoria('Cambios', selectedLog.registro.cambios)}
                </div>
              </details>
              )}
            </div>
        </Modal>
      )}
    </div>
  )
}

export default AuditoriaSistemaPage
