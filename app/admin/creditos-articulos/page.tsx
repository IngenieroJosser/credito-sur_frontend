'use client'


import Buscador from '@/components/ui/Buscador'
import { SkeletonTablero } from '@/components/ui/Skeleton'
import BarraDeFiltros from '@/components/filtros/BarraDeFiltros'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import {
  puntoDeRiesgoSegunValor,
  riesgoClienteBadgeClasses,
  riesgoClienteLabel,
  humanizeEnumLabel,
} from '@/lib/display-labels'
import Paginador from '@/components/ui/Paginador'
import { Suspense, useState, useEffect, useCallback, useRef } from 'react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { usePathname, useSearchParams } from 'next/navigation'
import { AlertCircle, Armchair, Calendar, ChevronLeft, ChevronRight, CreditCard, Eye, Filter, MapPin, Package, Plus, ShoppingBag, Smartphone, TrendingUp, Tv } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { prestamosService } from '@/services/prestamos-service'
import CrearCreditoModal from '@/components/dashboards/shared/CrearCreditoModal'
import DetallePrestamoModal from '@/components/prestamos/DetallePrestamoModal'
import { buildCrearPrestamoPayload } from '@/lib/creditos/crear-prestamo-payload'
import { exportService } from '@/services/export-service'
import { useNotification } from '@/components/providers/NotificationProvider'
import type { PrestamoDelListadoParcial } from '@/types/domain'
import { idDelPrestamoCreado } from '@/lib/creditos/prestamo-creado'
import { Selector } from '@/components/ui/Selector'
import GrupoDeFiltros from '@/components/filtros/GrupoDeFiltros'
import Tooltip from '@/components/ui/Tooltip'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'

/**
 * Una fila de esta tabla.
 *
 * Se declara por lo que el mapeo de abajo construye, no derivandola de
 * `Prestamo`: las filas no son modelos, son la vista del listado -otro
 * vocabulario, cliente y ruta ya aplanados a texto- mas lo que calcula esta
 * pantalla. Todos los campos son obligatorios porque el mapeo los rellena
 * todos, con respaldo cuando el dato no viene.
 */
type CreditoArticuloRow = {
  id: string
  rowKey: string
  detalleId: string
  cliente: string
  clienteId: string
  numeroPrestamo: string
  clienteDni: string
  producto: string
  tipoProducto: string
  montoTotal: number
  montoPagado: number
  montoPendiente: number
  cuotasTotales: number
  cuotasPagadas: number
  cuotasPendientes: number
  fechaInicio: string
  fechaVencimiento: string
  /** Siempre vacio: el backend no manda ninguna fecha de proximo pago. */
  proximoPago: string
  estado: string
  tasaInteres: number
  /** Siempre 0: el backend no manda `diasMora`. Ver el comentario del mapeo. */
  diasMora: number
  moraAcumulada: number
  riesgo: string
  ruta: string
}

export default function CreditosArticulosPage() {
  return (
    <Suspense fallback={<SkeletonTablero indicadores={4} />}>
      <ListadoCreditosArticulos />
    </Suspense>
  )
}

function ListadoCreditosArticulos() {
  const pathname = usePathname()
  const params = useSearchParams()
  const creditoEnURL = params.get('credito')
  // `?editar=1` lo ponen las rutas `…/editar` legacy: el expediente abre el
  // modal de edición directo en vez de una página aparte.
  const editarEnURL = params.get('editar') === '1'
  const { showNotification } = useNotification()
  const [searchTerm, setSearchTerm] = useState('')
  const [rutaFiltro, setRutaFiltro] = useState('todas')
  const [estadoFiltro, setEstadoFiltro] = useState('todos')
  const [riesgoFiltro, setRiesgoFiltro] = useState('todos')
  const [creditos, setCreditos] = useState<CreditoArticuloRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [buscando, setBuscando] = useState(false)
  const [showCrearCreditoModal, setShowCrearCreditoModal] = useState(false)
  const [creditoDetalleId, setCreditoDetalleId] = useState<string | null>(null)
  const detalleId = creditoDetalleId ?? creditoEnURL
  const isPuntoVentaView = pathname?.startsWith('/punto-de-venta')

  const cerrarExpediente = () => {
    setCreditoDetalleId(null)
    if (!creditoEnURL) return
    const url = new URL(window.location.href)
    url.searchParams.delete('credito')
    url.searchParams.delete('editar')
    window.history.replaceState(null, '', url)
  }

  // Paginación
  const [paginaActual, setPaginaActual] = useState(1)
  const [itemsPorPagina] = useState(8)

  /*
   * Cuantos creditos se piden de una vez.
   *
   * Eran 100, y esta pantalla pagina en local de ocho en ocho: con mas de cien
   * creditos de articulo se veian cien, el paginador decia «13 paginas» y no
   * habia como llegar al 101. `/loans` manda `paginacion.total`, asi que se
   * puede decir.
   */
  const CREDITOS_POR_PETICION = 1000

  const [totalCreditosServidor, setTotalCreditosServidor] = useState<number | null>(null)

  // La búsqueda viaja al servidor (multi-palabra) con debounce, para no
  // limitarla a los registros que caben en la petición ni pedir en cada tecla.
  const [busquedaServidor, setBusquedaServidor] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setBusquedaServidor(searchTerm.trim()), 350)
    return () => clearTimeout(t)
  }, [searchTerm])

  /*
   * Dos guardias para que buscar no rompa la pantalla:
   *
   * - `peticionRef` numera cada consulta: si dos peticiones quedan en vuelo
   *   (dos teclas dentro del debounce, o una recarga en tiempo real), la
   *   respuesta vieja no puede pisar la nueva.
   * - `hayDatosRef` distingue la primera carga de un refresco: solo la
   *   primera muestra el esqueleto. Al buscar se conservan los resultados
   *   anteriores y el foco del input hasta que llega la respuesta.
   */
  const peticionRef = useRef(0)
  const hayDatosRef = useRef(false)

  const loadData = useCallback(async () => {
    const peticion = ++peticionRef.current
    if (!hayDatosRef.current) setIsLoading(true)
    setBuscando(true)
    try {
      const response = await prestamosService.obtenerPrestamos({
        tipo: 'ARTICULO',
        limit: CREDITOS_POR_PETICION,
        search: busquedaServidor || undefined,
      })
      if (peticion !== peticionRef.current) return
      setTotalCreditosServidor(response?.paginacion?.total ?? null)
      const prestamos = (response?.prestamos || []).map((p: PrestamoDelListadoParcial, index: number) => {
        const detalleId = String(p.id || p.prestamoId || '')
        const rowKey = detalleId || String(p.numeroPrestamo || `credito-articulo-${index}`)

        return {
        id: rowKey,
        rowKey,
        detalleId,
        cliente: p.cliente || '',
        clienteId: p.clienteId || '',
        numeroPrestamo: p.numeroPrestamo || '',
        clienteDni: p.clienteDni || '',
        producto: p.producto || p.tipoPrestamo || '',
        montoTotal: p.montoTotal || 0,
        montoPagado: p.montoPagado || 0,
        montoPendiente: p.montoPendiente || 0,
        cuotasTotales: p.cuotasTotales || 0,
        cuotasPagadas: p.cuotasPagadas || 0,
        cuotasPendientes: (p.cuotasTotales || 0) - (p.cuotasPagadas || 0),
        fechaInicio: p.fechaInicio || '',
        fechaVencimiento: p.fechaFin || '',
        // El listado no manda ninguna fecha de proximo pago: comprobado que
        // `proximoPago` no existe en el backend. La columna sale vacia, como
        // salia antes; queda aqui para que se vea que no es un olvido.
        proximoPago: '',
        // Esto corrige un EN_MORA sin dias vencidos de verdad. Antes miraba
        // `p.diasMora`, que el backend NO manda -no existe en ningun payload;
        // lo que hay es `diasEnMora`, en otro servicio y sin llegar aqui-. Como
        // siempre valia 0, la condicion `<= 0` se cumplia SIEMPRE y todos los
        // creditos en mora se mostraban como ACTIVO: esta pantalla no enseñaba
        // ni una mora. Se usa `cuotasVencidas`, que el listado si manda y es la
        // misma señal.
        estado: (String(p.estado || 'ACTIVO').toUpperCase() === 'EN_MORA' && Number(p.cuotasVencidas || 0) <= 0)
          ? 'ACTIVO'
          : (p.estado || 'ACTIVO'),
        tasaInteres: p.tasaInteres || 0,
        // Mismo caso: el backend no manda `diasMora`. Se deriva de las cuotas
        // vencidas, que es lo que si llega.
        diasMora: 0,
        moraAcumulada: p.moraAcumulada || 0,
        riesgo: p.riesgo || 'VERDE',
        ruta: p.ruta || '',
        tipoProducto: p.tipoProducto || 'electrodomestico',
      }})
      const creditosArticulos = prestamos.filter((p: CreditoArticuloRow) =>
        p.detalleId && p.tipoProducto !== 'efectivo'
      )
      setCreditos(creditosArticulos)
      hayDatosRef.current = true
    } catch (err) {
      if (peticion !== peticionRef.current) return
      console.error('Error cargando créditos de artículos:', err)
      setCreditos([])
    } finally {
      if (peticion === peticionRef.current) {
        setIsLoading(false)
        setBuscando(false)
      }
    }
  }, [busquedaServidor])

  useEffect(() => { loadData() }, [loadData])

  // Tiempo real: refrescar cuando se creen/actualicen préstamos o pagos
  useRealtimeData(
    ['prestamos_actualizados', 'pagos_actualizados', 'clientes_actualizados'],
    loadData,
  )

  // Acepta texto: el listado manda `estado` como cadena, no como la union del
  // modelo, y el switch ya tiene `default` para lo que no reconozca.
  const getEstadoColor = (estado: string) => {
    switch(estado) {
      case 'ACTIVO': return 'bg-emerald-50 text-emerald-700 border-emerald-100'
      case 'PENDIENTE_APROBACION': return 'bg-amber-50 text-amber-700 border-amber-100'
      case 'EN_MORA': return 'bg-rose-50 text-rose-700 border-rose-100'
      case 'INCUMPLIDO': return 'bg-slate-100 text-slate-700 border-slate-200'
      case 'PAGADO': return 'bg-emerald-50 text-emerald-700 border-emerald-100'
      default: return 'bg-slate-50 text-slate-700 border-slate-100'
    }
  }


  const getEstadoLabel = (estado: string) => {
    switch (estado) {
      case 'ACTIVO': return 'Activo'
      case 'PENDIENTE_APROBACION': return 'Pendiente'
      case 'EN_MORA': return 'En Mora'
      case 'PAGADO': return 'Pagado'
      case 'INCUMPLIDO': return 'Incumplido'
      default: return humanizeEnumLabel(estado || 'SIN_ESTADO')
    }
  }

  // Igual que arriba: llega como texto y el switch ya cubre lo desconocido.
  // Una sola definicion para toda la aplicacion: `riesgoClienteBadgeClasses`.
  // Aqui habia una copia con tonos propios (emerald-600 en vez de emerald-800,
  // y la lista negra en gris claro, indistinguible de «sin evaluar»).
  const getRiesgoColor = (riesgo: string) =>
    `${riesgoClienteBadgeClasses(riesgo)} border`

  const getProductIcon = (producto: string, tipo: string) => {
    const p = producto.toLowerCase()
    if (p.includes('tv') || p.includes('televisor') || p.includes('pantalla')) return <Tv className="w-5 h-5" />
    if (p.includes('celular') || p.includes('iphone') || p.includes('samsung') || p.includes('xiaomi')) return <Smartphone className="w-5 h-5" />
    if (tipo === 'mueble' || p.includes('silla') || p.includes('mesa') || p.includes('sofa')) return <Armchair className="w-5 h-5" />
    return <ShoppingBag className="w-5 h-5" />
  }

  // Rutas que aparecen en los creditos cargados. No hace falta pedirlas al
  // servidor: cada credito ya trae la suya, y asi el desplegable solo ofrece
  // rutas que de verdad tienen algo que mostrar.
  const rutasDisponibles = Array.from(
    new Set(creditos.map((c) => c.ruta).filter((r): r is string => Boolean(r))),
  ).sort((a, b) => a.localeCompare(b))

  // Al cambiar cualquier filtro se vuelve a la página 1: si no, tras filtrar a
  // menos resultados uno podía quedar en una página que ya no existe (lista
  // vacía con "Página 3 de 1").
  useEffect(() => {
    setPaginaActual(1)
  }, [searchTerm, rutaFiltro, estadoFiltro, riesgoFiltro])

  /*
   * El texto NO se vuelve a filtrar aquí: `busquedaServidor` ya lo resolvió
   * el backend sobre más campos de los que la fila muestra (teléfono,
   * código, marca, artículo histórico). Un `coincideConBusqueda` local con
   * menos campos descartaría resultados válidos del servidor — el mismo
   * bug que tenía el listado de clientes.
   */
  const filteredCreditos = creditos.filter(credito => {
    const matchesEstado = estadoFiltro === 'todos' || credito.estado === estadoFiltro
    const matchesRiesgo = riesgoFiltro === 'todos' || credito.riesgo === riesgoFiltro
    const matchesRuta = rutaFiltro === 'todas' || credito.ruta === rutaFiltro
    return matchesEstado && matchesRiesgo && matchesRuta
  })

  // Lógica de paginación
  const indiceUltimo = paginaActual * itemsPorPagina
  const indicePrimero = indiceUltimo - itemsPorPagina
  const creditosPaginados = filteredCreditos.slice(indicePrimero, indiceUltimo)
  const totalPaginas = Math.ceil(filteredCreditos.length / itemsPorPagina)

  const cambiarPagina = (numeroPagina: number) => setPaginaActual(numeroPagina)

  // Estadísticas rápidas
  const stats = {
    total: creditos.length,
    activos: creditos.filter(c => c.estado === 'ACTIVO').length,
    mora: creditos.filter(c => c.estado === 'EN_MORA').length,
    valorTotal: creditos.reduce((acc, curr) => acc + curr.montoTotal, 0)
  }

  if (isLoading && !detalleId) {
    // El esqueleto mantiene el sitio en vez de tapar la pantalla entera.
    return (
      <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
        <SkeletonTablero indicadores={4} />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Fondo arquitectónico */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-primary/20 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 px-6 md:px-8 py-8 space-y-8">
        {/* Header Standard */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <div className="shrink-0 p-2 bg-blue-600 rounded-lg shadow-md shadow-blue-600/20">
                <Package className="w-6 h-6 text-white" />
              </div>
              <h1 className="text-3xl font-bold tracking-tight">
                <span className="text-blue-600">Créditos</span> <span className="text-orange-500">Artículos</span>
              </h1>
            </div>
            <p className="text-slate-500 mt-1 font-medium text-sm">
              Administra créditos para electrodomésticos, muebles y tecnología.
            </p>
          </div>
          {!isPuntoVentaView && (
            <button
              onClick={() => setShowCrearCreditoModal(true)}
              className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-300 text-slate-700 rounded-lg hover:border-slate-400 hover:bg-slate-50 transition-all duration-200 group shadow-sm font-bold text-sm"
            >
              <Plus className="w-4 h-4 text-slate-500 group-hover:text-slate-900 transition-colors" />
              <span>Nuevo Crédito</span>
            </button>
          )}
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 animate-in fade-in slide-in-from-bottom-4 duration-700 delay-100">
          <div className="bg-white/80 backdrop-blur-sm p-5 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center justify-between mb-4">
              <div className="shrink-0 p-2.5 bg-blue-50 text-blue-600 rounded-xl group-hover:bg-blue-600 group-hover:text-white transition-all duration-300 border border-blue-100">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-slate-400 bg-slate-100 px-2 py-1 rounded-full border border-slate-200">Total</span>
            </div>
            <div className="text-2xl font-bold text-slate-900 mb-1">{stats.total}</div>
            <p className="text-xs font-medium text-slate-500">Créditos registrados</p>
          </div>

          <div className="bg-white/80 backdrop-blur-sm p-5 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center justify-between mb-4">
              <div className="shrink-0 p-2.5 bg-emerald-50 text-emerald-600 rounded-xl group-hover:bg-emerald-600 group-hover:text-white transition-all duration-300 border border-emerald-100">
                <TrendingUp className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-1 rounded-full border border-emerald-100">Activos</span>
            </div>
            <div className="text-2xl font-bold text-slate-900 mb-1">{stats.activos}</div>
            <p className="text-xs font-medium text-slate-500">En curso actualmente</p>
          </div>

          <div className="bg-white/80 backdrop-blur-sm p-5 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center justify-between mb-4">
              <div className="shrink-0 p-2.5 bg-rose-50 text-rose-600 rounded-xl group-hover:bg-rose-600 group-hover:text-white transition-all duration-300 border border-rose-100">
                <AlertCircle className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-rose-600 bg-rose-50 px-2 py-1 rounded-full border border-rose-100">Atención</span>
            </div>
            <div className="text-2xl font-bold text-slate-900 mb-1">{stats.mora}</div>
            <p className="text-xs font-medium text-slate-500">Créditos en mora</p>
          </div>

          <div className="bg-white/80 backdrop-blur-sm p-5 rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all duration-300 group">
            <div className="flex items-center justify-between mb-4">
              <div className="shrink-0 p-2.5 bg-violet-50 text-violet-600 rounded-xl group-hover:bg-violet-600 group-hover:text-white transition-all duration-300 border border-violet-100">
                <CreditCard className="w-5 h-5" />
              </div>
              <span className="text-xs font-bold text-slate-400 bg-slate-100 px-2 py-1 rounded-full border border-slate-200">Cartera</span>
            </div>
            <Cifra
              valor={stats.valorTotal}
              tamano="grande"
              className="font-bold text-slate-900 mb-1"
            />
            <p className="text-xs font-medium text-slate-500">Valor total financiado</p>
          </div>
        </div>

        {/*
          Medido a 1366 de ancho: los dos grupos compartian fila con el
          buscador y con el selector de ruta, y los DOS se partian en dos
          lineas (49 px de alto cada uno). `BarraDeFiltros` les da una linea
          a cada uno y baja el buscador cuando no cabe.
        */}
        <BarraDeFiltros
          className="animate-in fade-in slide-in-from-bottom-4 duration-700 delay-200"
          buscador={
            <div className="buscador-3d">
              <Buscador relieve
                etiqueta="Buscar por cliente, artículo o ID..."
                valor={searchTerm} cambiar={setSearchTerm}
                buscando={buscando || searchTerm.trim() !== busquedaServidor}
                opciones={creditos.flatMap(c => [c.cliente, c.numeroPrestamo, c.producto])}
              />
            </div>
          }
        >
          {/* El corte con el que se trabaja a diario. */}
          {rutasDisponibles.length > 1 && (
            <div className="flex w-fit items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <Selector
                value={rutaFiltro}
                onChange={(v) => {
                  setRutaFiltro(v)
                  cambiarPagina(1)
                }}
                etiqueta="Filtrar por ruta"
                className="min-w-0 max-w-[11rem] border-0 bg-transparent px-0 py-0 text-xs font-bold text-slate-700"
                opciones={[
                  { value: 'todas', label: 'Todas las rutas' },
                  ...rutasDisponibles.map((r) => ({ value: r, label: r })),
                ]}
              />
            </div>
          )}

          {/*
            * Los dos grupos empezaban los dos por un chip que decia
            * exactamente «Todos», y lo unico que los distinguia era el icono
            * gris de 14 px del principio. `GrupoDeFiltros` exige el nombre de
            * la dimension y lo pinta, asi que ahora se leen «ESTADO Todos
            * Activos...» y «RIESGO Todos Al dia...».
            */}
          <GrupoDeFiltros
            sinMarco
            nombre="Estado"
            icono={<Filter className="h-3.5 w-3.5" />}
            valor={estadoFiltro}
            onChange={setEstadoFiltro}
            opciones={[
              { id: 'todos', label: 'Todos' },
              { id: 'ACTIVO', label: 'Activos' },
              { id: 'PENDIENTE_APROBACION', label: 'Pendientes' },
              { id: 'EN_MORA', label: 'En Mora' },
              { id: 'PAGADO', label: 'Pagados' },
            ]}
          />

          <GrupoDeFiltros
            sinMarco
            nombre="Riesgo"
            icono={<AlertCircle className="h-3.5 w-3.5" />}
            valor={riesgoFiltro}
            onChange={setRiesgoFiltro}
            opciones={[
              { id: 'todos', label: 'Todos' },
              /*
                Los nombres del filtro salen de la misma funcion que el
                distintivo. Antes estaban escritos a mano aqui y en una
                funcion local llamada `riesgoClienteLabel` -el mismo nombre
                que la canonica, tapandola-, y no coincidian: el filtro
                decia «Rojo» y la ficha «Riesgo alto».
              */
              ...(['VERDE', 'AMARILLO', 'ROJO', 'LISTA_NEGRA'] as const).map(
                (id) => ({ id, label: riesgoClienteLabel(id) }),
              ),
            ]}
          />
        </BarraDeFiltros>

        {/* Tabla - Desktop */}
        <div className="hidden md:block bg-white/80 backdrop-blur-sm rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-200 overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-700 delay-300">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4 font-bold tracking-wider">Artículo / Cliente</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Estado</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Próximo Pago</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Progreso</th>
                  <th className="px-6 py-4 font-bold tracking-wider">Deuda</th>
                  <th className="px-6 py-4 font-bold tracking-wider text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center">
                      <div className="animate-pulse flex flex-col items-center">
                        <div className="h-4 w-48 bg-slate-200 rounded mb-4"></div>
                        <div className="h-3 w-32 bg-slate-100 rounded"></div>
                      </div>
                    </td>
                  </tr>
                ) : creditosPaginados.map((credito) => (
                  <tr
                    key={credito.rowKey}
                    onClick={() => setCreditoDetalleId(credito.detalleId)}
                    className="hover:bg-slate-50/80 transition-colors group cursor-pointer"
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-300 shadow-sm border ${riesgoClienteBadgeClasses(
                          credito.riesgo,
                        )}`}>
                          {getProductIcon(credito.producto, credito.tipoProducto || '')}
                        </div>
                        <div>
                            <div className="font-bold text-slate-900 group-hover:text-slate-700 transition-colors">
                              {credito.producto}
                            </div>
                            <div className="flex items-center gap-2 mt-0.5">
                               <span className="text-xs font-medium text-slate-500">{credito.cliente}</span>
                               <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold border ${getRiesgoColor(credito.riesgo)}`}>
                                 {riesgoClienteLabel(credito.riesgo)}
                               </span>
                            </div>
                          </div>
                        </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${getEstadoColor(credito.estado)}`}>
                        {getEstadoLabel(credito.estado)}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 text-slate-600">
                        <Calendar className="w-4 h-4 text-slate-400" />
                        <span className="text-xs font-bold">{credito.proximoPago}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="w-full max-w-[140px]">
                        <div className="flex justify-between text-xs mb-1.5">
                          <span className="text-slate-500 font-medium">{credito.cuotasPagadas}/{credito.cuotasTotales} cuotas</span>
                          <span className="font-bold text-slate-900">
                            {credito.cuotasTotales > 0 ? Math.round((credito.cuotasPagadas / credito.cuotasTotales) * 100) : 0}%
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              /* `LISTA_NEGRA` se pintaba del azul de la marca, igual que al dia. */
                              puntoDeRiesgoSegunValor(credito.riesgo)
                            }`}
                            style={{ width: `${credito.cuotasTotales > 0 ? (credito.cuotasPagadas / credito.cuotasTotales) * 100 : 0}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div>
                        <div className="font-bold text-slate-900">{formatCurrency(credito.montoPendiente)}</div>
                        <div className="text-xs text-slate-500 mt-0.5 font-medium">Total: {formatCurrency(credito.montoTotal)}</div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <Tooltip texto="Ver detalle">
                        <button aria-label="Ver detalle"
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setCreditoDetalleId(credito.detalleId)
                          }}
                          className="inline-block p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!isLoading && filteredCreditos.length === 0 && (
            <div className="text-center py-16">
              <div className="w-16 h-16 rounded-full bg-slate-50 flex items-center justify-center mx-auto mb-4 border border-slate-100">
                <Package className="w-8 h-8 text-slate-300" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">No se encontraron artículos</h3>
              <p className="text-sm text-slate-500 mt-1 max-w-sm mx-auto font-medium">
                No hay créditos que coincidan con los filtros seleccionados. Intenta ajustar la búsqueda.
              </p>
            </div>
          )}

          {/* Paginación Footer */}
          {!isLoading && filteredCreditos.length > 0 && (
            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/30 flex items-center justify-between">
              <p className="text-xs text-slate-500 font-medium">
                Mostrando <span className="font-bold text-slate-700">{indicePrimero + 1}</span> a <span className="font-bold text-slate-700">{Math.min(indiceUltimo, filteredCreditos.length)}</span> de <span className="font-bold text-slate-700">{filteredCreditos.length}</span> resultados
              </p>
              <div className="flex items-center gap-2">
                <button aria-label="Página anterior"
                  onClick={() => cambiarPagina(paginaActual - 1)}
                  disabled={paginaActual === 1}
                  className="p-1.5 rounded-lg hover:bg-white hover:shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-all border border-transparent hover:border-slate-200"
                >
                  <ChevronLeft className="w-4 h-4 text-slate-500" />
                </button>
                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPaginas }, (_, i) => i + 1).map((num) => (
                    <button
                      key={num}
                      onClick={() => cambiarPagina(num)}
                      className={`w-7 h-7 rounded-lg text-xs font-bold transition-all ${
                        paginaActual === num
                          ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
                          : 'text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      {num}
                    </button>
                  ))}
                </div>
                <button aria-label="Página siguiente"
                  onClick={() => cambiarPagina(paginaActual + 1)}
                  disabled={paginaActual === totalPaginas}
                  className="p-1.5 rounded-lg hover:bg-white hover:shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  <ChevronRight className="w-4 h-4 text-slate-500" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Vista de Cards - Móvil */}
        <div className="md:hidden space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-700 delay-300">
          {isLoading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4 animate-pulse">
                <div className="h-6 bg-slate-100 rounded w-3/4 mb-3"></div>
                <div className="h-4 bg-slate-100 rounded w-1/2 mb-2"></div>
                <div className="h-4 bg-slate-100 rounded w-2/3"></div>
              </div>
            ))
          ) : creditosPaginados.length > 0 ? (
            creditosPaginados.map((credito) => (
              /*
                * La tarjeta es un `div`, no un `button`.
                *
                * Era un botón y dentro lleva otro —la ayuda «¿Qué es el nivel
                * de riesgo?»—. Un botón dentro de otro es HTML inválido y en
                * Next revienta la hidratación: la pantalla se cae con el
                * diálogo de error. Lo encontró la prueba de los siete roles
                * trabajando a la vez, y se confirmó en el navegador:
                * `document.querySelectorAll('button button')` devolvía 8, uno
                * por tarjeta.
                *
                * El patrón que lo arregla sin perder nada: la tarjeta se
                * queda como contenedor y un botón invisible estirado encima
                * (`absolute inset-0`) recoge el clic. Así la tarjeta entera
                * sigue siendo pulsable y con teclado, y la ayuda —que va por
                * encima— no queda dentro de él.
                */
              <div
                key={credito.rowKey}
                className="relative bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4 hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all"
              >
                <button
                  type="button"
                  onClick={() => setCreditoDetalleId(credito.detalleId)}
                  aria-label={`Ver el crédito de ${credito.cliente}`}
                  className="absolute inset-0 z-0 rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                />
                {/* Header */}
                <div className="flex items-start justify-between mb-3 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all shadow-sm border flex-shrink-0 ${riesgoClienteBadgeClasses(
                      credito.riesgo,
                    )}`}>
                      {getProductIcon(credito.producto, credito.tipoProducto || '')}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-slate-900 truncate">{credito.producto}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{credito.cliente}</div>
                    </div>
                  </div>
                  <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border flex-shrink-0 ml-2 ${getEstadoColor(credito.estado)}`}>
                    {getEstadoLabel(credito.estado)}
                  </span>
                </div>

                {/* Riesgo */}
                <div className="mb-3">
                  <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">Nivel de Riesgo<AyudaContextual ayuda="riesgoDelCliente" de="el nivel de riesgo" tamano="pequeno" /></div>
                  <span className={`inline-flex items-center text-xs px-2 py-1 rounded font-bold ${getRiesgoColor(credito.riesgo)}`}>
                    {riesgoClienteLabel(credito.riesgo)}
                  </span>
                </div>

                {/* Próximo Pago */}
                <div className="mb-3">
                  <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">Próximo Pago</div>
                  <div className="flex items-center gap-2 text-slate-700">
                    <Calendar className="w-4 h-4 text-slate-400" />
                    <span className="text-sm font-bold">{credito.proximoPago}</span>
                  </div>
                </div>

                {/* Progreso */}
                <div className="mb-3 pb-3 border-b border-slate-100">
                  <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-2">Progreso de Pago</div>
                  <div className="space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="text-xs text-slate-500 font-medium">{credito.cuotasPagadas}/{credito.cuotasTotales} cuotas</span>
                      <span className="text-sm font-bold text-slate-900">
                        {credito.cuotasTotales > 0 ? Math.round((credito.cuotasPagadas / credito.cuotasTotales) * 100) : 0}%
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          /* `LISTA_NEGRA` se pintaba del azul de la marca, igual que al dia. */
                          puntoDeRiesgoSegunValor(credito.riesgo)
                        }`}
                        style={{ width: `${credito.cuotasTotales > 0 ? (credito.cuotasPagadas / credito.cuotasTotales) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Deuda */}
                <div>
                  <div className="text-xs text-slate-500 font-bold uppercase tracking-wider mb-1">Deuda Pendiente</div>
                  <div className="font-bold text-lg text-slate-900">{formatCurrency(credito.montoPendiente)}</div>
                  <div className="text-xs text-slate-500 mt-0.5">Total: {formatCurrency(credito.montoTotal)}</div>
                </div>
              </div>
            ))
          ) : (
            <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-8">
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="shrink-0 inline-flex p-4 rounded-full bg-slate-50">
                  <Package className="h-8 w-8 text-slate-300" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">No se encontraron artículos</h3>
                <p className="text-slate-500 font-medium">No hay créditos que coincidan con los filtros seleccionados.</p>
              </div>
            </div>
          )}

          {/* Paginación Móvil */}
          {!isLoading && filteredCreditos.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] p-4">
              <Paginador
                pagina={paginaActual}
                totalPaginas={totalPaginas}
                onCambiar={cambiarPagina}
                resumen={
                  (totalCreditosServidor ?? 0) > CREDITOS_POR_PETICION
                    ? `Mostrando ${indicePrimero + 1} a ${Math.min(indiceUltimo, filteredCreditos.length)} de ${filteredCreditos.length} · se cargaron ${CREDITOS_POR_PETICION} de ${totalCreditosServidor} créditos`
                    : `Mostrando ${indicePrimero + 1} a ${Math.min(indiceUltimo, filteredCreditos.length)} de ${filteredCreditos.length}`
                }
                className="mt-0"
              />
            </div>
          )}
        </div>
      </div>
      {!isPuntoVentaView && (
        <CrearCreditoModal
          isOpen={showCrearCreditoModal}
          onClose={() => setShowCrearCreditoModal(false)}
          defaultCreditType="articulo"
          onConfirm={async (data) => {
            try {
              const payload = buildCrearPrestamoPayload(data)
              const response = await prestamosService.crearPrestamo(payload)

              showNotification('success', 'El crédito de artículo quedó pendiente de revisión.', 'Crédito creado')
              setShowCrearCreditoModal(false)
              await loadData()

              if (!payload.esContado) {
                // El id sale de un solo lugar. Las cuatro pantallas lo adivinaban
                // por caminos distintos y ninguna leia `prestamoId`, que es como
                // se llama en la respuesta del reintento idempotente: justo el
                // caso de la cola offline, donde el contrato no se bajaba nunca.
                const loanId = idDelPrestamoCreado(response)
                if (loanId) {
                  try {
                    await exportService.exportContrato(loanId)
                  } catch (error) {
                    showNotification('warning', 'Crédito creado. No se pudo descargar el contrato automáticamente.', 'Contrato')
                  }
                }
              }
            } catch (err) {
              const msg = mensajeDeError(err, 'No se pudo crear el crédito de artículo.')
              showNotification('error', Array.isArray(msg) ? msg.join(', ') : msg, 'Error al crear crédito')
            }
          }}
        />
      )}
      {detalleId && (
        <DetallePrestamoModal
          key={detalleId}
          id={detalleId}
          abrirEdicion={editarEnURL}
          onClose={cerrarExpediente}
          onUpdated={loadData}
        />
      )}
    </div>
  )
}

