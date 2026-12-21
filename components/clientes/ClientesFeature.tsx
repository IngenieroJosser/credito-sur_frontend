'use client'
import Buscador from '@/components/ui/Buscador'
import BarraDeFiltros from '@/components/filtros/BarraDeFiltros'
import {
  badgeDeRiesgoSegunValor,
  etiquetaDeRiesgoSegunValor,
  riesgoClienteBadgeClasses,
} from '@/lib/display-labels'
import { estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras'

import Paginador from '@/components/ui/Paginador'
import PanelDeError from '@/components/ui/PanelDeError'
import {
  bandaDeMora,
  claveDeBandaParaBackend,
  nivelDeMoraDeCliente,
  type BandaDeMora,
} from '@/lib/clasificacion-de-mora'
import {
  estadoDeLosIndicadores,
  sePuedenMostrarComoGlobales,
} from '@/lib/offline/estado-de-los-indicadores'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNotification } from '@/components/providers/NotificationProvider'
import { clientesService, Cliente, RespuestaClientes } from '@/services/clientes-service'
import { ClienteAdmin } from '@/lib/clientes-data'
import { usePermission } from '@/hooks/usePermission'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh'
import {
  Filter,
  UserPlus,
  Users,
  User,
  Phone,
  Mail,
  AlertCircle,
  CheckCircle,
  Eye,
  Pencil,
  AlertTriangle,
  Trash2,
  Calendar,
  CalendarClock,
  Clock,
  Banknote,
} from 'lucide-react'
import { puedeCobrarEnOficina } from '@/lib/pagos/cobro-en-oficina'
import { PagoOficinaModal } from '@/components/cobranza/PagoOficina'
import { formatCurrency, cn } from '@/lib/utils'
import { Modal } from '@/components/ui/Modal'
import FiltroRuta from '@/components/filtros/FiltroRuta'
import NuevoClienteModal from '@/components/clientes/NuevoClienteModal'
import ClientePortalModal from '@/components/cliente/ClientePortalModal'
import { offlineStore } from '@/lib/offline/offlineDb'
import { WifiOff } from 'lucide-react'
import { ExportButton } from '@/components/ui/ExportButton'
import { exportService } from '@/services/export-service'
import Tooltip from '@/components/ui/Tooltip'
import MenuAcciones from '@/components/ui/MenuAcciones'
import Insignia from '@/components/ui/Insignia'
import {
  estadoDeEnvioDeCliente,
  etiquetaDeEstadoDeEnvio,
  explicacionDeEstadoDeEnvio,
} from '@/lib/clientes/estado-de-envio'
import GrupoDeFiltros from '@/components/filtros/GrupoDeFiltros'

// Tipos locales
type NivelRiesgo = 'VERDE' | 'AMARILLO' | 'ROJO' | 'LISTA_NEGRA'

interface ClientesFeatureProps {
  initialClientes: ClienteAdmin[]
  basePath?: string
  defaultFilterRiesgo?: string
  defaultFilterEstado?: 'GENERAL' | 'MORA' | 'VENCIDAS'
}

/** Clientes por página del listado; el backend pagina con este límite. */
const CLIENTES_POR_PAGINA = 8

/**
 * Filtros que viajan al backend en cada refetch. La página también, para que
 * un refresco de fondo o un cambio de filtro no pisen la página vigente.
 */
type FiltrosRefetchClientes = {
  search?: string
  ruta?: string | null
  nivelRiesgo?: string
  bandaMora?: string
  frecuencia?: string
  estadoAprobacion?: string
  page?: number
  limit?: number
}

type FiltrosVigentesClientes = {
  search: string
  ruta: string | null
  nivelRiesgo: string
  bandaMora: string
  frecuencia: string
  estadoAprobacion: string
  pagina: number
}

const filtrosDeRefClientes = (
  f: FiltrosVigentesClientes,
): FiltrosRefetchClientes => ({
  search: f.search || undefined,
  ruta: f.ruta || undefined,
  nivelRiesgo: f.nivelRiesgo || undefined,
  bandaMora: f.bandaMora || undefined,
  frecuencia: f.frecuencia || undefined,
  estadoAprobacion: f.estadoAprobacion || undefined,
  page: f.pagina,
  limit: CLIENTES_POR_PAGINA,
})

export default function ClientesFeature({
  initialClientes,
  basePath = '/admin/clientes',
  defaultFilterRiesgo = 'all',
  defaultFilterEstado = 'GENERAL',
}: ClientesFeatureProps) {
  const { can, canForPath, rol } = usePermission()

  // El cliente que llega a pagar a la sede lo atiende la oficina, y su
  // efectivo entra a CAJA-OFICINA. Ver `lib/pagos/cobro-en-oficina.ts`.
  const cobraEnOficina = puedeCobrarEnOficina(rol)
  const [clienteParaCobro, setClienteParaCobro] = useState<ClienteAdmin | null>(null)

  // Verificación de permisos más robusta
  const permitido = can('CLIENTES_VIEW') || canForPath(basePath)
  const puedeCrear = can('CLIENTES_CREATE') || canForPath(basePath)
  const puedeEditar = can('CLIENTES_EDIT') || canForPath(basePath)
  const puedeEliminar = can('CLIENTES_DELETE') || canForPath(basePath)

  const { showNotification } = useNotification()

  const [clientes, setClientes] = useState<ClienteAdmin[]>(initialClientes)
  /**
   * Estadísticas calculadas por el backend sobre el universo completo de
   * clientes del scope del usuario (no solo la página devuelta).
   *
   * `total` es el recuento real: 143 clientes aunque la página solo traiga 100.
   * Se inicializa en null para distinguir "aún no llegaron" de "llegaron en 0".
   */
  const [estadisticasBackend, setEstadisticasBackend] = useState<RespuestaClientes['estadisticas'] | null>(null)
  /**
   * Paginación que devolvió el backend para la consulta vigente.
   *
   * `null` significa modo local/offline: la lista completa está en caché y se
   * filtra y pagina en el navegador. Con backend, `totalPaginas` y `total` se
   * leen de aquí -no de los 8 registros de la página visible-.
   */
  const [paginacionBackend, setPaginacionBackend] = useState<RespuestaClientes['paginacion'] | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [dataSource, setDataSource] = useState<'online' | 'offline'>('online')
  /*
   * El fallo cuando NO hay nada guardado en este equipo.
   *
   * Si la peticion falla y hay cache, se muestra el cache con su aviso de
   * «datos guardados»: eso ya era honesto. Lo que faltaba era el otro caso
   * —navegador nuevo, o cache vacio— donde la lista salia VACIA y se leia como
   * «esta financiera no tiene clientes».
   *
   * Hasta hoy casi no pasaba porque el servidor, al fallar, devolvia
   * `clientes: []` con las estadisticas en cero en vez de dar error. Eso se
   * arreglo en el backend, asi que ahora el error llega de verdad y hay que
   * contarlo.
   */
  const [errorSinCache, setErrorSinCache] = useState<string | null>(null)
  // Sin esto la lista no avisaba que estaba trayendo datos: tras una
  // importacion se quedaba mostrando 'No se encontraron resultados' y de golpe
  // aparecian los clientes, como si no se hubiera actualizado. El listado de
  // creditos ya usaba este patron.
  const [cargando, setCargando] = useState(initialClientes.length === 0)

  /**
   * Indicadores parciales: true cuando la copia local está incompleta y los
   * números de las tarjetas NO representan el conjunto global.
   *
   * Solo ocurre en modo offline (o precarga) cuando no hay estadísticas
   * guardadas del último refresco exitoso, o cuando el número de registros
   * en caché no coincide con el recordCount de esas estadísticas —señal de
   * que la copia local quedó a medias (sync incompleto, borrado parcial).
   */
  const [indicadoresParciales, setIndicadoresParciales] = useState(false)

  const STATS_KEY = 'credisur:clientes-stats-v1'

  type StatsGuardadas = {
    total: number
    sinMora: number
    riesgoMedio: number
    altoRiesgo: number
    fecha: string
    /** Clientes que tenía la copia local cuando se guardaron. */
    recordCount: number
    /** Alcance: id del usuario al que pertenecen (aislamiento por cuenta). */
    usuarioId: string | null
    /**
     * El `lastSyncAt` del almacén cuando se guardaron.
     *
     * El recuento NO demuestra que el contenido sea el mismo: una
     * sincronización que borra dos clientes y añade otros dos deja el mismo
     * número con un conjunto distinto. La generación cambia en cada descarga.
     */
    generacion?: string | null
    /** Si la copia estaba truncada cuando se guardaron. */
    parcial?: boolean
  }

  const leerStatsGuardadas = (): StatsGuardadas | null => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STATS_KEY) : null
      if (!raw) return null
      const parsed = JSON.parse(raw) as StatsGuardadas
      return parsed && typeof parsed.total === 'number' ? parsed : null
    } catch {
      return null
    }
  }

  const usuarioIdActual = (): string | null => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem('user') : null
      return raw ? (JSON.parse(raw).id ?? null) : null
    } catch {
      return null
    }
  }

  const guardarStats = (stats: StatsGuardadas) => {
    try {
      window.localStorage.setItem(STATS_KEY, JSON.stringify(stats))
    } catch { /* almacen lleno o indisponible: no bloquea */ }
  }

  /**
   * Lee las estadísticas guardadas y decide si aplican a la copia local:
   * mismo usuario, y mismo número de registros. Si aplica, alimenta las
   * tarjetas con los valores globales aunque no haya conexión.
   */
  const aplicarStatsGuardadas = useCallback(
    (cachedCount: number, meta?: { generacion?: string | null; parcial?: boolean }) => {
      const guardadas = leerStatsGuardadas()

      /*
       * La decisión vive en `lib/offline/estado-de-los-indicadores.ts`, con
       * los CUATRO estados separados: al día, desactualizada, parcial y no
       * disponible. Aquí había dos -«aplica» o «no aplica»- y por tanto
       * «desactualizada» y «parcial» se veían igual, que son cosas distintas:
       * una es que falta lo nuevo y la otra que falta parte de lo viejo y no
       * va a llegar por su cuenta.
       */
      const estado = estadoDeLosIndicadores(
        guardadas,
        {
          registros: cachedCount,
          generacion: meta?.generacion,
          parcial: meta?.parcial,
        },
        usuarioIdActual(),
      )

      if (!guardadas || !sePuedenMostrarComoGlobales(estado)) {
        setEstadisticasBackend(null)
        setIndicadoresParciales(true)
        return
      }
      setEstadisticasBackend({
        total: guardadas.total,
        buenComportamiento: 0,
        enRiesgo: 0,
        scorePromedio: 0,
        sinMora: guardadas.sinMora,
        riesgoMedio: guardadas.riesgoMedio,
        altoRiesgo: guardadas.altoRiesgo,
      })
      setIndicadoresParciales(false)
    },
    [],
  )

  useEffect(() => {
    if (initialClientes.length === 0) {
      // Precarga desde caché para pintar algo al instante. NO se marca como
      // "offline": todavía no se ha intentado la petición online. Marcarlo aquí
      // hacía parpadear el aviso "Mostrando datos guardados localmente" en cada
      // carga, aun con conexión. El aviso solo debe salir si la petición falla.
      void (async () => {
        try {
          const offlineData =
            await offlineStore.getAll<ClienteAdmin>('clientes')
          if (offlineData.length === 0) return
          setClientes(offlineData)

          /*
           * La GENERACION de la copia, no solo su recuento.
           *
           * Antes se pasaba el número de registros y se comparaba con el que
           * tenían las cifras guardadas. Coincidir no demuestra nada: una
           * sincronización que borra dos clientes y añade otros dos deja el
           * mismo recuento con un conjunto distinto. `lastSyncAt` cambia en
           * cada descarga, y `parcial` dice si quedó truncada.
           */
          const meta = await offlineStore.getSyncMeta('clientes')
          aplicarStatsGuardadas(offlineData.length, {
            generacion: meta?.lastSyncAt,
            parcial: meta?.parcial,
          })
        } catch {
          /* la copia local no se pudo leer: la petición online decidirá */
        }
      })()
    } else {
      offlineStore.saveMany('clientes', initialClientes).catch(() => {})
    }
  }, [initialClientes, aplicarStatsGuardadas])

  /**
   * Refetch con filtros remotos.
   *
   * `search`, `ruta` y `LISTA_NEGRA` se evalúan en el backend sobre el
   * conjunto completo autorizado — la página local de 100 no contiene a
   * los clientes 101+ y un filtro local nunca los encontraría.
   *
   * Las bandas de mora (AL_DIA, LEVE, PRECAUCION...) no tienen equivalente
   * en el backend (filtran por diasMora de cada fila) y siguen aplicándose
   * en local sobre lo que el backend devolvió.
   */
  /*
   * Numero de la ultima peticion de clientes en vuelo.
   *
   * El debounce de 300 ms reduce los cruces pero no los elimina: una
   * recarga por tiempo real puede quedar detras de una busqueda lenta, y
   * su respuesta vieja pisaria la nueva. Solo la ultima manda, igual que
   * en creditos-articulos y en el historial de pagos.
   */
  const peticionRef = useRef(0)

  const refetch = useCallback(async (filtrosRemotos?: FiltrosRefetchClientes) => {
    const peticion = ++peticionRef.current
    const pagina = Math.max(1, Number(filtrosRemotos?.page) || 1)
    const limite = Math.min(
      Math.max(1, Number(filtrosRemotos?.limit) || CLIENTES_POR_PAGINA),
      200,
    )
    // Solo se muestra el esqueleto si no hay nada en pantalla; en un refresco de
    // fondo con datos ya visibles haria parpadear la tabla.
    setClientes((actuales) => {
      if (actuales.length === 0) setCargando(true)
      return actuales
    })
    try {
      const fresh = await clientesService.obtenerConEstadisticas({
        search: filtrosRemotos?.search || undefined,
        ruta: filtrosRemotos?.ruta || undefined,
        nivelRiesgo: filtrosRemotos?.nivelRiesgo || undefined,
        bandaMora: filtrosRemotos?.bandaMora || undefined,
        frecuencia: filtrosRemotos?.frecuencia || undefined,
        estadoAprobacion: filtrosRemotos?.estadoAprobacion || undefined,
        page: pagina,
        limit: limite,
      })
      // Una respuesta vieja no pisa la de una busqueda mas reciente.
      if (peticion !== peticionRef.current) return
      // Una respuesta vacia es una respuesta valida: puede que de verdad no haya
      // clientes. Antes se exigia length > 0 y al borrarlos todos se caia al
      // cache, mostrando "datos guardados localmente" con la conexion intacta y
      // repintando clientes que ya no existen.
      if (Array.isArray(fresh.clientes)) {
        setClientes(fresh.clientes as ClienteAdmin[])
        setEstadisticasBackend(fresh.estadisticas)
        setPaginacionBackend(fresh.paginacion)
        setIndicadoresParciales(false)
        setErrorSinCache(null)
        offlineStore.saveMany('clientes', fresh.clientes as ClienteAdmin[]).catch(() => {})
        setDataSource('online')
        /*
         * Persistir las estadísticas con su fecha y alcance.
         *
         * La copia local de clientes la completa el syncManager (páginas
         * hasta 143); aquí se guarda la página visible. El recordCount
         * correcto para validar la completitud NO es el de la página sino
         * el del sync: se lee el que dejó el último downloadClientes.
         */
        void (async () => {
          try {
            const n = await offlineStore.count('clientes')
            /*
             * Se guarda también la GENERACION de la copia -el `lastSyncAt` del
             * almacén- y si quedó truncada. Con solo el recuento no se podía
             * distinguir «estas cifras son de esta copia» de «son de otra
             * descarga que casualmente tenía los mismos registros».
             */
            const meta = await offlineStore.getSyncMeta('clientes')
            guardarStats({
              total: fresh.estadisticas.total,
              sinMora: fresh.estadisticas.sinMora ?? 0,
              riesgoMedio: fresh.estadisticas.riesgoMedio ?? 0,
              altoRiesgo: fresh.estadisticas.altoRiesgo ?? 0,
              fecha: new Date().toISOString(),
              recordCount: Math.max(n, fresh.clientes.length),
              usuarioId: usuarioIdActual(),
              generacion: meta?.lastSyncAt ?? null,
              parcial: meta?.parcial ?? false,
            })
          } catch {
            /* el almacén no respondió: las cifras se quedan sin persistir */
          }
        })()
        return
      }
      const cached = await offlineStore.getAll<ClienteAdmin>('clientes')
      if (peticion !== peticionRef.current) return
      if (cached.length > 0) {
        setClientes(cached)
        setPaginacionBackend(null)
        setDataSource('offline')
        aplicarStatsGuardadas(cached.length)
      }
    } catch (error) {
      if (peticion !== peticionRef.current) return
      try {
        const cached = await offlineStore.getAll<ClienteAdmin>('clientes')
        // La lectura del cache tambien es await: revalidar por si una
        // peticion mas nueva empezo mientras tanto.
        if (peticion !== peticionRef.current) return
        setPaginacionBackend(null)
        if (cached.length > 0) {
          setClientes(cached)
          setDataSource('offline')
          aplicarStatsGuardadas(cached.length)
        } else {
          setErrorSinCache(
            mensajeDeError(error, 'No se pudo cargar la lista de clientes'),
          )
        }
      } catch {
        setErrorSinCache(
          mensajeDeError(error, 'No se pudo cargar la lista de clientes'),
        )
      }
    } finally {
      if (peticion === peticionRef.current) setCargando(false)
    }
  }, [])

  // Carga inicial. Sin esto la lista solo se llenaba cuando llegaba un evento
  // de tiempo real o al volver el foco a la pestana: al entrar se quedaba
  // vacia y habia que recargar la pagina. El listado de creditos si tenia esta
  // carga de montaje; este no.
  useEffect(() => {
    void refetch({ page: 1, limit: CLIENTES_POR_PAGINA })
  }, [refetch])

  const [searchTerm, setSearchTerm] = useState('')
  const [filterRiesgo, setFilterRiesgo] = useState<string>(
    defaultFilterRiesgo === 'VERDE'
      ? 'AL_DIA'
      : defaultFilterRiesgo === 'AMARILLO'
        ? 'PRECAUCION'
        : defaultFilterRiesgo === 'ROJO'
          ? 'CRITICO'
          : defaultFilterRiesgo,
  )
  const [filterEstadoCuenta, setFilterEstadoCuenta] = useState<'GENERAL' | 'MORA' | 'VENCIDAS'>(
    defaultFilterEstado,
  )
  const [filterRuta, setFilterRuta] = useState<string | null>(null)
  /**
   * Frecuencia de pago de sus créditos. Viaja al backend igual que la ruta y
   * el estado: el filtro se resuelve en SQL con un `prestamos.some`, así que
   * un cliente con varios créditos aparece una sola vez en cuanto uno de
   * ellos coincide, y los conteos y la paginación quedan coherentes.
   */
  const [filterFrecuencia, setFilterFrecuencia] = useState<string>('all')

  /**
   * Filtros remotos: search, ruta y LISTA_NEGRA se evalúan en el backend
   * sobre el conjunto completo autorizado.
   *
   * La página local (100) no contiene a los clientes 101+: un filtro local
   * jamás los encontraría. Al cambiar cualquiera de los tres, se vuelve a
   * pedir la lista con los parámetros al backend (debounce 300ms).
   *
   * Las bandas de mora (AL_DIA, LEVE...) TAMBIEN viajan desde que el backend
   * las evalúa en SQL y antes de paginar. Antes se aplicaban aquí sobre los
   * 100 recibidos: un cliente crítico en la posición 101 no aparecía nunca al
   * filtrar por «Crítico», mientras la tarjeta de indicadores sí lo contaba
   * porque esa se calcula sobre el scope completo. La cifra y la lista decían
   * cosas distintas.
   *
   * `LISTA_NEGRA` y `PENDIENTE` siguen por su propio camino: no son bandas de
   * mora. La primera es una decisión del negocio sobre el cliente y la segunda
   * un estado de aprobación.
   */
  const filtroRemotoActivo = useRef(false)
  const riesgoRemoto = filterRiesgo === 'LISTA_NEGRA' ? 'LISTA_NEGRA' : ''
  const bandaRemota = claveDeBandaParaBackend(filterRiesgo) ?? ''
  const estadoAprobacionRemota = filterRiesgo === 'PENDIENTE' ? 'PENDIENTE' : ''

  /*
   * Los refrescos de fondo conservan los filtros que la persona tiene puestos.
   *
   * Antes los dos recibian `refetch` directo, y cada uno fallaba a su manera:
   *
   *  - `usePageFocusRefresh(refetch)` lo llama SIN argumentos, asi que al
   *    volver a la pestaña la lista se recargaba sin filtro mientras los
   *    chips seguian marcados: la pantalla decia «Critico» y enseñaba todo.
   *  - `useRealtimeData(..., refetch)` lo llama CON el payload del evento,
   *    asi que ese objeto entraba como `{search, ruta, nivelRiesgo}`. Eso es
   *    lo que TypeScript estaba rechazando —el frontend no compilaba— y no
   *    era solo un tipo: un evento del socket podia reescribir el filtro.
   *
   * Los filtros van en un `ref` a proposito: si el callback dependiera de
   * ellos, cada tecla del buscador volveria a suscribir el socket.
   */
  const filtrosVigentes = useRef({
    search: '',
    ruta: null as string | null,
    nivelRiesgo: '',
    bandaMora: '',
    frecuencia: '',
    estadoAprobacion: '',
    pagina: 1,
  })

  useEffect(() => {
    filtrosVigentes.current = {
      search: searchTerm.trim(),
      ruta: filterRuta,
      nivelRiesgo: riesgoRemoto,
      bandaMora: bandaRemota,
      frecuencia: filterFrecuencia === 'all' ? '' : filterFrecuencia,
      estadoAprobacion: estadoAprobacionRemota,
      pagina: currentPage,
    }
  }, [searchTerm, filterRuta, riesgoRemoto, bandaRemota, filterFrecuencia, estadoAprobacionRemota, currentPage])

  const refrescarEnSegundoPlano = useCallback(() => {
    const f = filtrosVigentes.current
    void refetch({
      search: f.search || undefined,
      ruta: f.ruta || undefined,
      nivelRiesgo: f.nivelRiesgo || undefined,
      bandaMora: f.bandaMora || undefined,
      frecuencia: f.frecuencia || undefined,
      estadoAprobacion: f.estadoAprobacion || undefined,
      page: f.pagina,
      limit: CLIENTES_POR_PAGINA,
    })
  }, [refetch])

  // Tiempo real: refresca ante cualquier cambio del backend
  useRealtimeData(
    [
      'clientes_actualizados',
      'prestamos_actualizados',
      'pagos_actualizados',
      'rutas_actualizadas',
      'dashboards_actualizados',
    ],
    refrescarEnSegundoPlano,
  )

  // Refresca silenciosamente al volver al foco o al reconectar el socket
  usePageFocusRefresh(refrescarEnSegundoPlano)
  useEffect(() => {
    if (!filtroRemotoActivo.current) {
      filtroRemotoActivo.current = true
      return // el montaje ya dispara el refetch inicial
    }
    const timer = setTimeout(() => {
      // Cambió un filtro: la página vuelve a la primera aunque se viniera de
      // la 4; si no, se pediría la página 4 de un resultado más corto.
      setCurrentPage(1)
      filtrosVigentes.current = {
        ...filtrosVigentes.current,
        pagina: 1,
      }
      void refetch({
        search: searchTerm.trim() || undefined,
        ruta: filterRuta || undefined,
        nivelRiesgo: riesgoRemoto || undefined,
        bandaMora: bandaRemota || undefined,
        frecuencia: filterFrecuencia !== 'all' ? filterFrecuencia : undefined,
        estadoAprobacion: estadoAprobacionRemota || undefined,
        page: 1,
        limit: CLIENTES_POR_PAGINA,
      })
    }, 300)
    return () => clearTimeout(timer)
  }, [searchTerm, filterRuta, riesgoRemoto, bandaRemota, filterFrecuencia, estadoAprobacionRemota, refetch])

  /**
   * Cambia de página pidiéndola al backend con los filtros vigentes.
   * Sin red, la paginación local usa el mismo número de página.
   */
  const cambiarDePagina = (pagina: number) => {
    const siguiente = Math.max(1, Math.floor(Number(pagina) || 1))
    setCurrentPage(siguiente)
    const f = { ...filtrosVigentes.current, pagina: siguiente }
    filtrosVigentes.current = f
    void refetch(filtrosDeRefClientes(f))
  }

  /**
   * Si una baja o un filtro deja la página actual fuera de rango, retrocede
   * a la última página real en vez de mostrar una tabla vacía engañosa.
   */
  useEffect(() => {
    if (!paginacionBackend) return
    const ultima = Math.max(1, paginacionBackend.totalPaginas)
    if (currentPage > ultima) {
      setCurrentPage(ultima)
      const f = { ...filtrosVigentes.current, pagina: ultima }
      filtrosVigentes.current = f
      void refetch(filtrosDeRefClientes(f))
    }
  }, [paginacionBackend, currentPage, refetch])

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false)
  const [clientToDelete, setClientToDelete] = useState<Cliente | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false)
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false)
  const [clientToEdit, setClientToEdit] = useState<ClienteAdmin | null>(null)

  const normalizeEstadoFilter = (value: string) => {
    if (value === 'VERDE') return 'AL_DIA'
    if (value === 'AMARILLO') return 'PRECAUCION'
    if (value === 'ROJO') return 'CRITICO'
    return value
  }

  /*
   * La banda de mora la decide el SERVIDOR.
   *
   * Aquí había una copia de la escala -`dias >= 8`, `>= 5`, `>= 3`, `>= 1`-
   * mientras el SQL de las tarjetas tenía los mismos cortes escritos otra
   * vez. Tres copias de los mismos cuatro números, y nada que impidiera que
   * una se moviera sola: era exactamente lo que hacía imposible contestar si
   * el alto riesgo empieza a los cinco días o a los ocho.
   *
   * `GET /clients` devuelve ahora `nivelMora` ya clasificado.
   * `nivelDeMoraDeCliente` lo lee, y solo si no viene -la copia sin conexión,
   * bajada antes de que el backend lo mandara- cae a la escala espejo de
   * `lib/clasificacion-de-mora.ts`.
   */
  const nivelMoraDe = (cliente: ClienteAdmin) =>
    nivelDeMoraDeCliente({
      nivelMora: (cliente as { nivelMora?: string | null }).nivelMora,
      diasMora: getDiasMoraOrNull(cliente),
    })

  /*
   * El color y el nombre del nivel salen de `lib/display-labels`.
   *
   * Estaban aqui en dos `switch` con tonos propios -`precaucion` en ambar
   * donde el resto usa amarillo, `critico` en `red` donde el resto usa
   * `rose`- y, ademas, pintados con `ring-*` en vez del borde que usa el
   * resto del sistema. La forma del distintivo tambien cuenta como estilo, asi
   * que el marcado pasa a `border`.
   *
   * Se usa el despachador porque por aqui entran las dos formas: los cinco
   * niveles de mora en minusculas y `lista_negra`, que es de la escala del
   * cliente.
   */
  const getEstadoMoraColor = (nivel: string) => badgeDeRiesgoSegunValor(nivel)

  const getEstadoMoraLabel = (nivel: string) =>
    etiquetaDeRiesgoSegunValor(nivel)

  // Los dias de mora llegan YA en el listado (`clients.service.ts`: la consulta trae la
  // cuota impaga mas antigua de cada prestamo y calcula los dias ahi mismo).
  //
  // Aqui habia un efecto que, por cada cliente visible, pedia su detalle completo con
  // sus prestamos y sus cuotas solo para sacar ese numero. Medido: 33 peticiones en 3,9 s
  // con OCHO clientes, de las cuales 8 eran `/clients/:id`. Con trescientos clientes eran
  // trescientas peticiones, y de ahi que el listado tardara una eternidad en dejar de
  // decir "Calculando...".
  const diasMoraByClientId = useMemo(() => {
    const mapa: Record<string, number> = {}
    for (const c of Array.isArray(clientes) ? clientes : []) {
      const id = String(c?.id || '')
      if (!id) continue
      // Aqui habia un `?? 0`, y con el el mapa acababa teniendo una entrada para
      // TODOS los clientes: la del que no traia `diasMora` valia 0. Como
      // `getDiasMoraOrNull` pregunta si la entrada existe, nunca volvia a
      // devolver null, el estado neutro "Calculando..." no se pintaba jamas y cada
      // cliente salia en verde "Al dia" —justo lo que el comentario de esa funcion
      // dice que hay que evitar—. Y el listado ni siquiera recibia el campo: el
      // backend no lo mandaba.
      const dias = c?.diasMora
      if (dias === undefined || dias === null) continue
      mapa[id] = Number(dias)
    }
    return mapa
  }, [clientes])
  const getDiasMoraCliente = (cliente: ClienteAdmin) =>
    Number(diasMoraByClientId[String(cliente?.id || '')] ?? cliente?.diasMora ?? 0)

  /**
   * Días de mora, o null si TODAVÍA no se conocen.
   *
   * La lista se pinta antes de saber la mora real: el backend no siempre la
   * manda y el frontend la calcula después, cliente por cliente. Mientras tanto
   * no se puede afirmar "Al día", porque un cliente crítico se mostraría en
   * verde hasta que llega el cálculo. Devolver null permite pintar un estado
   * neutro de "calculando" en vez de una afirmación que puede ser falsa.
   *
   * Se distingue "sin dato" de "cero": un 0 que viene del backend o del cálculo
   * es un "Al día" real y sí se muestra; solo el hueco previo queda neutro.
   */
  const getDiasMoraOrNull = (cliente: ClienteAdmin): number | null => {
    const id = String(cliente?.id || '')
    const calculado = diasMoraByClientId[id]
    if (calculado !== undefined) return Number(calculado)
    const delBackend = cliente?.diasMora
    if (delBackend !== undefined && delBackend !== null) return Number(delBackend)
    return null
  }

  const getEstadoCuentaFiltro = (cliente: ClienteAdmin) => {
    // Pendiente de aprobación va PRIMERO, antes que la mora: un cliente sin aprobar
    // todavía no tiene créditos, así que caía en "Al día" junto a los que están al
    // corriente de pago. Son dos cosas distintas —uno no debe nada, el otro ni
    // siquiera ha empezado— y mezclarlos dejaba sin manera de encontrar los que
    // esperan aprobación.
    if (cliente.estadoAprobacion === 'PENDIENTE') return 'PENDIENTE'

    if (cliente.nivelRiesgo === 'LISTA_NEGRA') return 'LISTA_NEGRA'

    switch (nivelMoraDe(cliente)) {
      case 'minimo':
        return 'AL_DIA'
      case 'leve':
        return 'LEVE'
      case 'precaucion':
        return 'PRECAUCION'
      case 'moderado':
        return 'MODERADO'
      case 'critico':
        return 'CRITICO'
      default:
        return 'AL_DIA'
    }
  }

  const handleDeleteClick = (cliente: Cliente) => {
    setClientToDelete(cliente)
    setIsDeleteModalOpen(true)
  }

  const confirmDelete = async () => {
    if (!clientToDelete) return

    setIsDeleting(true)
    try {
      await clientesService.eliminarCliente(clientToDelete.id)
      setClientes((prev) => prev.filter((c) => c.id !== clientToDelete.id))
      setIsDeleteModalOpen(false)
      setClientToDelete(null)
      refrescarEnSegundoPlano()
      showNotification('success', 'El cliente ha sido archivado exitosamente', 'Cliente Archivado')
    } catch (error) {
      if (estadoDeError(error) === 404 || estadoDeError(error) === 500) {
        setClientes((prev) => prev.filter((c) => c.id !== clientToDelete.id))
        setIsDeleteModalOpen(false)
        setClientToDelete(null)
        refrescarEnSegundoPlano()
        showNotification(
          'warning',
          'Cliente eliminado del cache local (no existía en el servidor)',
          'Cliente Offline Eliminado',
        )
      } else {
        showNotification(
          'error',
          'No se pudo archivar el cliente. Por favor intente de nuevo.',
          'Error',
        )
      }
    } finally {
      setIsDeleting(false)
    }
  }

  const esMora = (cliente: ClienteAdmin) =>
    (cliente.montoMora ?? 0) > 0 || (cliente.diasMora ?? 0) > 0
  const esVencida = (cliente: ClienteAdmin) => (cliente.diasMora ?? 0) >= 30

  const totalClientesMora = useMemo(() => clientes.filter(esMora).length, [clientes])
  const totalClientesVencidas = useMemo(() => clientes.filter(esVencida).length, [clientes])

  /*
   * Memorizada a proposito.
   *
   * Era un `.filter` suelto en el cuerpo del componente, asi que se recorria
   * la lista entera en CADA render -y de ella cuelgan las tarjetas, la
   * paginacion y la tabla-. Con el filtro de banda viajando al backend, el
   * compilador de reglas de hooks ademas avisa de que una dependencia asi
   * puede cambiar por debajo del memo que la consume.
   */
  const filteredClientes = useMemo(() => clientes.filter((cliente) => {
    // El `search` ya viajó al backend (multi-palabra); este filtro cubre la
    // copia local/offline y aplica la misma regla: cada palabra en un campo.
    /*
     * Los campos replican los de `Cliente.busquedaNorm` en el backend
     * (código, documento, nombres, apellidos, teléfono, correo): si el
     * servidor encontró al cliente por teléfono o código, el filtro local
     * no puede descartarlo.
     */
    const matchesSearch = coincideConBusqueda(
      [cliente.nombres, cliente.apellidos, cliente.dni, cliente.codigo, cliente.telefono, cliente.correo],
      searchTerm,
    )
    const estadoFiltro = normalizeEstadoFilter(filterRiesgo)
    const matchesRiesgo = estadoFiltro === 'all' || getEstadoCuentaFiltro(cliente) === estadoFiltro
    const matchesRuta = !filterRuta || filterRuta === '' || cliente.rutaId === filterRuta
    const matchesEstado =
      filterEstadoCuenta === 'GENERAL'
        ? true
        : filterEstadoCuenta === 'MORA'
          ? esMora(cliente)
          : esVencida(cliente)

    return matchesSearch && matchesRiesgo && matchesRuta && matchesEstado
  }), [clientes, searchTerm, filterRiesgo, filterRuta, filterEstadoCuenta, diasMoraByClientId])

  const stats = useMemo(() => {
    const base = Array.isArray(filteredClientes) ? filteredClientes : []
    const getDias = (c: (typeof base)[number]) =>
      Number(diasMoraByClientId[String(c?.id || '')] ?? c?.diasMora ?? 0)

    /*
     * Los indicadores vienen del backend cuando están disponibles.
     *
     * El backend calcula buenEstado/riesgoMedio/altoRiesgo sobre el scope
     * COMPLETO del usuario (no solo la página), con el mismo SQL que usa
     * para todos los demás conteos de estadísticas. Si el backend no los
     * manda (respuesta legada o modo offline), se calcula sobre la página
     * local como fallback, dejando claro que son parciales.
     *
     * `total` siempre usa el recuento real del backend: 143, no base.length.
     */
    /*
     * El respaldo local agrupa con `bandaDeMora`, no con umbrales escritos
     * aquí.
     *
     * Antes esto decía `d >= 1 && d <= 4` y `getDias(c) >= 5`: la CUARTA copia
     * de los mismos cortes, después del SQL del backend, el clasificador del
     * componente y el filtro. Si el negocio moviera un umbral, las tarjetas
     * del modo sin conexión seguirían contando con el viejo y nadie lo notaría
     * hasta comparar dos pantallas.
     */
    const cuantosEn = (banda: BandaDeMora) =>
      base.filter((c) => bandaDeMora(getDias(c)) === banda).length

    const buenEstado =
      estadisticasBackend?.sinMora != null
        ? estadisticasBackend.sinMora
        : cuantosEn('sinMora')

    const riesgoMedio =
      estadisticasBackend?.riesgoMedio != null
        ? estadisticasBackend.riesgoMedio
        : cuantosEn('riesgoMedio')

    const altoRiesgo =
      estadisticasBackend?.altoRiesgo != null
        ? estadisticasBackend.altoRiesgo
        : cuantosEn('altoRiesgo')

    return {
      total: estadisticasBackend?.total ?? base.length,
      buenEstado,
      riesgoMedio,
      altoRiesgo,
      totalDeuda: base.reduce((sum: number, c) => sum + Number(c?.montoTotal ?? 0), 0),
      totalMora: base.reduce((sum: number, c) => sum + Number(c?.montoMora ?? 0), 0),
    }
  }, [filteredClientes, diasMoraByClientId, estadisticasBackend])

  const paginaLocal = !paginacionBackend || dataSource === 'offline'
  /*
   * `totalRegistros` es el recuento real del conjunto filtrado, no el de la
   * página: con backend lo calcula el servidor (143 aunque la página traiga
   * 8); sin señal es toda la copia local. La tabla solo tiene en memoria la
   * página visible, así que el total puede ser mayor que `filteredClientes`.
   */
  const totalRegistros = paginaLocal
    ? filteredClientes.length
    : paginacionBackend.total
  const totalPages = paginaLocal
    ? Math.max(1, Math.ceil(filteredClientes.length / CLIENTES_POR_PAGINA))
    : Math.max(1, paginacionBackend.totalPaginas)
  const indexOfLastItem = currentPage * CLIENTES_POR_PAGINA
  const indexOfFirstItem = indexOfLastItem - CLIENTES_POR_PAGINA
  const currentItems = paginaLocal
    ? filteredClientes.slice(indexOfFirstItem, indexOfLastItem)
    : filteredClientes

  if (!permitido) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs text-slate-600 font-bold border border-slate-200">
            <Users className="h-3.5 w-3.5" />
            <span>Acceso no autorizado</span>
          </div>
          <p className="mt-4 text-slate-500 font-medium">No tienes permisos para ver Clientes.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-primary/20 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 px-6 md:px-8 py-8 space-y-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-xs text-primary tracking-wide font-bold border border-primary/20 mb-2">
              <User className="h-3.5 w-3.5" />
              <span>Gestión de Clientes</span>
            </div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              <span className="text-blue-600">Listado de </span>
              <span className="text-orange-500">Clientes</span>
            </h1>
          </div>
          {/*
            Los dos botones van juntos, a la derecha.

            La fila es `justify-between` con TRES hijos —el titulo, «Nuevo
            Cliente» y «Exportar Clientes»—, asi que el del medio quedaba
            suelto en mitad de la cabecera, lejos del otro boton y lejos del
            titulo. Agrupados, la cabecera vuelve a ser dos cosas: de que es
            esta pantalla, y que se puede hacer en ella.

            `group` en el boton porque el icono traia `group-hover:` sin
            ningun `group` encima: ese hover no se disparaba nunca.
          */}
          <div className="flex flex-wrap items-center gap-3 md:justify-end">
            {puedeCrear && (
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="group inline-flex items-center gap-2 px-6 py-2.5 bg-white border border-slate-300 text-slate-700 rounded-xl hover:border-slate-400 hover:bg-slate-50 transition-all duration-200 shadow-sm font-bold text-sm"
              >
                <UserPlus className="w-4 h-4 text-slate-500 group-hover:text-slate-900 transition-colors" />
                Nuevo Cliente
              </button>
            )}
            <ExportButton
            onExportExcel={() =>
              exportService.exportClientes('excel', {
                nivelRiesgo: filterRiesgo === 'LISTA_NEGRA' ? filterRiesgo : undefined,
                ruta: filterRuta || undefined,
                search: searchTerm || undefined,
                frecuencia: filterFrecuencia !== 'all' ? filterFrecuencia : undefined,
              })
            }
            onExportPDF={() =>
              exportService.exportClientes('pdf', {
                nivelRiesgo: filterRiesgo === 'LISTA_NEGRA' ? filterRiesgo : undefined,
                ruta: filterRuta || undefined,
                search: searchTerm || undefined,
                frecuencia: filterFrecuencia !== 'all' ? filterFrecuencia : undefined,
              })
            }
              label="Exportar Clientes"
            />
          </div>
        </div>

        {/*
          El fallo, cuando no hay ni un dato que mostrar.
          Con datos en pantalla no se interrumpe: ahi vale el aviso de abajo.
        */}
        {errorSinCache && clientes.length === 0 && !cargando ? (
          <PanelDeError
            titulo="No se pudo cargar la lista de clientes"
            mensaje={errorSinCache}
            onReintentar={() => {
              setErrorSinCache(null)
              refrescarEnSegundoPlano()
            }}
          />
        ) : null}

        {dataSource === 'offline' && (
          <div className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-700">
            <WifiOff className="h-3.5 w-3.5" />
            {typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'Sin conexión: mostrando los datos guardados en este equipo.'
              : 'No se pudo actualizar la lista; se muestran los últimos datos guardados.'}
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
          <div className="p-5 rounded-2xl border border-slate-200 bg-white sm:bg-white/80 sm:backdrop-blur-sm shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Total Clientes{indicadoresParciales ? ' (parcial)' : ''}
              </span>
              <User className="w-4 h-4 text-primary" />
            </div>
            <p className="text-3xl font-bold text-slate-900">{stats.total}</p>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 bg-white sm:bg-white/80 sm:backdrop-blur-sm shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-bold text-emerald-600 uppercase tracking-wider">
                Buen Estado{indicadoresParciales ? ' (parcial)' : ''}
              </span>
              <CheckCircle className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="text-3xl font-bold text-slate-900">{stats.buenEstado}</p>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 bg-white sm:bg-white/80 sm:backdrop-blur-sm shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-bold text-amber-600 uppercase tracking-wider">
                Riesgo Medio{indicadoresParciales ? ' (parcial)' : ''}
              </span>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            <p className="text-3xl font-bold text-slate-900">{stats.riesgoMedio}</p>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 bg-white sm:bg-white/80 sm:backdrop-blur-sm shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-bold text-rose-600 uppercase tracking-wider">
                Alto Riesgo{indicadoresParciales ? ' (parcial)' : ''}
              </span>
              <AlertCircle className="w-4 h-4 text-rose-600" />
            </div>
            <p className="text-3xl font-bold text-slate-900">{stats.altoRiesgo}</p>
          </div>
        </div>

        {/*
          Región viva del listado: anuncia el total real y la página. Con
          backend el total del servidor puede superar lo que hay en memoria
          —la tabla solo tiene la página visible—; la comparación lo dice.
        */}
        <span role="status" className="sr-only">
          {totalRegistros > filteredClientes.length
            ? `${totalRegistros} clientes en total, página ${currentPage} de ${totalPages}`
            : `${totalRegistros} cliente${totalRegistros === 1 ? '' : 's'}`}
        </span>

        {/*
          La colocacion la decide `BarraDeFiltros`, no esta pantalla.

          Aqui estaban las mismas clases escritas a mano —cada grupo en su
          linea, el buscador en la suya por debajo de 1536— con la medicion
          anotada al lado. Era correcto y era una copia: en cuanto la misma
          regla hiciera falta en otra pantalla, habria dos sitios donde
          cambiarla. Vive en el componente, con la medicion dentro.
        */}
        <BarraDeFiltros
          buscador={
            <Buscador
              etiqueta="Buscar cliente, cédula o teléfono..."
              valor={searchTerm} cambiar={texto => { setSearchTerm(texto); setCurrentPage(1) }}
              buscando={cargando}
              opciones={clientes.flatMap(c => [c.nombres + " " + c.apellidos, c.dni, c.telefono])}
            />
          }
        >
          <GrupoDeFiltros
            sinMarco
            nombre="Estado"
            icono={<Filter className="h-3.5 w-3.5" />}
            valor={filterRiesgo}
            onChange={(v) => {
              setFilterRiesgo(v)
              setCurrentPage(1)
            }}
            opciones={[
              { id: 'all', label: 'Todos' },
              { id: 'PENDIENTE', label: 'Pendientes' },
              { id: 'AL_DIA', label: 'Al día' },
              { id: 'LEVE', label: 'Leve' },
              { id: 'PRECAUCION', label: 'Precaución' },
              { id: 'MODERADO', label: 'Moderado' },
              { id: 'CRITICO', label: 'Crítico' },
              { id: 'LISTA_NEGRA', label: 'Lista Negra' },
            ]}
          />

          <FiltroRuta
            onRutaChange={(rutaId) => {
              setFilterRuta(rutaId)
              setCurrentPage(1)
            }}
            selectedRutaId={filterRuta}
            layout="wrap"
            showAllOption={true}
            hideLabel={true}
          />

          <GrupoDeFiltros
            sinMarco
            nombre="Frecuencia"
            icono={<CalendarClock className="h-3.5 w-3.5" />}
            valor={filterFrecuencia}
            onChange={(v) => {
              setFilterFrecuencia(v)
              setCurrentPage(1)
            }}
            opciones={[
              { id: 'all', label: 'Todas' },
              { id: 'DIARIO', label: 'Diario' },
              { id: 'SEMANAL', label: 'Semanal' },
              { id: 'QUINCENAL', label: 'Quincenal' },
              { id: 'MENSUAL', label: 'Mensual' },
            ]}
          />
        </BarraDeFiltros>

        <div className="hidden md:block bg-white sm:bg-white/80 sm:backdrop-blur-sm border border-slate-200 rounded-2xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-slate-50/50 border-b border-slate-200">
                  <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Cliente
                  </th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Estado
                  </th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Finanzas
                  </th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Última visita
                  </th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Contacto
                  </th>
                  <th className="px-6 py-4 text-right text-xs font-bold text-slate-500 uppercase tracking-wider"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cargando ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      <td className="px-6 py-4">
                        <div className="h-10 w-48 rounded-lg bg-slate-100" />
                      </td>
                      <td className="px-6 py-4">
                        <div className="h-6 w-24 rounded-full bg-slate-100" />
                      </td>
                      <td className="px-6 py-4">
                        <div className="h-4 w-28 rounded bg-slate-100" />
                      </td>
                      <td className="px-6 py-4">
                        <div className="h-4 w-20 rounded bg-slate-100" />
                      </td>
                      <td className="px-6 py-4">
                        <div className="h-4 w-32 rounded bg-slate-100" />
                      </td>
                      <td className="px-6 py-4">
                        <div className="ml-auto h-8 w-16 rounded bg-slate-100" />
                      </td>
                    </tr>
                  ))
                ) : currentItems.length > 0 ? (
                  currentItems.map((cliente, index) => {
                    // Las dos situaciones, decididas en un solo sitio:
                    // `lib/clientes/estado-de-envio.ts`. La tarjeta de móvil
                    // lee lo mismo.
                    const estadoDeEnvio = estadoDeEnvioDeCliente(cliente)
                    const isPending = estadoDeEnvio !== null
                    const diasMoraUI = getDiasMoraCliente(cliente)
                    const diasMoraConocidos = getDiasMoraOrNull(cliente)
                    // La banda, una vez por fila. El `null` es el que decide si se pinta
                    // «Calculando…» en vez de un «Al dia» inventado.
                    const nivelMoraUI = nivelMoraDe(cliente)
                    const estadoCuenta = getEstadoCuentaFiltro(cliente)
                    return (
                      <tr
                        key={cliente.id || `client-${index}`}
                        className={cn(
                          'transition-colors group cursor-pointer',
                          isPending
                            ? 'bg-amber-50/50 hover:bg-amber-100/50'
                            : 'hover:bg-slate-50/50',
                        )}
                        onClick={() => {
                          setSelectedClientId(cliente.id)
                          setIsDetailsModalOpen(true)
                        }}
                      >
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold shadow-sm ${
                                isPending
                                  ? 'bg-amber-100 text-amber-700'
                                  : /*
                                      Tenia tres ramas para cuatro valores:
                                      `LISTA_NEGRA` caia al gris del final, el
                                      mismo que «sin evaluar».
                                    */
                                    riesgoClienteBadgeClasses(
                                      cliente.nivelRiesgo,
                                    )
                              }`}
                            >
                              {isPending ? (
                                <Clock className="h-5 w-5" />
                              ) : (
                                <>
                                  {cliente.nombres?.charAt(0) || '?'}
                                  {cliente.apellidos?.charAt(0) || ''}
                                </>
                              )}
                            </div>
                            <div className="ml-4">
                              <div className="font-bold text-slate-900 flex items-center gap-2">
                                {cliente.nombres || cliente.apellidos
                                  ? `${cliente.nombres} ${cliente.apellidos}`
                                  : 'Cliente sin nombre'}
                                {estadoDeEnvio && (
                                  <Tooltip
                                    texto={
                                      explicacionDeEstadoDeEnvio(estadoDeEnvio) || ''
                                    }
                                  >
                                    <Insignia
                                      tono={
                                        estadoDeEnvio === 'SIN_ENVIAR' ? 'ambar' : 'azul'
                                      }
                                    >
                                      {etiquetaDeEstadoDeEnvio(estadoDeEnvio)}
                                    </Insignia>
                                  </Tooltip>
                                )}
                              </div>
                              <div className="text-xs text-slate-500 flex items-center mt-0.5 font-mono font-medium">
                                CC: {cliente.dni}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="px-6 py-4">
                          <div className="space-y-1">
                            {estadoCuenta === 'LISTA_NEGRA' ? (
                              <div
                                className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border ${getEstadoMoraColor('lista_negra')}`}
                              >
                                Lista Negra
                              </div>
                            ) : nivelMoraUI === null ? (
                              // Aún no se sabe la mora: estado neutro, no "Al día".
                              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border border-slate-200 text-slate-500 bg-slate-50">
                                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400" />
                                Calculando…
                              </div>
                            ) : (
                              <div
                                className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border ${getEstadoMoraColor(nivelMoraUI)}`}
                              >
                                {getEstadoMoraLabel(nivelMoraUI)}
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="px-6 py-4">
                          <div className="space-y-1">
                            {/*
                              Mientras no se sabe cuánto debe, NO se escribe "$ 0".
                              Un cero se lee como un dato: que ese cliente no debe nada.
                              Y aquí el cero no significaba eso, significaba "todavía no
                              ha llegado la cifra" —el mismo criterio que ya se aplicaba
                              dos columnas antes para no decir "Al día" sin saberlo—.
                            */}
                            {cliente.montoTotal == null ? (
                              <div className="h-5 w-24 animate-pulse rounded bg-slate-200/70" />
                            ) : (
                              <div className="text-sm font-bold text-slate-900">
                                {formatCurrency(cliente.montoTotal)}
                              </div>
                            )}
                            {(cliente.montoMora ?? 0) > 0 && (
                              <div className="text-xs text-rose-600 font-bold flex items-center">
                                Mora: {formatCurrency(cliente.montoMora ?? 0)}
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="px-6 py-4">
                          {cliente.ultimaVisita ? (
                            <div className="flex items-center gap-1.5 text-slate-500 text-xs font-bold">
                              <Calendar className="h-3 w-3" />
                              {cliente.ultimaVisita}
                            </div>
                          ) : (
                            <span className="text-xs font-medium text-slate-400">Sin visitas</span>
                          )}
                        </td>

                        <td className="px-6 py-4">
                          <div className="space-y-1">
                            <div className="flex items-center text-sm font-medium text-slate-600">
                              <Phone className="h-3 w-3 mr-2 text-slate-400" />
                              {cliente.telefono}
                            </div>
                            {cliente.correo && (
                              <div className="flex items-center text-xs font-medium text-slate-500 min-w-0">
                                <Mail className="h-3 w-3 mr-2 text-slate-400 shrink-0" />
                                <Tooltip texto={(cliente.correo || undefined) || ''}><span className="truncate">
                                  {cliente.correo}
                                </span></Tooltip>
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Tooltip texto="Ver expediente">
                              <button aria-label="Ver expediente"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setSelectedClientId(cliente.id)
                                  setIsDetailsModalOpen(true)
                                }}
                                className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                              >
                                <Eye className="h-5 w-5" />
                              </button>
                            </Tooltip>
                            {cobraEnOficina && (
                              <Tooltip texto="Registrar un pago recibido en la oficina">
<button
                                  type="button"
                                  aria-label="Registrar pago en oficina"
                                  onClick={(e) => { e.stopPropagation(); setClienteParaCobro(cliente) }}
                                  className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                >
                                  <Banknote className="h-5 w-5" />
                                </button>
                              </Tooltip>
                            )}
                            {puedeEditar && (
                              <Tooltip texto="Editar cliente">
                                <button aria-label="Editar cliente"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setClientToEdit(cliente)
                                    setIsEditModalOpen(true)
                                  }}
                                  className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-all"
                                >
                                  <Pencil className="h-5 w-5" />
                                </button>
                              </Tooltip>
                            )}
                            {puedeEliminar && (
                              <Tooltip texto="Archivar cliente">
                                <button aria-label="Archivar cliente"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleDeleteClick(cliente)
                                  }}
                                  className="shrink-0 p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </Tooltip>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="px-6 py-20 text-center text-slate-500">
                      No se encontraron resultados
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="p-4 border-t border-slate-100 bg-slate-50/30">
            <Paginador
              pagina={currentPage}
              totalPaginas={totalPages}
              onCambiar={cambiarDePagina}
              cargando={cargando}
              resumen={`Mostrando ${currentItems.length} de ${totalRegistros} resultados`}
              className="mt-0"
            />
          </div>
        </div>

        <div className="md:hidden space-y-4">
          {cargando &&
            Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="animate-pulse rounded-2xl border border-slate-100 bg-white p-4"
              >
                <div className="h-5 w-40 rounded bg-slate-100" />
                <div className="mt-3 h-4 w-28 rounded bg-slate-100" />
                <div className="mt-3 h-4 w-24 rounded bg-slate-100" />
              </div>
            ))}
          {!cargando &&
            currentItems.map((cliente, index) => {
              /*
               * Aquí estaba el fallo: esta tarjeta —la del teléfono, la que usa
               * el cobrador— imprimía «OFFLINE» tanto para el cliente que
               * todavía no salió del dispositivo como para el que ya está en el
               * servidor esperando aprobación. En una captura de `/clientes` en
               * móvil salían los 26 clientes de la base marcados «OFFLINE», y
               * ninguno se había creado sin señal.
               */
              const estadoDeEnvio = estadoDeEnvioDeCliente(cliente)
              const isPending = estadoDeEnvio !== null
              const diasMoraUI = Number(
                diasMoraByClientId[String(cliente?.id || '')] ?? cliente?.diasMora ?? 0,
              )
              const diasMoraConocidos = getDiasMoraOrNull(cliente)
              // La banda, una vez por fila. El `null` es el que decide si se pinta
              // «Calculando…» en vez de un «Al dia» inventado.
              const nivelMoraUI = nivelMoraDe(cliente)
              return (
                <div
                  key={cliente.id || `client-${index}`}
                  className={cn(
                    'border rounded-2xl p-4 transition-all',
                    isPending
                      ? 'bg-amber-50 border-amber-200 shadow-sm'
                      : 'bg-white border-slate-200',
                  )}
                  onClick={() => {
                    setSelectedClientId(cliente.id)
                    setIsDetailsModalOpen(true)
                  }}
                >
                  <div className="flex justify-between items-start mb-3">
                    <div className="flex gap-3">
                      <div
                        className={cn(
                          'w-10 h-10 rounded-lg flex items-center justify-center font-bold',
                          isPending ? 'bg-amber-100 text-amber-700' : 'bg-slate-100',
                        )}
                      >
                        {isPending ? (
                          <Clock className="h-5 w-5" />
                        ) : (
                          cliente.nombres?.charAt(0) || '?'
                        )}
                      </div>
                      <div>
                        <div className="font-bold text-slate-900 flex items-center gap-2">
                          {cliente.nombres} {cliente.apellidos}
                          {/*
                            * Dos tonos distintos a propósito: «sin enviar» es
                            * algo que hay que resolver —ámbar— y «pendiente»
                            * solo informa de que falta una aprobación —azul—.
                            * Antes los dos eran el mismo rectángulo ámbar de
                            * ocho píxeles.
                            */}
                          {estadoDeEnvio && (
                            <Insignia
                              tono={estadoDeEnvio === 'SIN_ENVIAR' ? 'ambar' : 'azul'}
                            >
                              {etiquetaDeEstadoDeEnvio(estadoDeEnvio)}
                            </Insignia>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 font-mono">CC: {cliente.dni}</div>
                      </div>
                    </div>
                    <div
                      className={cn(
                        'px-2 py-1 rounded-lg text-[10px] font-bold inline-flex items-center gap-1',
                        isPending
                          ? 'bg-amber-200/50 text-amber-700'
                          : nivelMoraUI === null
                            ? 'bg-slate-50 text-slate-500'
                            : getEstadoMoraColor(nivelMoraUI),
                      )}
                    >
                      {isPending ? (
                        'PENDIENTE'
                      ) : nivelMoraUI === null ? (
                        // Aún no se conoce la mora: neutro, no "Al día".
                        <>
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-400" />
                          Calculando…
                        </>
                      ) : (
                        getEstadoMoraLabel(nivelMoraUI)
                      )}
                    </div>
                  </div>
                  <div className="flex justify-between items-center pt-3 border-t border-slate-100">
                    {/* Mismo criterio que la vista de tabla: mientras no se sabe cuánto
                        debe, NO se escribe "$ 0". El arreglo se habia aplicado solo a la
                        tabla, y esta es la vista de tarjetas: la que ve el cobrador en el
                        movil, que es justo donde mas se consulta. */}
                    {cliente.montoTotal == null ? (
                      <div className="h-5 w-24 animate-pulse rounded bg-slate-200/70" />
                    ) : (
                      <div className="text-sm font-bold text-slate-900">
                        {formatCurrency(cliente.montoTotal)}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Ver detalle"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedClientId(cliente.id)
                          setIsDetailsModalOpen(true)
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 transition-colors min-h-[44px]"
                      >
                        <Eye className="h-4 w-4" />
                        Ver detalle
                      </button>
                      <MenuAcciones
                        etiqueta={`Acciones del cliente ${cliente.nombres || ''} ${cliente.apellidos || ''}`}
                        acciones={[
                          ...(cobraEnOficina
                            ? [{
                                etiqueta: 'Registrar pago en oficina',
                                icono: <Banknote className="h-4 w-4" />,
                                onClick: () => setClienteParaCobro(cliente),
                              }]
                            : []),
                          ...(puedeEditar
                            ? [{
                                etiqueta: 'Editar cliente',
                                icono: <Pencil className="h-4 w-4" />,
                                onClick: () => {
                                  setClientToEdit(cliente)
                                  setIsEditModalOpen(true)
                                },
                              }]
                            : []),
                          ...(puedeEliminar
                            ? [{
                                etiqueta: 'Archivar cliente',
                                icono: <Trash2 className="h-4 w-4" />,
                                peligrosa: true,
                                onClick: () => handleDeleteClick(cliente),
                              }]
                            : []),
                        ]}
                      />
                    </div>
                  </div>
                </div>
              )
            })}
          {!cargando && currentItems.length === 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-sm font-medium text-slate-500">
              No se encontraron resultados
            </div>
          )}
          {!cargando && (
            <div className="rounded-2xl border border-slate-200 bg-white px-4 pb-4">
              <Paginador
                pagina={currentPage}
                totalPaginas={totalPages}
                onCambiar={cambiarDePagina}
                cargando={cargando}
                resumen={`Mostrando ${currentItems.length} de ${totalRegistros} resultados`}
                className="mt-4"
              />
            </div>
          )}
        </div>
      </div>

      <Modal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        title="Confirmar Archivado"
        footer={
          <div className="flex gap-3">
            <button
              onClick={() => setIsDeleteModalOpen(false)}
              disabled={isDeleting}
              className="px-5 py-2.5 text-sm font-bold text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-all duration-200"
            >
              Cancelar
            </button>
            <button
              onClick={confirmDelete}
              disabled={isDeleting}
              className="px-6 py-2.5 text-sm font-bold text-white bg-critica hover:bg-critica-fuerte active:bg-critica-fuerte rounded-xl transition-all duration-200 shadow-lg shadow-critica disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {isDeleting ? 'Archivando...' : 'Sí, archivar'}
            </button>
          </div>
        }
      >
        <p className="text-sm text-slate-600 font-medium">
          ¿Estás seguro que deseas archivar al cliente{' '}
          <span className="font-bold text-slate-900">
            {clientToDelete?.nombres} {clientToDelete?.apellidos}
          </span>
          ? Sus créditos también se archivarán. Podrás restaurarlos desde la
          sección de Archivados.
        </p>
      </Modal>

      {isCreateModalOpen && (
        <NuevoClienteModal
          onClose={() => setIsCreateModalOpen(false)}
          onClienteCreado={(nuevo: Cliente) => {
            setClientes((prev) =>
              [nuevo as ClienteAdmin, ...prev].slice(0, CLIENTES_POR_PAGINA),
            )
            setIsCreateModalOpen(false)
            // Un cliente nuevo queda arriba (orden por creación): volver a la
            // página 1 evita dejarlo fuera de la página que se está mirando.
            const f = { ...filtrosVigentes.current, pagina: 1 }
            filtrosVigentes.current = f
            setCurrentPage(1)
            void refetch(filtrosDeRefClientes(f))
            // El aviso lo da NuevoClienteModal, que es quien sabe si fue una
            // creacion o una edicion y si salio en linea o quedo en la cola. Aqui
            // habia un segundo aviso ('Cliente registrado exitosamente') que se
            // apilaba encima del suyo y ademas lo contradecia: el cliente nuevo
            // queda PENDIENTE de aprobacion, no registrado.
          }}
        />
      )}

      {isEditModalOpen && clientToEdit && (
        <NuevoClienteModal
          cliente={clientToEdit}
          esEdicion={true}
          onClose={() => {
            setIsEditModalOpen(false)
            setClientToEdit(null)
          }}
          onClienteCreado={(editado: Cliente) => {
            setClientes((prev) =>
              prev.map((c) => {
                if (c.id !== editado.id) return c
                const patch = editado
                return {
                  ...c,
                  ...patch,
                  tendencia: patch.tendencia ?? c.tendencia,
                  montoTotal: patch.montoTotal ?? c.montoTotal,
                  montoMora: patch.montoMora ?? c.montoMora,
                  ultimaVisita: patch.ultimaVisita ?? c.ultimaVisita,
                  prestamosActivos: patch.prestamosActivos ?? c.prestamosActivos,
                } as ClienteAdmin
              }),
            )
            setIsEditModalOpen(false)
            setClientToEdit(null)
            refrescarEnSegundoPlano()
            // Mismo caso que en la creacion: el modal ya avisa 'Cliente
            // Actualizado'. Este repetia el mismo titulo con otro texto.
          }}
        />
      )}

      {cobraEnOficina && clienteParaCobro && (
        <PagoOficinaModal
          key={clienteParaCobro.id}
          cliente={clienteParaCobro}
          onClose={() => setClienteParaCobro(null)}
          onRegistrado={() => { refrescarEnSegundoPlano() }}
        />
      )}

      {isDetailsModalOpen && selectedClientId && (
        <ClientePortalModal
          clientId={String(selectedClientId)}
          onClose={() => {
            setIsDetailsModalOpen(false)
            setSelectedClientId(null)
          }}
        />
      )}
    </div>
  )
}
