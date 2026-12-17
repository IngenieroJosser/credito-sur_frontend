'use client'
import BarraDeFiltros from '@/components/filtros/BarraDeFiltros'
import { formatFechaBogota } from '@/lib/format-date'

import { estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras'
import { Archive, Search, Filter, RefreshCw, RotateCcw, Trash2, Eye, MapPin, ChevronDown } from 'lucide-react'
import { useState, useEffect, useCallback } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useAuth } from '@/hooks/useAuth'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { auditoriaService } from '@/services/auditoria-service'
import { archivadosService } from '@/services/archivados-service'
import { clientesService } from '@/services/clientes-service'
import { prestamosService } from '@/services/prestamos-service'
import { inventarioService } from '@/services/inventario-service'
import { toast } from 'sonner'
import ClientePortalModal from '@/components/cliente/ClientePortalModal'
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal'
import DetalleProductoModal from '@/components/articulos/DetalleProductoModal'
import Paginador from '@/components/ui/Paginador'
import { SkeletonTabla } from '@/components/ui/Skeleton'
import BotonAccion from '@/components/ui/BotonAccion'
import { Selector } from '@/components/ui/Selector'
import Tooltip from '@/components/ui/Tooltip'
import MenuAcciones from '@/components/ui/MenuAcciones'
import GrupoDeFiltros from '@/components/filtros/GrupoDeFiltros'

interface ArchivedItem {
  id: string
  entidadId: string
  tipo: string
  nombre: string
  fechaEliminacion: string
  motivo: string
  usuarioEliminador: string
  /** Ruta a la que pertenecia. Null cuando la entidad no tiene ruta. */
  ruta: string | null
}

export default function ArchivadosPage() {
  const [searchTerm, setSearchTerm] = useState('')
  const [tipoFiltro, setTipoFiltro] = useState('todos')
  // 'todas' | 'sin-ruta' | nombre de la ruta
  const [rutaFiltro, setRutaFiltro] = useState('todas')
  const [isRestoreModalOpen, setIsRestoreModalOpen] = useState(false)
  const [selectedItem, setSelectedItem] = useState<ArchivedItem | null>(null)
  const [motivoRestauracion, setMotivoRestauracion] = useState('')
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)
  const [selectedDeleteItem, setSelectedDeleteItem] = useState<ArchivedItem | null>(null)
  const [detalleClienteId, setDetalleClienteId] = useState<string | null>(null)
  const [detallePrestamoId, setDetallePrestamoId] = useState<string | null>(null)
  const [detalleProductoId, setDetalleProductoId] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)
  const [items, setItems] = useState<ArchivedItem[]>([])
  const [loading, setLoading] = useState(true)
  // Permite que el boton 'Actualizar' vuelva a cargar los datos.
  const [refreshKey, setRefreshKey] = useState(0)

  // El borrado definitivo es irreversible y solo lo autoriza el backend para
  // ADMIN y SUPER_ADMINISTRADOR. El boton se oculta al resto para no ofrecer
  // una accion que el servidor va a rechazar con 403.
  const { user } = useAuth()
  const puedeEliminarDefinitivo =
    user?.rol === 'ADMIN' || user?.rol === 'SUPER_ADMINISTRADOR'

  /**
   * Vuelve a pedir la lista.
   *
   * Antes esto se hacia guardando `fetchItems` en `window.refreshArchivados` y
   * leyendolo de vuelta con `as any` en cuatro sitios. Medido: ese nombre no se lee
   * en ningun otro archivo del proyecto, o sea que el componente se estaba hablando
   * a si mismo a traves del objeto global. `refreshKey` ya existia para esto y el
   * boton de recargar (mas abajo) ya lo usaba; ahora lo usan todos.
   */
  const recargar = useCallback(() => setRefreshKey((k) => k + 1), [])

  useEffect(() => {
    setMounted(true)
    const fetchItems = async () => {
      setLoading(true)
      try {
        const ocultos = await auditoriaService.obtenerOcultosArchivados().catch(() => [])
        const ocultosKey = new Set(
          (Array.isArray(ocultos) ? ocultos : []).map(
            (o) => `${String(o.entidad || '').toLowerCase()}::${String(o.entidadId || '')}`,
          ),
        )

        // El listado lo arma el backend leyendo las entidades archivadas, que
        // si conocen su ruta. Antes se deducia del registro de auditoria
        // buscando palabras en los nombres de las acciones: bastaba renombrar
        // una para que dejaran de aparecer registros, y una entrada de bitacora
        // no sabe a que ruta pertenecia el cliente.
        const archivados = await archivadosService.listar()
        const filas: ArchivedItem[] = (Array.isArray(archivados) ? archivados : [])
          .filter(
            (a) =>
              !ocultosKey.has(
                `${String(a.tipo || '').toLowerCase()}::${String(a.entidadId || '')}`,
              ),
          )
          .map((a) => ({
            id: a.id,
            entidadId: a.entidadId,
            tipo: a.tipo,
            nombre: a.nombre,
            fechaEliminacion: a.fechaEliminacion || '',
            motivo: a.motivo,
            usuarioEliminador: a.usuarioEliminador,
            ruta: a.ruta,
          }))

        setItems(filas)
      } catch (err) {
        console.error('Error cargando archivados:', err)
        setItems([])
      } finally {
        setLoading(false)
      }
    }
    
    fetchItems();
  }, [refreshKey])

  // Tiempo real: cuando se archive/elimine/restaure algo vía otro módulo, actualizar lista
  useRealtimeData(['prestamos_actualizados', 'clientes_actualizados', 'inventario_actualizado', 'usuarios_actualizados', 'dashboards_actualizados'], () => {
    recargar()
  })

  const handleRestore = async () => {
    if (!selectedItem) return
    
    setIsRestoreModalOpen(false)
    const toastId = toast.loading(`Restaurando ${selectedItem.tipo}...`)
    
    try {
      const { entidadId, tipo } = selectedItem
      
      switch (tipo) {
        case 'cliente':
          await clientesService.restaurar(entidadId)
          break
        case 'prestamo':
          await prestamosService.restaurarPrestamo(entidadId, motivoRestauracion.trim() || undefined)
          break
        case 'producto':
          await inventarioService.restaurarProducto(entidadId)
          break
        case 'usuario':
          // result = await usuariosService.restaurar(entidadId) // Si se implementa después
          toast.error('Restauración de usuarios no implementada aún', { id: toastId })
          return
        default:
          toast.error(`Tipo de entidad desconocido: ${tipo}`, { id: toastId })
          return
      }
      
      toast.success(`${selectedItem.tipo.charAt(0).toUpperCase() + selectedItem.tipo.slice(1)} restaurado correctamente`, { id: toastId })
      setItems((prev) => prev.filter((item) => !(item.tipo === selectedItem.tipo && item.entidadId === selectedItem.entidadId)))
      
      recargar()
    } catch (error) {
      console.error('Error al restaurar:', error)
      toast.error(mensajeDeError(error, 'Error al restaurar el elemento'), { id: toastId })
    }
  }

  /**
   * Borrado definitivo. Antes este boton solo OCULTABA el elemento de la lista
   * de archivados (los datos seguian en la base). Ahora pide al backend el
   * borrado real; si el registro tiene pagos o movimientos de dinero, el
   * backend responde 409 y aqui se muestra el motivo.
   */
  const handleEliminarDefinitivo = async () => {
    if (!selectedDeleteItem) return

    setIsDeleteModalOpen(false)
    const toastId = toast.loading(`Eliminando ${selectedDeleteItem.tipo}...`)

    try {
      const { entidadId, tipo } = selectedDeleteItem

      await archivadosService.eliminarDefinitivo(tipo, entidadId)

      toast.success('Elemento eliminado definitivamente', { id: toastId })
      setSelectedDeleteItem(null)
      recargar()
    } catch (error) {
      const statusCode = estadoDeError(error)
      const rawMessage = mensajeDeError(error, '')

      console.error('Error al eliminar definitivamente:', { statusCode, error })

      // 409 = tiene dinero (pagos/movimientos) o esta ligado a creditos.
      const msg = rawMessage
        ? rawMessage
        : statusCode
          ? `[${statusCode}] No se pudo eliminar el elemento`
          : 'No se pudo eliminar el elemento'

      toast.error(msg, { id: toastId, duration: 6000 })
    } finally {
      setSelectedDeleteItem(null)
    }
  }

  // Rutas presentes en lo archivado. Se sacan de los propios datos para no
  // ofrecer rutas que no filtrarian nada, y se ordenan alfabeticamente.
  const rutasDisponibles = Array.from(
    new Set(items.map(i => i.ruta).filter((r): r is string => !!r)),
  ).sort((a, b) => a.localeCompare(b))

  // Cuantos elementos no pertenecen a ninguna ruta (productos y usuarios nunca
  // la tienen). Se dice de forma explicita para que nadie crea que se perdieron.
  const sinRuta = items.filter(i => !i.ruta).length

  const [paginaArchivados, setPaginaArchivados] = useState(1)

  const filteredItems = items.filter(item => {
    const matchesSearch = coincideConBusqueda([item.nombre, item.motivo], searchTerm)
    const matchesType = tipoFiltro === 'todos' || item.tipo === tipoFiltro
    const matchesRuta =
      rutaFiltro === 'todas' ||
      (rutaFiltro === 'sin-ruta' ? !item.ruta : item.ruta === rutaFiltro)
    return matchesSearch && matchesType && matchesRuta
  })

  // Paginacion local, 5 por pagina.
  const ARCHIVADOS_POR_PAGINA = 5
  const totalPaginasArchivados = Math.max(
    1,
    Math.ceil(filteredItems.length / ARCHIVADOS_POR_PAGINA),
  )
  const paginaSeguraArchivados = Math.min(paginaArchivados, totalPaginasArchivados)
  const itemsPagina = filteredItems.slice(
    (paginaSeguraArchivados - 1) * ARCHIVADOS_POR_PAGINA,
    paginaSeguraArchivados * ARCHIVADOS_POR_PAGINA,
  )

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Fondo arquitectónico */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-slate-400 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 w-full px-6 md:px-8 py-8 space-y-8">
        {/* Header Standard */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-900 tracking-wide mb-2 border border-slate-200">
              <Archive className="h-3.5 w-3.5" />
              <span>Historial de Eliminaciones</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Elementos </span><span className="text-orange-500">Archivados</span>
            </h1>
            <p className="text-sm text-slate-500 font-medium leading-relaxed">
              Consulta y restaura registros que han sido eliminados del sistema.
            </p>
          </div>

          <div className="flex items-center gap-3">
             <button
              onClick={() => setRefreshKey((k) => k + 1)}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-900 transition-all disabled:opacity-60">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
          </div>
        </div>

        {/*
          Medido a 1366 de ancho: el grupo de Tipo tenia 461 px y pedia 466,
          asi que se partia en TRES lineas (85 px de alto). Con el buscador
          en su propia fila entra de una.
        */}
        <BarraDeFiltros
          className="animate-in fade-in slide-in-from-bottom-4 duration-700 delay-200"
          buscador={
            <div className="buscador-3d">
              <Search className="icon h-4 w-4" />
              <input
                type="text"
                placeholder="Buscar por nombre o motivo..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="buscador-3d-input"
              />
            </div>
          }
        >
          {/* Filtro por ruta. Solo aparece si hay rutas que ofrecer: en una
              lista de productos y usuarios archivados no filtraria nada. */}
          {rutasDisponibles.length > 0 && (
            <div className="flex w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <Selector
                value={rutaFiltro}
                onChange={setRutaFiltro}
                etiqueta="Filtrar por ruta"
                className="min-w-0 max-w-[13rem] border-0 bg-transparent px-0 py-0 text-[11px] font-bold text-slate-600"
                opciones={[
                  { value: 'todas', label: 'Todas las rutas' },
                  ...rutasDisponibles.map((r) => ({ value: r, label: r })),
                  ...(sinRuta > 0
                    ? [{ value: 'sin-ruta', label: `Sin ruta (${sinRuta})` }]
                    : []),
                ]}
              />
            </div>
          )}

          <GrupoDeFiltros
            sinMarco
            nombre="Tipo"
            icono={<Filter className="h-3.5 w-3.5" />}
            valor={tipoFiltro}
            onChange={setTipoFiltro}
            opciones={[
              { id: 'todos', label: 'Todos' },
              { id: 'cliente', label: 'Clientes' },
              { id: 'prestamo', label: 'Préstamos' },
              { id: 'producto', label: 'Productos' },
              { id: 'usuario', label: 'Usuarios' },
            ]}
          />
        </BarraDeFiltros>

        {/* Content */}
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-500">
          {loading ? (

            // Antes, mientras cargaba, se veia el mensaje de 'No hay elementos

            // archivados', que decia justo lo contrario de lo que pasaba.

            <div className="p-4">

              <SkeletonTabla filas={5} columnas={6} />

            </div>

          ) : filteredItems.length > 0 ? (
            <div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-200">
                  <tr>
                    <th className="px-8 py-5 font-bold tracking-wider">Elemento</th>
                    <th className="px-6 py-5 font-bold tracking-wider">Tipo</th>
                    <th className="px-6 py-5 font-bold tracking-wider">Ruta</th>
                    <th className="px-6 py-5 font-bold tracking-wider">Fecha Eliminación</th>
                    <th className="px-6 py-5 font-bold tracking-wider">Motivo</th>
                    <th className="px-6 py-5 font-bold tracking-wider">Eliminado Por</th>
                    <th className="px-8 py-5 font-bold tracking-wider text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {itemsPagina.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/50 transition-colors group">
                        <td className="px-8 py-5 whitespace-nowrap">
                          <div className="flex items-center gap-4">
                            <div className={cn(
                              "w-10 h-10 rounded-xl flex items-center justify-center text-xs font-bold shadow-sm border border-slate-200 transition-transform group-hover:scale-105",
                              item.tipo === 'cliente' && "bg-blue-50 text-blue-700",
                              item.tipo === 'prestamo' && "bg-emerald-50 text-emerald-700",
                              item.tipo === 'usuario' && "bg-amber-50 text-amber-700"
                            )}>
                              {item.nombre.charAt(0)}
                            </div>
                            <span className="text-sm font-bold text-slate-900">{item.nombre}</span>
                          </div>
                        </td>
                      <td className="px-6 py-5 whitespace-nowrap">
                        <span className={cn(
                          "inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold tracking-wide uppercase border",
                          item.tipo === 'cliente' && "bg-blue-50 text-blue-700 border-blue-100",
                          item.tipo === 'prestamo' && "bg-emerald-50 text-emerald-700 border-emerald-100",
                          item.tipo === 'usuario' && "bg-amber-50 text-amber-700 border-amber-100"
                        )}>
                          {item.tipo.charAt(0).toUpperCase() + item.tipo.slice(1)}
                        </span>
                      </td>
                      <td className="px-6 py-5 text-slate-600 font-medium">
                        {item.ruta ? (
                          <span className="inline-flex max-w-[12rem] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold">
                            <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                            <span className="truncate">{item.ruta}</span>
                          </span>
                        ) : (
                          // Productos y usuarios no pertenecen a ninguna ruta.
                          <span className="text-xs font-medium text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap text-slate-600 font-medium">
                        {formatFechaBogota(item.fechaEliminacion)}
                      </td>
                      <td className="px-6 py-5 text-slate-600 font-medium">
                        {item.motivo}
                      </td>
                      <td className="px-6 py-5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-bold text-slate-600">
                            {item.usuarioEliminador.charAt(0)}
                          </div>
                          <span className="text-sm text-slate-600 font-bold">{item.usuarioEliminador}</span>
                        </div>
                      </td>
                      <td className="px-8 py-5 whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Tooltip texto="Ver detalles">
                            <button aria-label="Ver detalle"
                              onClick={() => {
                                if (item.tipo === 'cliente') setDetalleClienteId(item.entidadId)
                                else if (item.tipo === 'prestamo') setDetallePrestamoId(item.entidadId)
                                else if (item.tipo === 'producto') setDetalleProductoId(item.entidadId)
                              }}
                              className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          </Tooltip>
                          <Tooltip texto="Restaurar">
                            <button aria-label="Restaurar" 
                              onClick={() => {
                                setSelectedItem(item)
                                setMotivoRestauracion('')
                                setIsRestoreModalOpen(true)
                              }}
                              className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          </Tooltip>

                          {item.tipo !== 'usuario' && puedeEliminarDefinitivo && (
                            <Tooltip texto="Eliminar definitivamente">
                              <button aria-label="Eliminar definitivamente"
                                onClick={() => {
                                  setSelectedDeleteItem(item)
                                  setIsDeleteModalOpen(true)
                                }}
                                className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Móvil: cada elemento archivado es una tarjeta; acciones en menú */}
            <div className="md:hidden divide-y divide-slate-100">
              {itemsPagina.map((item) => (
                <TarjetaArchivada
                  key={item.id}
                  item={item}
                  puedeEliminarDefinitivo={puedeEliminarDefinitivo}
                  onVer={() => {
                    if (item.tipo === 'cliente') setDetalleClienteId(item.entidadId)
                    else if (item.tipo === 'prestamo') setDetallePrestamoId(item.entidadId)
                    else if (item.tipo === 'producto') setDetalleProductoId(item.entidadId)
                  }}
                  onRestaurar={() => {
                    setSelectedItem(item)
                    setMotivoRestauracion('')
                    setIsRestoreModalOpen(true)
                  }}
                  onEliminar={() => {
                    setSelectedDeleteItem(item)
                    setIsDeleteModalOpen(true)
                  }}
                />
              ))}
            </div>
            <div>
              <Paginador
                pagina={paginaSeguraArchivados}
                totalPaginas={totalPaginasArchivados}
                onCambiar={setPaginaArchivados}
                resumen={`${filteredItems.length} elemento(s) archivado(s)`}
                className="px-6 pb-4"
              />
            </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-24 px-4 text-center animate-in fade-in zoom-in-95 duration-500">
              <div className="bg-slate-50 p-6 rounded-full mb-6 border border-slate-100 shadow-sm">
                <Archive className="h-10 w-10 text-slate-300" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 mb-2">No hay elementos archivados</h3>
              <p className="text-slate-500 max-w-sm font-medium">
                No se encontraron elementos que coincidan con los filtros actuales.
              </p>
              <button 
                onClick={() => {setSearchTerm(''); setTipoFiltro('todos')}}
                className="mt-8 px-6 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200 hover:scale-105 transition-all"
              >
                Limpiar filtros
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Restore Confirmation Modal */}
      {mounted && isRestoreModalOpen && selectedItem && createPortal(
        <div className="fixed inset-0 capa-modal bg-slate-900/40 md:backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm border border-slate-200 shadow-2xl p-8 transform scale-100 animate-in zoom-in-95 duration-200">
            <div className="flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mb-4">
                <RotateCcw className="h-6 w-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 mb-2">
                ¿Restaurar elemento?
              </h3>
              <p className="text-sm text-slate-500 mb-6 font-medium">
                Se restaurará <span className="text-slate-900 font-bold">{selectedItem.nombre}</span> y volverá a estar disponible en el sistema.
              </p>
              {selectedItem.tipo === 'prestamo' && (
                <div className="w-full text-left mb-6">
                  <label htmlFor="motivo-restauracion" className="block text-xs font-bold text-slate-600 mb-1.5">
                    Motivo de la reapertura <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    id="motivo-restauracion"
                    value={motivoRestauracion}
                    onChange={(e) => setMotivoRestauracion(e.target.value)}
                    rows={3}
                    minLength={10}
                    placeholder="Explica por qué se reabre este crédito (mínimo 10 caracteres)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-100 resize-none"
                  />
                  {motivoRestauracion.trim().length > 0 && motivoRestauracion.trim().length < 10 && (
                    <p className="mt-1 text-xs text-amber-600">El motivo debe tener al menos 10 caracteres.</p>
                  )}
                </div>
              )}
              <div className="flex gap-3 w-full">
                <button
                  onClick={() => setIsRestoreModalOpen(false)}
                  className="flex-1 px-4 py-2.5 text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-xl transition-colors"
                >
                  Cancelar
                </button>
                <BotonAccion
                  onClick={handleRestore}
                  disabled={selectedItem.tipo === 'prestamo' && motivoRestauracion.trim().length < 10}
                  textoCargando="Restaurando…"
                  className="flex-1 px-4 py-2.5 text-sm font-bold text-white bg-aprobar hover:bg-aprobar-fuerte rounded-xl shadow-lg shadow-aprobar/20 transition-all transform active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Restaurar
                </BotonAccion>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {mounted && isDeleteModalOpen && selectedDeleteItem && createPortal(
        <div className="fixed inset-0 capa-modal bg-slate-900/40 md:backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm border border-slate-200 shadow-2xl p-8 transform scale-100 animate-in zoom-in-95 duration-200">
            <div className="flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mb-4">
                <Trash2 className="h-6 w-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 mb-2">
                ¿Eliminar definitivamente?
              </h3>
              <p className="text-sm text-slate-500 mb-6 font-medium">
                Se eliminará <span className="text-slate-900 font-bold">{selectedDeleteItem.nombre}</span> de forma
                permanente. Esta acción no se puede deshacer. Si tiene pagos o movimientos de
                dinero, el sistema no lo permitirá y deberás restaurarlo.
              </p>
              <div className="flex gap-3 w-full">
                <button
                  onClick={() => {
                    setIsDeleteModalOpen(false)
                    setSelectedDeleteItem(null)
                  }}
                  className="flex-1 px-4 py-2.5 text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-xl transition-colors"
                >
                  Cancelar
                </button>
                <BotonAccion
                  onClick={handleEliminarDefinitivo}
                  textoCargando="Eliminando…"
                  className="flex-1 px-4 py-2.5 text-sm font-bold text-white bg-critica hover:bg-critica-fuerte rounded-xl shadow-lg shadow-critica/20 transition-all transform active:scale-95"
                >
                  Eliminar
                </BotonAccion>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {detalleClienteId && (
        <ClientePortalModal
          clientId={detalleClienteId}
          onClose={() => setDetalleClienteId(null)}
          rolUsuario="admin"
        />
      )}

      {detallePrestamoId && (
        <DetallePrestamoModal
          id={detallePrestamoId}
          includeArchived={true}
          onClose={() => setDetallePrestamoId(null)}
        />
      )}

      {detalleProductoId && (
        <DetalleProductoModal
          id={detalleProductoId}
          onClose={() => setDetalleProductoId(null)}
        />
      )}
    </div>
  )
}

/**
 * Tarjeta móvil de un elemento archivado: nombre y tipo con color arriba,
 * fecha de eliminación siempre visible, motivo/eliminado por/ruta al
 * desplegar, y las acciones (ver, restaurar, eliminar) en menú de tres puntos.
 */
function TarjetaArchivada({
  item, puedeEliminarDefinitivo, onVer, onRestaurar, onEliminar,
}: {
  item: ArchivedItem
  puedeEliminarDefinitivo: boolean
  onVer: () => void
  onRestaurar: () => void
  onEliminar: () => void
}) {
  const [abierta, setAbierta] = useState(false)
  const acciones = [
    { etiqueta: 'Ver detalles', icono: <Eye className="h-4 w-4" />, onClick: onVer },
    { etiqueta: 'Restaurar', icono: <RotateCcw className="h-4 w-4" />, onClick: onRestaurar },
    ...(item.tipo !== 'usuario' && puedeEliminarDefinitivo
      ? [{ etiqueta: 'Eliminar definitivamente', icono: <Trash2 className="h-4 w-4" />, onClick: onEliminar, peligrosa: true }]
      : []),
  ]
  return (
    <article className="px-4 py-4">
      <div className="flex items-start gap-3">
        <div className={cn(
          "w-10 h-10 rounded-xl flex items-center justify-center text-xs font-bold shadow-sm border border-slate-200 shrink-0",
          item.tipo === 'cliente' && "bg-blue-50 text-blue-700",
          item.tipo === 'prestamo' && "bg-emerald-50 text-emerald-700",
          item.tipo === 'usuario' && "bg-amber-50 text-amber-700"
        )}>
          {item.nombre.charAt(0)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-bold text-slate-900 truncate">{item.nombre}</div>
          <span className={cn(
            "inline-flex items-center px-2 py-0.5 mt-1 rounded-full text-[10px] font-bold tracking-wide uppercase border",
            item.tipo === 'cliente' && "bg-blue-50 text-blue-700 border-blue-100",
            item.tipo === 'prestamo' && "bg-emerald-50 text-emerald-700 border-emerald-100",
            item.tipo === 'usuario' && "bg-amber-50 text-amber-700 border-amber-100"
          )}>
            {item.tipo.charAt(0).toUpperCase() + item.tipo.slice(1)}
          </span>
        </div>
        <MenuAcciones etiqueta={`Acciones de ${item.nombre}`} acciones={acciones} />
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Fecha eliminación</div>
          <div className="font-bold text-slate-900 text-sm tabular-nums">{formatFechaBogota(item.fechaEliminacion)}</div>
        </div>
        <div className="text-right shrink-0 min-w-0">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Eliminado por</div>
          <div className="font-bold text-slate-700 text-sm truncate">{item.usuarioEliminador}</div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setAbierta((v) => !v)}
        aria-expanded={abierta}
        className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-primary transition-colors min-h-[32px]"
      >
        {abierta ? 'Ver menos' : 'Ver más detalles'}
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', abierta && 'rotate-180')} />
      </button>

      {abierta && (
        <div className="mt-2 space-y-2 border-t border-slate-100 pt-3 text-sm">
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Ruta</span>
            <span className="font-bold text-slate-700 text-right">{item.ruta || '—'}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Motivo completo</span>
            <span className="font-bold text-slate-700 text-right">{item.motivo || '—'}</span>
          </div>
        </div>
      )}
    </article>
  )
}
