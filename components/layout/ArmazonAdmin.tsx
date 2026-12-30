'use client'
import { logger } from '@/lib/logger'

/**
 * ============================================================================
 * LAYOUT PRINCIPAL DE ADMINISTRACIÓN (SHELL)
 * ============================================================================
 *
 * @description
 * Estructura base para todas las páginas autenticadas (/admin/*, /coordinador/*, etc).
 * Proporciona elementos comunes como:
 * - Sidebar de navegación dinámico basado en Roles (Permissions-driven).
 * - Header con perfil de usuario y notificaciones.
 * - Validación de sesión (Simple Route Guard).
 *
 * @security
 * Implementa protección de rutas client-side verificando la existencia del usuario
 * en localStorage. Si no existe, redirige al Login.
 */

import React, { useState, useEffect, useRef, useMemo } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import Image from 'next/image'
import { createPortal } from 'react-dom'
import {
  Shield,
  Bell,
  Banknote,
  Users,
  AlertCircle,
  Menu,
  X,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import { Rol, obtenerModulos, getIconComponent } from '@/lib/permissions'
import UserDropdownMenu, {
  formatRoleName,
  getRoleColor,
  getRoleIcon,
} from '@/components/ui/UserDropdownMenu'
import { useNotificaciones } from '@/components/providers/NotificacionesProvider'
import { aprobacionesService } from '@/services/aprobaciones-service'
import { isTokenExpired } from '@/lib/auth/offlineAuth'
import { formatRoleLabel } from '@/lib/display-labels'
import SupervisorFloatingActionsGate from '@/components/dashboards/SupervisorFloatingActionsGate'
import RegionesDesplazables from '@/components/a11y/RegionesDesplazables'
import AlertaClienteGlobal from '@/components/alertas/AlertaClienteGlobal'
import { cerrarSesion } from '@/services/autenticacion-service'
import BotonAccion from '@/components/ui/BotonAccion'
import type { SidebarModulo } from '@/lib/types/autenticacion-type'
import Tooltip from '@/components/ui/Tooltip'

interface NavigationItem {
  name: string
  href: string
  icon: React.ReactNode
  id?: string
  isNew?: boolean
  submodulos?: NavigationItem[]
}

/**
 * El usuario que se guarda en localStorage al entrar.
 *
 * Es un tipo local de esta pantalla, y le faltaban dos campos que el login SI manda
 * (`auth.service.ts:158-170`), por eso se leian con `as any`:
 *
 *  - `permisos`: las acciones del usuario, ya deduplicadas (`uniquePermisos`).
 *  - `sidebar`: el menu agrupado por modulo, que es justo lo que `obtenerModulos`
 *    recibe como segundo argumento.
 *
 * `fecha_creacion`, `direccion` y `ciudad` se quedan porque son de esta pantalla; el
 * login no los manda.
 */
interface Usuario {
  id?: string
  nombres: string
  apellidos: string
  correo: string
  telefono?: string
  rol: Rol
  permisos?: string[]
  sidebar?: SidebarModulo[]
  fecha_creacion?: string
  direccion?: string
  ciudad?: string
}

/**
 * Raices de cada rol: son el escritorio, y de ellas cuelga TODO lo demas.
 *
 * Por eso solo pueden coincidir de forma exacta. Comparandolas por prefijo,
 * entrar en /admin/revisiones dejaba tambien marcado el Dashboard, porque
 * /admin/revisiones empieza por /admin.
 */
const RAICES_DE_ROL = new Set([
  '/admin',
  '/coordinador',
  '/supervisor',
  '/contador',
  '/cobranzas',
  '/punto-de-venta',
])

/**
 * Roles "de campo": su escritorio ocupa la pantalla completa y no necesitan
 * menú lateral para trabajar, porque crean desde un botón flotante. Aquí se
 * lista, por rol, el conjunto de módulos que tienen SIEMPRE.
 *
 * Mientras el rol solo tenga módulos de este conjunto, el menú queda oculto. Si
 * desde la matriz de permisos se le activa algo más (clientes, rutas,
 * contable...), aparece fuera del conjunto y entonces sí se muestra el menú
 * —y su botón hamburguesa— para poder navegar hasta ello. Los roles de oficina
 * no están aquí: siempre tienen menú.
 */
const MODULOS_BASE_POR_ROL: Partial<Record<string, Set<string>>> = {
  COBRADOR: new Set(['dashboard', 'notificaciones', 'solicitudes']),
  PUNTO_DE_VENTA: new Set(['dashboard', 'notificaciones', 'creditos-articulos', 'articulos']),
}

/** Un enlace esta activo si la ruta actual es la suya o cuelga de ella. */
function esRutaActiva(href: string | undefined, actual: string | null | undefined): boolean {
  if (!href || !actual || href === '#') return false
  if (RAICES_DE_ROL.has(href)) return actual === href
  return actual === href || actual.startsWith(`${href}/`)
}

/** Marca de que el telón de entrada ya se mostró en esta sesión. */
const TELON_YA_VISTO = 'credisur:telon-de-entrada-visto'

export default function ArmazonAdmin({ children }: { children: React.ReactNode }) {
  const hideSidebar = false
  // Manejo de estado visual (menú lateral, notificaciones, confirmaciones)
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [asideDesktopVisible, setAsideDesktopVisible] = useState(true)
  /**
   * El telón blanco de entrada, y por qué arranca ya levantado a veces.
   *
   * ── Lo que pasaba ─────────────────────────────────────────────────────────
   *
   * «Algunas veces al pasar o seleccionar otro módulo en el aside la pantalla
   * entera se recarga». No se recarga: se desmonta y se vuelve a montar.
   *
   * Los SIETE layouts del proyecto —`(auth)`, `admin`, `cobranzas`,
   * `contador`, `coordinador`, `punto-de-venta`, `supervisor`— devuelven este
   * mismo componente, pero son siete ARCHIVOS, y Next.js guarda el estado de
   * un layout por archivo, no por el componente que devuelve. Cruzar de uno a
   * otro tira el árbol entero y monta otro `AdminLayout` desde cero:
   * `isPageLoaded` vuelve a `false`, este telón blanco en `z-9999` tapa la
   * pantalla, espera 300 ms y se desvanece en 1 s, y por el camino se vuelven
   * a pedir las aprobaciones pendientes. Eso es lo que se ve como una recarga.
   *
   * Medido, de los menús laterales de los siete roles:
   *
   *   ADMIN                3 de 16 entradas cruzan de layout
   *                        (/contable, /contable/cierre-caja, /pagos/historial)
   *   SUPER_ADMINISTRADOR  3 de 20  (las mismas tres)
   *   COBRADOR             1 de 3   (/notificaciones)
   *   los otros cuatro     ninguna
   *
   * ── Lo que se hace ────────────────────────────────────────────────────────
   *
   * El telón existe para tapar el primer pintado al llegar del login, y para
   * eso sigue. Lo que no tiene sentido es que se repita dentro de la misma
   * sesión: ahí no hay nada que tapar, el usuario ya está dentro. Se marca en
   * `sessionStorage` la primera vez y a partir de entonces arranca levantado.
   *
   * Se lee en el inicializador de `useState`, no en un efecto, para que el
   * primer fotograma ya salga sin telón: en un efecto habría un parpadeo
   * blanco de un fotograma, que es justo lo que se viene a quitar.
   *
   * `sessionStorage` y no `localStorage` a propósito: un F5 de verdad SÍ debe
   * volver a verlo, que es para lo que está. Y si el navegador lo tiene
   * bloqueado, el `catch` deja el comportamiento de antes, que no es peor.
   */
  const [isPageLoaded, setIsPageLoaded] = useState(() => {
    if (typeof window === 'undefined') return false
    try {
      return sessionStorage.getItem(TELON_YA_VISTO) === '1'
    } catch {
      return false
    }
  })

  // Datos y estado de autenticación
  const [user, setUser] = useState<Usuario | null>(null)
  const [authChecked, setAuthChecked] = useState(false)

  // Proveedor global WebSocket
  const {
    socket,
    notificaciones,
    unreadCount,
    showDropdown: showNotifications,
    setShowDropdown: setShowNotifications,
    isBellRinging,
    marcarTodasComoLeidas,
    marcarComoLeida,
  } = useNotificaciones()

  const [isLoadingNotificaciones, setIsLoadingNotificaciones] = useState(false)

  // Paginación de notificaciones en el dropdown
  const [notifPage, setNotifPage] = useState(1)
  const notifPerPage = 5
  const totalNotifPages = Math.ceil(notificaciones.length / notifPerPage)
  const currentNotificaciones = notificaciones.slice(
    (notifPage - 1) * notifPerPage,
    notifPage * notifPerPage,
  )

  // Estado para modal de confirmación de "Marcar todas como leídas"
  const [showMarkAllConfirm, setShowMarkAllConfirm] = useState(false)

  // Construcción dinámica del menú lateral
  const [navigation, setNavigation] = useState<NavigationItem[]>([])

  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({}) // Controla qué submenús están expandidos
  const [seenModules, setSeenModules] = useState<string[]>([]) // Rastrea qué módulos "Nuevos" ya vio el usuario

  // Estado para badge de revisiones pendientes
  const [pendingRevisiones, setPendingRevisiones] = useState<number>(0)

  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    try {
      setAsideDesktopVisible(localStorage.getItem('credisur_aside_desktop_visible') !== 'false')
    } catch {
      setAsideDesktopVisible(true)
    }
  }, [])

  const toggleAsideDesktop = () => {
    setAsideDesktopVisible((visible) => {
      const next = !visible
      try {
        localStorage.setItem('credisur_aside_desktop_visible', String(next))
      } catch {
        // La preferencia sigue funcionando durante la sesión.
      }
      return next
    })
  }

  const notificationRef = useRef<HTMLDivElement>(null)
  const seenModulesStorageKey = useMemo(() => {
    const userKey = user?.id || user?.correo || user?.rol
    return userKey ? 'credisur:seen-new-modules:' + userKey : ''
  }, [user?.id, user?.correo, user?.rol])

  // Abre o cierra los submenús del sidebar
  const toggleMenu = (id: string) => {
    setOpenMenus((prev) => ({
      ...prev,
      [id]: !prev[id],
    }))
  }

  // Marca un módulo nuevo como "visto" para que deje de brillar
  const handleModuleClick = (moduleId?: string, isNew?: boolean) => {
    if (moduleId && isNew && !seenModules.includes(moduleId)) {
      const newSeen = [...seenModules, moduleId]
      setSeenModules(newSeen)
      localStorage.setItem(seenModulesStorageKey || 'seenModules', JSON.stringify(newSeen))
    }
    // En móvil cerramos el menú al navegar
    setIsMenuOpen(false)
  }

  // Al abrir la app: si hubo un logout hace mas de 8 h y no se volvio a
  // entrar, se purga la cache offline de datos sensibles (periodo de gracia).
  useEffect(() => {
    import('@/lib/auth/offlineAuth').then((m) => m.purgarDatosOfflineSiVencio()).catch(() => {})
  }, [])

  useEffect(() => {
    if (!seenModulesStorageKey) return
    try {
      const stored =
        localStorage.getItem(seenModulesStorageKey) || localStorage.getItem('seenModules')
      setSeenModules(stored ? JSON.parse(stored) : [])
    } catch {
      setSeenModules([])
    }
  }, [seenModulesStorageKey])
  // NOTA: aquí había un efecto que marcaba TODOS los módulos nuevos como "ya
  // vistos" apenas cargaba el menú, sin que el usuario entrara en ellos. Eso
  // mataba el indicador: al recargar, ningún módulo volvía a resaltarse nunca.
  // Un módulo nuevo debe resaltarse HASTA que el usuario entre en él, y eso ya
  // lo hace `handleModuleClick`. Por eso el auto-marcado se eliminó.
  // Cierra los menús flotantes si haces clic fuera de ellos
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) {
        setShowNotifications(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [])

  // Polling de revisiones pendientes cada 30 segundos (solo roles con acceso)
  useEffect(() => {
    const ROLES_CON_REVISIONES = ['SUPER_ADMINISTRADOR', 'ADMIN', 'COORDINADOR', 'SUPERVISOR']
    if (!user?.rol || !ROLES_CON_REVISIONES.includes(user.rol)) return

    const fetchPending = async () => {
      try {
        const res = await aprobacionesService.obtenerPendientes()
        setPendingRevisiones(res?.total ?? 0)
      } catch (err) {
        logger.warn('[Revisiones] No se pudo actualizar el badge de revisiones pendientes:', err)
      }
    }

    fetchPending()
    const interval = setInterval(fetchPending, 30_000)
    return () => clearInterval(interval)
  }, [user?.rol])

  // Tiempo real: cuando el backend emite eventos de aprobaciones/clientes/préstamos, refrescamos el badge al instante
  useEffect(() => {
    const ROLES_CON_REVISIONES = ['SUPER_ADMINISTRADOR', 'ADMIN', 'COORDINADOR', 'SUPERVISOR']
    if (!user?.rol || !ROLES_CON_REVISIONES.includes(user.rol)) return
    if (!socket) return

    const fetchPending = async () => {
      try {
        const res = await aprobacionesService.obtenerPendientes()
        setPendingRevisiones(res?.total ?? 0)
      } catch (err) {
        logger.warn('[Revisiones/WS] Error al actualizar badge desde WebSocket:', err)
      }
    }

    const handler = () => {
      fetchPending()
    }

    socket.on('aprobaciones_actualizadas', handler)
    socket.on('clientes_actualizados', handler)
    socket.on('prestamos_actualizados', handler)
    socket.on('dashboards_actualizados', handler)

    // La carga inicial ya pertenece al efecto de polling de arriba. Repetirla al
    // conectar el socket hacia dos GET /approvals/pending por cada montaje del shell.

    return () => {
      socket.off('aprobaciones_actualizadas', handler)
      socket.off('clientes_actualizados', handler)
      socket.off('prestamos_actualizados', handler)
      socket.off('dashboards_actualizados', handler)
    }
  }, [socket, user?.rol])

  // Carga inicial de datos del usuario y configuración del menú
  useEffect(() => {
    const loadUserData = () => {
      try {
        const token = localStorage.getItem('token')
        const userData = localStorage.getItem('user')
        // Validación de sesión: verificar si hay usuario Y si el token no expiró
        if (!userData) {
          setUser(null)
          setNavigation([])
          setAuthChecked(true)
          router.replace('/login')
          return
        }

        // Si el token expiró, limpiar sesión y redirigir con aviso
        if (token && isTokenExpired(token)) {
          localStorage.removeItem('token')
          localStorage.removeItem('user')
          setUser(null)
          setNavigation([])
          setAuthChecked(true)
          router.replace('/login?expired=1')
          return
        }

        if (userData) {
          const parsedUser = JSON.parse(userData) as Usuario
          setUser(parsedUser)

          // Generamos el menú lateral: primero intenta sidebar dinámico del backend, luego fallback estático
          if (parsedUser.rol) {
            const modulos = obtenerModulos(parsedUser.rol, parsedUser.sidebar)

            // Transformamos los módulos de permisos a items de navegación visual
            let navItems = modulos.map((modulo) => ({
              name: modulo.nombre,
              href: modulo.path,
              icon: getIconComponent(modulo.icono),
              id: modulo.id,
              isNew: modulo.isNew,
              submodulos: modulo.submodulos?.map((sub) => ({
                id: sub.id,
                name: sub.nombre,
                href: sub.path,
                isNew: sub.isNew,
                icon: getIconComponent(sub.icono),
              })),
            }))

            // Fix: si el usuario tiene permiso de contable pero el menú no lo trae (sidebar dinámico ausente), agregar Movimientos.
            const permisosUser = Array.isArray(parsedUser.permisos) ? parsedUser.permisos : []
            const hasContablePerm =
              permisosUser.includes('contable') || permisosUser.includes('CONTABLE_VIEW')
            const hasMovimientos = navItems.some(
              (n) => n?.href === '/contable' || n?.submodulos?.some((s) => s?.href === '/contable'),
            )
            if (hasContablePerm && !hasMovimientos) {
              navItems = [
                ...navItems,
                {
                  name: 'Movimientos',
                  href: '/contable',
                  icon: getIconComponent('Calculator'),
                  id: 'contable',
                  isNew: true,
                  submodulos: undefined,
                },
              ]
            }

            // Filtro de seguridad para PUNTO_DE_VENTA (ocultar por defecto)
            if (parsedUser.rol === 'PUNTO_DE_VENTA') {
              navItems = navItems.filter(
                (item) => item.id !== 'dashboard' && item.id !== 'gestion-clientes',
              )
            }

            setNavigation(navItems)
          }
        }
      } catch (error) {
        console.error('No pudimos cargar tu perfil:', error)
      } finally {
        setAuthChecked(true)
        // Pequeño retardo para que la transición de entrada sea suave y se sienta premium
        setTimeout(() => {
          setIsPageLoaded(true)
          // Y que no se repita al cruzar de layout dentro de la misma sesión.
          try {
            sessionStorage.setItem(TELON_YA_VISTO, '1')
          } catch {
            // Sin sessionStorage el telón vuelve a salir; no es peor que antes.
          }
        }, 300)
      }
    }

    loadUserData()

    // Escuchar actualizaciones de perfil en tiempo real (mismo tab)
    const handleUserUpdate = () => {
      loadUserData()
    }

    window.addEventListener('userUpdated', handleUserUpdate)
    return () => window.removeEventListener('userUpdated', handleUserUpdate)
  }, [router])

  // Seguridad Proactiva: Redirección automática si estás en el lugar equivocado
  useEffect(() => {
    if (!authChecked || !user?.rol) return

    // Si un usuario con rol específico intenta entrar al admin general, lo movemos a su dashboard
    const roleRedirects: Record<string, string> = {
      COBRADOR: '/cobranzas',
      COORDINADOR: '/coordinador',
      SUPERVISOR: '/supervisor',
      CONTADOR: '/contador/contable',
      PUNTO_DE_VENTA: '/punto-de-venta',
    }

    /**
     * La raiz de cada rol. Entrar en la de OTRO es lo que se corta.
     *
     * Antes esta comprobacion solo miraba `/admin`, asi que un cobrador que
     * escribia a mano `/coordinador/reportes` entraba. No veia datos —el
     * backend devuelve 403, que es lo correcto— pero se quedaba en una pantalla
     * que no es suya, con un aviso de permisos y un boton de «Reintentar» que
     * no le iba a servir nunca.
     *
     * Las rutas limpias compartidas (`/clientes`, `/creditos`…) no empiezan por
     * ninguna de estas raices, asi que no las toca: siguen dependiendo del menu
     * como hasta ahora.
     */
    const RAICES_DE_ROL = [
      '/admin',
      '/coordinador',
      '/supervisor',
      '/cobranzas',
      '/contador',
      '/punto-de-venta',
    ]

    const bajo = (ruta: string, raiz: string) =>
      ruta === raiz || ruta.startsWith(`${raiz}/`)

    // La raiz propia sale del destino de su rol: CONTADOR va a
    // `/contador/contable`, y su raiz es `/contador`.
    const destino = roleRedirects[user.rol]
    const raizPropia = destino
      ? RAICES_DE_ROL.find((r) => bajo(destino, r))
      : undefined

    const enRaizAjena =
      !!pathname &&
      RAICES_DE_ROL.some((r) => r !== raizPropia && bajo(pathname, r))

    /**
     * Si la ruta actual esta en el menu del usuario, se respeta aunque caiga
     * bajo la raiz de otro rol: el menu se arma con sus permisos, y es la misma
     * comprobacion que ya se hacia para `/admin`.
     */
    const rutaEnSuMenu = (() => {
      if (!pathname) return false

      const allHrefs = navigation
        .flatMap((n) => [n.href, ...(n.submodulos?.map((s) => s.href) ?? [])])
        .filter((h): h is string => typeof h === 'string' && h !== '#' && h !== '/')

      // La misma pantalla se sirve con prefijo y sin el (`/admin/creditos` y
      // `/creditos`), asi que se compara de las dos formas.
      const raizActual = RAICES_DE_ROL.find((r) => bajo(pathname, r))
      const cleanPath = raizActual ? pathname.slice(raizActual.length) || '/' : pathname

      return allHrefs.some(
        (base) => bajo(pathname, base) || bajo(cleanPath, base),
      )
    })()

    if (destino && enRaizAjena && !rutaEnSuMenu) {
      /*
       * Se le dice por qué se movió.
       *
       * Antes el traslado era mudo: quien escribía a mano la dirección de otro
       * módulo —o seguía un enlace viejo— aparecía de golpe en su propia
       * pantalla sin saber si se había equivocado, si le habían quitado un
       * permiso o si el sistema había fallado. Un traslado sin explicación es
       * la versión silenciosa del «Acceso restringido».
       *
       * El aviso lleva `id` fijo: con dos redirecciones seguidas —pasa al
       * cargar y al resolver el menú— saldría dos veces el mismo texto.
       */
      toast.info('Esa pantalla es de otro módulo', {
        id: 'traslado-por-rol',
        description:
          'Te llevamos a la tuya. Si necesitas entrar ahí, pídele el permiso a tu administrador.',
      })
      router.replace(destino)
    }
  }, [authChecked, navigation, pathname, router, user?.rol])
  // El menú se cierra al navegar SOLO en móvil.
  //
  // En móvil el aside tapa la pantalla, así que dejarlo abierto encima de la
  // vista nueva no sirve de nada. En escritorio es una columna fija que
  // convive con el contenido: cerrarla al cambiar de módulo la hacía
  // desaparecer sola, que no es lo que nadie pidió.
  //
  // El corte es el mismo `lg` con el que el aside pasa de cajón a columna.
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.matchMedia('(min-width: 1024px)').matches) return
    setIsMenuOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!isMenuOpen) return
    const alPresionar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMenuOpen(false)
    }
    window.addEventListener('keydown', alPresionar)
    return () => window.removeEventListener('keydown', alPresionar)
  }, [isMenuOpen])

  // Con el cajón abierto en móvil, el fondo no debe desplazarse: si la página
  // de atrás se mueve, el menú "flota" sobre contenido que cambia debajo y la
  // interacción se siente trabada. Solo <lg: en escritorio el aside es una
  // columna fija que convive con el contenido y no bloquea nada.
  //
  // Si la ventana crece a escritorio con el menú abierto, se cierra el cajón:
  // si no, el scroll quedaría bloqueado sin menú que lo justifique.
  useEffect(() => {
    if (!isMenuOpen || typeof window === 'undefined') return
    const mq = window.matchMedia('(min-width: 1024px)')
    if (mq.matches) return
    const overflowAnterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const alCambiar = () => {
      if (mq.matches) setIsMenuOpen(false)
    }
    mq.addEventListener('change', alCambiar)
    return () => {
      mq.removeEventListener('change', alCambiar)
      document.body.style.overflow = overflowAnterior
    }
  }, [isMenuOpen])

  // El aside recuerda lo que estaba desplegado al cambiar de módulo.
  //
  // Un submenú se mostraba abierto solo mientras la ruta actual estuviera
  // dentro de él. Al pasar de Importaciones a Inventario, "Sistema" se cerraba
  // solo y "Administración" se abría: el menú entero se reorganizaba debajo
  // del cursor y parecía que se hubiera cambiado de aplicación, no de página.
  //
  // Ahora la sección que contiene la ruta actual se marca como abierta y ahí
  // se queda. Las demás conservan lo que el usuario haya decidido: lo que él
  // abrió sigue abierto, y lo que cerró sigue cerrado.
  useEffect(() => {
    if (!pathname || navigation.length === 0) return

    const seccionActiva = navigation.find((item) =>
      item.submodulos?.some((sub) => sub.href && esRutaActiva(sub.href, pathname)),
    )

    const id = seccionActiva?.id
    if (!id) return

    setOpenMenus((prev) => (prev[id] ? prev : { ...prev, [id]: true }))
  }, [pathname, navigation])

  // ── Accesos rápidos de móvil ──────────────────────────────────────────────
  //
  // Antes salían de una lista fija de cuatro ids. Un usuario al que se le daba
  // acceso a un módulo por permisos no lo veía nunca aquí abajo, y un rol cuyos
  // módulos no estuvieran en esa lista se quedaba con la barra vacía: tenía que
  // abrir el aside para todo.
  //
  // Ahora salen de la misma navegación que arma el aside, que ya viene filtrada
  // por rol y por los permisos concedidos, así que un módulo que se le conceda
  // a un usuario entra aquí solo.
  const accesosRapidos = useMemo(() => {
    // Un módulo con submódulos no tiene destino propio (su `href` es '#'), así
    // que se baja al primero de sus hijos, que sí lleva a alguna parte.
    const destinos: Array<{
      id: string
      name: string
      href: string
      icon: React.ReactNode
    }> = []

    // `id` es opcional en `NavigationItem`, asi que se cae al href: es el identificador
    // que le queda, y la lista de preferencia de abajo compara por id. Con `item: any`
    // esto pasaba como `string` y un modulo sin id dejaba un `undefined` de clave.
    navigation.forEach((item) => {
      if (item.href && item.href !== '#') {
        destinos.push({
          id: item.id || item.href,
          name: item.name,
          href: item.href,
          icon: item.icon,
        })
        return
      }
      const primero = item.submodulos?.[0]
      if (primero?.href) {
        destinos.push({
          id: primero.id || primero.href,
          name: primero.name,
          href: primero.href,
          icon: primero.icon ?? item.icon,
        })
      }
    })

    // Lo que se abre todo el día va primero. Lo que no esté en esta lista
    // conserva el orden del aside.
    const preferencia = [
      'dashboard',
      'cobranza',
      'ruta',
      'rutas',
      'prestamos-dinero',
      'gestion-creditos',
      'creditos',
      'clientes',
      'gestion-clientes',
      'pagos',
      'revisiones',
      'aprobaciones',
      'contable',
      'articulos',
    ]
    const peso = (id: string) => {
      const i = preferencia.indexOf(id)
      return i === -1 ? preferencia.length : i
    }

    const vistos = new Set<string>()
    const tres = destinos
      .filter((d) => (vistos.has(d.href) ? false : Boolean(vistos.add(d.href))))
      .sort((a, b) => peso(a.id) - peso(b.id))
      .slice(0, 3)

    // El dashboard va al centro. Es el botón al que más se vuelve, y en el
    // medio queda bajo el pulgar sin estirar la mano hacia ninguna esquina.
    const iDashboard = tres.findIndex((d) => d.id === 'dashboard')
    if (iDashboard > -1 && tres.length === 3 && iDashboard !== 1) {
      const [dashboard] = tres.splice(iDashboard, 1)
      tres.splice(1, 0, dashboard)
    }

    return tres
  }, [navigation])

  // TODO NUEVO HOOK VA ARRIBA DE ESTA LÍNEA.
  //
  // De aquí para abajo hay returns tempranos, así que un hook puesto después
  // se ejecuta unas veces y otras no. React lleva la cuenta por orden, y en
  // cuanto el número cambia entre dos renders la pantalla se cae entera con el
  // error 310. Pasó: los efectos del menú móvil quedaron debajo y tumbaron
  // producción.

  // Mientras verificamos la sesión, no mostramos nada para evitar parpadeos
  if (!authChecked) return null

  // Última línea de defensa: Validación básica de rol.
  // NOTA: Hemos relajado esta validación para permitir que el sistema de permisos granular (Feature-first)
  // decida si el usuario puede o no ver el contenido específico.
  // El componente de la página (ej: ClientesFeature) es responsable de mostrar "Acceso Denegado" si falta el permiso.
  /* 
  if (pathname && user?.rol && !tieneAcceso(user.rol, pathname)) {
    return <NotFoundPage />
  } 
  */

  const handleLogout = async () => {
    // cerrarSesion programa la purga diferida (8 h) de la cache offline.
    await cerrarSesion()
    router.replace('/login')
  }

  const userRoleColor = user ? getRoleColor(user.rol) : '#2563eb'
  const userRoleIcon = user ? getRoleIcon(user.rol) : <Shield className="h-4 w-4" />
  const userRoleName = user ? formatRoleName(user.rol) : 'Administrador'

  function getUserInitials() {
    if (!user) return 'U'
    const firstInitial = user.nombres?.charAt(0) || ''
    const lastInitial = user.apellidos?.charAt(0) || ''
    return (firstInitial + lastInitial).toUpperCase()
  }

  function getUserFullName() {
    if (!user) return 'Usuario'
    return `${user.nombres} ${user.apellidos}`
  }

  // Los roles de campo solo ven el menú lateral (y su hamburguesa) si les
  // activaron módulos fuera de su conjunto base; si no, su escritorio ocupa
  // todo. Los roles de oficina no están en el mapa: siempre tienen menú.
  const baseDelRol = MODULOS_BASE_POR_ROL[user?.rol ?? '']
  const esRolDeCampo = !!baseDelRol
  const rolDeCampoConModulosExtra =
    esRolDeCampo && navigation.some((m) => !baseDelRol!.has(m.id ?? ''))

  const showSidebar = !hideSidebar && (!esRolDeCampo || rolDeCampoConModulosExtra)

  // La barra existe para ahorrarse abrir el aside, así que solo aparece donde
  // hay aside que ahorrarse. Con menos de tres destinos el aside ya es corto y
  // la barra solo quitaría pantalla.
  const mostrarAccesosRapidos = showSidebar && accesosRapidos.length === 3

  return (
    <div className="min-h-screen bg-linear-to-br from-gray-50 to-white relative">
      {/* Header ultra minimalista */}
      <header
        className={`fixed top-0 left-0 right-0 z-40 bg-white border-b border-gray-100 shadow-sm transition-opacity duration-300 ${isPageLoaded ? 'opacity-100' : 'opacity-0'}`}
        style={{ opacity: isPageLoaded ? 1 : 0 }}
      >
        <div className="px-4 sm:px-6 lg:px-8 py-3">
          <div className="flex items-center justify-between">
            {/* Logo y título */}
            <div className="flex items-center space-x-3">
              {showSidebar && (
                <button
                  type="button"
                  aria-label={isMenuOpen ? 'Cerrar menú principal' : 'Abrir menú principal'}
                  aria-expanded={isMenuOpen}
                  onClick={() => setIsMenuOpen(!isMenuOpen)}
                  /*
                   * El menu movil: 44 px de area tactil.
                   * Medía 36 (`p-2` + icono de 20) y es EL control de
                   * navegacion en el telefono. El icono sigue siendo de 20:
                   * lo que crece es la caja que recibe el toque.
                   */
                  className="p-2 hover:bg-gray-100 rounded-lg transition-colors lg:hidden min-h-11 min-w-11 inline-flex items-center justify-center"
                >
                  {isMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </button>
              )}

              <div className="flex items-center">
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center shadow-lg shadow-blue-600/10 overflow-hidden bg-white border border-gray-100 p-1.5 transition-transform hover:scale-105 relative"
                  style={{ width: '48px', height: '48px', flexShrink: 0, position: 'relative' }}
                >
                  {/* En la barra solo cabe el monograma, sin el eslogan del icono PWA. */}
                  <span className="relative h-[27px] w-9 shrink-0 overflow-hidden">
                    <Image
                      src="/icon-512.png"
                      unoptimized
                      alt=""
                      width={512}
                      height={512}
                      className="absolute left-1/2 top-[84%] w-[205%] max-w-none -translate-x-1/2 -translate-y-1/2"
                      priority
                    />
                  </span>
                </div>
                <h1 className="ml-3 text-xl font-bold tracking-tight">
                  <span className="text-primary">Credi</span>
                  <span className="text-secondary">Sur</span>
                </h1>
              </div>

              {/* Indicador de rol sutil */}
              {user && (
                <div className="hidden md:block">
                  <span className="ml-3 px-2.5 py-1 text-[10px] font-bold bg-slate-50 text-slate-500 border border-slate-100 rounded-lg uppercase tracking-wider">
                    {formatRoleLabel(user.rol)}
                  </span>
                </div>
              )}
            </div>

            {/* Acciones del header */}
            <div className="flex items-center space-x-2 sm:space-x-4">
              {/* Notificaciones */}
              {user && (
                <div className="relative">
                  <button
                    type="button"
                    aria-label={showNotifications ? 'Cerrar notificaciones' : 'Abrir notificaciones'}
                    aria-expanded={showNotifications}
                    onClick={() => setShowNotifications(!showNotifications)}
                    /* La campana medía 40 px (`p-2.5` + icono de 20). */
                    className="p-2.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all relative group min-h-11 min-w-11 inline-flex items-center justify-center"
                  >
                    <Bell
                      className={`h-5 w-5 transition-transform ${isBellRinging ? 'bell-ringing' : ''}`}
                    />
                    {unreadCount > 0 && (
                      <span className="absolute top-2 right-2 w-2.5 h-2.5 bg-orange-500 border-2 border-white rounded-full animate-pulse" />
                    )}
                  </button>

                  {/* Panel de notificaciones */}
                  {showNotifications && (
                    <div
                      className="fixed top-16 inset-x-3 sm:inset-x-auto sm:absolute sm:top-auto sm:right-0 sm:mt-3 w-auto sm:w-80 max-w-sm mx-auto sm:mx-0 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden animate-in fade-in zoom-in-95 duration-200 z-[60]"
                      ref={notificationRef}
                    >
                      <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                        <h3 className="font-bold text-gray-900">Notificaciones</h3>
                        <span className="px-2 py-0.5 bg-blue-100 text-blue-600 text-[10px] font-bold rounded-full">
                          {unreadCount} NUEVAS
                        </span>
                      </div>
                      <div className="max-h-96 overflow-y-auto">
                        {notificaciones.length > 0 ? (
                          <div className="divide-y divide-gray-50">
                            {currentNotificaciones.map((n) => (
                              <div
                                key={n.id}
                                onClick={() => {
                                  if (!n.leida) marcarComoLeida(n.id)
                                  if (n.link) router.push(n.link)
                                }}
                                className={`p-4 hover:bg-gray-50 transition-colors cursor-pointer group relative ${!n.leida ? 'bg-blue-50/60' : ''}`}
                              >
                                <div className="flex items-start gap-3">
                                  <div
                                    className={`p-2 rounded-lg transition-colors ${
                                      n.tipo === 'PAGO'
                                        ? 'bg-emerald-50 text-emerald-600'
                                        : n.tipo === 'CLIENTE'
                                          ? 'bg-blue-50 text-blue-600'
                                          : n.tipo === 'MORA'
                                            ? 'bg-amber-50 text-amber-600'
                                            : 'bg-gray-50 text-gray-600'
                                    }`}
                                  >
                                    {n.tipo === 'PAGO' ? (
                                      <Banknote className="h-4 w-4" />
                                    ) : n.tipo === 'CLIENTE' ? (
                                      <Users className="h-4 w-4" />
                                    ) : n.tipo === 'MORA' ? (
                                      <AlertCircle className="h-4 w-4" />
                                    ) : (
                                      <Bell className="h-4 w-4" />
                                    )}
                                  </div>
                                  <div className="flex-1 pr-4">
                                    <p
                                      className={`text-sm ${!n.leida ? 'font-bold text-gray-900' : 'font-medium text-gray-700'}`}
                                    >
                                      {n.titulo}
                                    </p>
                                    <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">
                                      {n.mensaje}
                                    </p>
                                    <div className="flex items-center justify-between mt-2">
                                      <p className="text-[10px] text-gray-400 flex items-center gap-1"></p>
                                      {!n.leida && (
                                        <span className="flex h-2 w-2 rounded-full bg-blue-600 shadow-[0_0_8px_rgba(37,99,235,0.6)] animate-pulse"></span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="p-6 text-center text-xs text-gray-500">
                            Sin notificaciones
                          </div>
                        )}
                      </div>
                      {/* Paginador simple */}
                      {totalNotifPages > 1 && (
                        <div className="p-3 border-t border-gray-100 flex items-center justify-between bg-white">
                          <button
                            disabled={notifPage === 1}
                            onClick={(e) => {
                              e.stopPropagation()
                              setNotifPage((p) => Math.max(1, p - 1))
                            }}
                            className="px-3 py-1 text-xs font-medium text-gray-500 hover:text-blue-600 disabled:opacity-30 disabled:hover:text-gray-500"
                          >
                            Anterior
                          </button>
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                            Página {notifPage} de {totalNotifPages}
                          </span>
                          <button
                            disabled={notifPage === totalNotifPages}
                            onClick={(e) => {
                              e.stopPropagation()
                              setNotifPage((p) => Math.min(totalNotifPages, p + 1))
                            }}
                            className="px-3 py-1 text-xs font-medium text-gray-500 hover:text-blue-600 disabled:opacity-30 disabled:hover:text-gray-500"
                          >
                            Siguiente
                          </button>
                        </div>
                      )}

                      <div className="p-3 border-t border-gray-100 bg-gray-50/50 flex flex-col gap-2">
                        {unreadCount > 0 && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              setShowMarkAllConfirm(true)
                            }}
                            className="w-full py-2.5 text-xs font-bold text-blue-600 bg-blue-50/50 hover:bg-blue-600 hover:text-white rounded-xl transition-all border border-blue-100 hover:border-blue-600 shadow-sm"
                          >
                            Marcar todas como leídas
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setShowNotifications(false)
                            router.push('/notificaciones')
                          }}
                          className="w-full py-2 text-xs font-medium text-gray-400 hover:text-blue-600 transition-colors"
                        >
                          Ver historial de notificaciones
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Avatar de usuario con menú desplegable reutilizable */}
              <UserDropdownMenu user={user} onLogout={handleLogout} />
            </div>
          </div>
        </div>
      </header>

      {/* Fondo que cierra el menú al tocar fuera.
          El aside se abría en móvil y solo se cerraba con el mismo botón del
          encabezado: tocar el contenido de al lado no hacía nada, que es lo
          primero que uno intenta. */}
      {showSidebar && isMenuOpen && (
        <div
          role="presentation"
          aria-hidden="true"
          onClick={() => setIsMenuOpen(false)}
          // Las cuatro posiciones van sueltas y no con `inset-0 top-16`: en esa
          // pareja el `top` de `inset-0` puede ganarle al `top-16` según el
          // orden en que Tailwind emita las reglas, y el fondo termina tapando
          // también el encabezado.
          // Sin `backdrop-blur`: un backdrop-filter a pantalla completa obliga
          // a recomponer TODO lo que hay detrás en cada fotograma y en móvil
          // eso se siente a ~10 fps. El velo oscuro solo ya separa el menú.
          className="lg:hidden fixed top-16 left-0 right-0 bottom-0 z-[44] bg-slate-900/30"
        />
      )}

      {/* Sidebar elegante para desktop */}
      {showSidebar && (
        <aside
          className={`fixed left-0 top-16 bottom-0 w-64 bg-white border-r border-gray-100 duration-300 z-[45] transition-transform ${
            isMenuOpen ? 'translate-x-0' : '-translate-x-full'
          } ${asideDesktopVisible ? 'lg:translate-x-0' : 'lg:-translate-x-full'} lg:block ${isPageLoaded ? 'opacity-100' : 'opacity-0'}`}
          style={{ opacity: isPageLoaded ? 1 : 0 }}
        >
          <Tooltip texto="Ocultar menú lateral">
            <button
              type="button"
              onClick={toggleAsideDesktop}
              aria-label="Ocultar menú lateral"
              className="hidden lg:inline-flex absolute right-0 top-5 translate-x-1/2 h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-md hover:text-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </Tooltip>
          <nav className="p-6 h-full overflow-y-auto custom-scrollbar">
            <div className="space-y-6">
              {/* Info del usuario en sidebar móvil */}
              {null}

              {/* Navegación principal filtrada por rol */}
              <div>
                <div className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-4">
                  Principal
                </div>
                <div className="space-y-1">
                  {navigation.map((item) => {
                    const isActive = esRutaActiva(item.href, pathname)
                    const hasSubmenu = item.submodulos && item.submodulos.length > 0
                    const isSubRouteActive = !!(
                      hasSubmenu && item.submodulos?.some((sub) => esRutaActiva(sub.href, pathname))
                    )
                    // Manda lo que el usuario haya decidido; si no ha tocado
                    // esta sección, se abre cuando la ruta está dentro.
                    const decisionDelUsuario = item.id ? openMenus[item.id] : undefined
                    const isOpen = decisionDelUsuario ?? isSubRouteActive

                    if (hasSubmenu && item.id) {
                      return (
                        <div key={item.id} className="space-y-1">
                          <button
                            type="button"
                            /*
                             * Que el botón diga si la sección está abierta.
                             *
                             * Faltaba, y es el único desplegable del sistema
                             * sin decirlo: `Selector` y `CampoFecha` ya lo
                             * llevan. Sin esto, quien navega con lector de
                             * pantalla no sabe si pulsar abre o cierra, y una
                             * prueba que navegue como una persona tampoco
                             * puede saberlo.
                             */
                            aria-expanded={isOpen}
                            aria-controls={`seccion-${item.id}`}
                            onClick={() => toggleMenu(item.id!)}
                            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl transition-all duration-75 border group ${
                              isOpen || isActive
                                ? 'text-primary bg-gray-50/50 font-medium border-gray-200'
                                : 'text-gray-600 border-transparent hover:text-primary hover:bg-gray-50 hover:border-gray-200'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <div
                                className={`transition-colors ${isOpen || isActive ? 'text-primary' : 'text-gray-400 group-hover:text-primary'}`}
                              >
                                {item.icon}
                              </div>
                              <span className="text-sm">{item.name}</span>
                            </div>
                            <ChevronDown
                              className={`h-4 w-4 text-gray-400 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                            />
                          </button>

                          {/*
                            * Cerrada, la sección también sale del tabulador.
                            *
                            * Se cerraba solo con `max-h-0 opacity-0`, que la
                            * esconde a la vista pero deja sus enlaces
                            * enfocables y en el árbol de accesibilidad: el
                            * tabulador se metía en un menú invisible y el
                            * lector de pantalla leía enlaces que no están.
                            *
                            * `inert` apaga foco, puntero y accesibilidad de
                            * todo lo de dentro, y `aria-hidden` lo dice
                            * explícito.
                            */}
                          <div
                            id={`seccion-${item.id}`}
                            inert={!isOpen}
                            aria-hidden={!isOpen}
                            className={`overflow-hidden transition-all duration-300 ease-in-out ${isOpen ? 'max-h-[500px] opacity-100' : 'max-h-0 opacity-0'}`}
                          >
                            <div className="pl-4 space-y-1 mt-1 border-l-2 border-gray-100 ml-4">
                              {item.submodulos?.map((subItem) => {
                                const isSubActive = pathname === subItem.href
                                const isNew =
                                  subItem.isNew && subItem.id && !seenModules.includes(subItem.id)
                                return (
                                  <Link
                                    key={subItem.id}
                                    href={subItem.href}
                                    className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg transition-all duration-75 group border border-transparent ${
                                      isSubActive
                                        ? 'text-primary bg-blue-50 font-medium'
                                        : 'text-gray-500 hover:text-blue-600 hover:bg-gray-50'
                                    } ${isNew ? 'modulo-nuevo-glow' : ''}`}
                                    onClick={() => handleModuleClick(subItem.id, subItem.isNew)}
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <div
                                        className={`transition-colors shrink-0 ${
                                          isNew
                                            ? 'text-orange-500'
                                            : isSubActive
                                              ? 'text-primary'
                                              : 'text-gray-300 group-hover:text-primary'
                                        }`}
                                      >
                                        {subItem.icon}
                                      </div>
                                      <span
                                        className={`text-sm truncate ${isNew ? 'text-orange-600 font-bold' : ''}`}
                                      >
                                        {subItem.name}
                                      </span>
                                    </div>
                                    {isNew && (
                                      <span className="px-1.5 py-0.5 rounded-md bg-orange-100 text-[8px] font-black text-orange-600 uppercase border border-orange-200 shrink-0 whitespace-nowrap">
                                        NUEVO
                                      </span>
                                    )}
                                  </Link>
                                )
                              })}
                            </div>
                          </div>
                        </div>
                      )
                    }

                    const isNew = item.isNew && item.id && !seenModules.includes(item.id)

                    return (
                      <Link
                        key={item.id || item.name}
                        href={item.href}
                        className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl transition-all duration-75 border group ${
                          isActive
                            ? 'text-primary bg-gray-50/50 font-bold border-gray-200 shadow-sm'
                            : 'text-gray-600 border-transparent hover:text-primary hover:bg-gray-50 hover:border-gray-200'
                        } ${isNew ? 'modulo-nuevo-glow' : ''}`}
                        onClick={() => handleModuleClick(item.id, item.isNew)}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`transition-colors shrink-0 ${
                              isNew
                                ? 'text-orange-500'
                                : isActive
                                  ? 'text-primary'
                                  : 'text-gray-400 group-hover:text-primary'
                            }`}
                          >
                            {item.icon}
                          </div>
                          {/* Módulo nuevo: el NOMBRE también va resaltado, porque
                              el badge "NUEVO" se recorta con el ancho del aside. */}
                          <span
                            className={`text-sm truncate ${isNew ? 'text-orange-600 font-bold' : ''}`}
                          >
                            {item.name}
                          </span>
                        </div>
                        {/* Badge revisiones pendientes */}
                        {typeof item.href === 'string' &&
                        item.href.includes('/revisiones') &&
                        pendingRevisiones > 0 ? (
                          <span className="min-w-[20px] h-5 px-1.5 flex items-center justify-center text-[10px] font-black text-white bg-rose-500 rounded-full shadow-sm animate-pulse">
                            {pendingRevisiones > 99 ? '99+' : pendingRevisiones}
                          </span>
                        ) : isNew ? (
                          <span className="text-[10px] font-bold text-white bg-gradient-to-r from-pink-500 to-rose-500 px-1.5 py-0.5 rounded-full shadow-sm animate-pulse shrink-0 whitespace-nowrap">
                            NUEVO
                          </span>
                        ) : null}
                      </Link>
                    )
                  })}
                </div>
              </div>

              <div className="mt-8 px-4 pb-4 border-t border-gray-50 pt-4">
                <p className="text-[10px] text-gray-400 font-medium text-center uppercase tracking-widest bg-gray-50/50 py-1 rounded-full">
                  Versión Alpha 1.5
                </p>
              </div>
            </div>
          </nav>
        </aside>
      )}

      {showSidebar && !asideDesktopVisible && (
        <Tooltip texto="Mostrar menú lateral">
          <button
            type="button"
            onClick={toggleAsideDesktop}
            aria-label="Mostrar menú lateral"
            className="hidden lg:inline-flex fixed left-0 top-24 z-[46] h-11 w-9 items-center justify-center rounded-r-lg border border-l-0 border-slate-200 bg-white text-slate-500 shadow-md hover:text-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </Tooltip>
      )}

      {/* Contenido principal animado */}
      <main
        // Segundo camino para cerrar el menú.
        //
        // El fondo de arriba debería atrapar el toque, pero depende de quedar
        // por encima del contenido, y cualquier página que cree su propio
        // contexto de apilamiento lo deja debajo sin que se note. Escuchando
        // también aquí, tocar el contenido cierra el menú pase lo que pase con
        // las capas. Solo actúa con el menú abierto, así que no estorba al uso
        // normal.
        onClick={() => {
          if (isMenuOpen) setIsMenuOpen(false)
        }}
        className={`pt-16 ${showSidebar && asideDesktopVisible ? 'lg:pl-64' : ''} transition-all duration-300 ease-out ${mostrarAccesosRapidos ? 'pb-[calc(72px+env(safe-area-inset-bottom,0px))] lg:pb-0' : ''} ${isPageLoaded ? 'opacity-100 transform-none' : 'translate-y-4 opacity-0 scale-[0.99]'}`}
        style={{ opacity: isPageLoaded ? 1 : 0 }}
      >
        <AlertaClienteGlobal />
        {children}
      </main>

      <SupervisorFloatingActionsGate />
      <RegionesDesplazables />

      {/* Accesos rápidos de móvil */}
      {mostrarAccesosRapidos && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-40 shadow-lg pb-[env(safe-area-inset-bottom,0px)]">
          <div className="flex items-center justify-around py-3 px-2">
            {accesosRapidos.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setIsMenuOpen(false)}
                className="flex flex-col items-center px-2 py-1 rounded-xl transition-all group"
              >
                <div
                  className={`p-2 rounded-lg transition-all ${
                    pathname === item.href
                      ? 'bg-gradient-to-br from-primary to-primary-dark text-white shadow-md'
                      : 'text-gray-500 group-hover:bg-gray-100'
                  }`}
                >
                  {item.icon}
                </div>
                <span
                  className={`text-xs mt-1 transition-colors ${
                    pathname === item.href ? 'font-medium text-primary' : 'text-gray-600'
                  }`}
                >
                  {item.name}
                </span>
              </Link>
            ))}
            {/*
             * «Menú» como cuarto acceso: los tres de arriba son atajos, pero
             * un rol con muchos módulos (super admin) o con un módulo poco
             * frecuente no llega a él desde aquí abajo. Este botón abre el
             * mismo cajón lateral del botón hamburguesa, así que siempre hay
             * una salida a cualquier módulo sin importar el rol.
             */}
            <button
              type="button"
              onClick={() => setIsMenuOpen(true)}
              aria-label="Abrir menú completo"
              className="flex flex-col items-center px-2 py-1 rounded-xl transition-all group"
            >
              <div className="p-2 rounded-lg text-gray-500 group-hover:bg-gray-100 transition-all">
                <Menu className="h-5 w-5" />
              </div>
              <span className="text-xs mt-1 text-gray-600">Menú</span>
            </button>
          </div>
        </div>
      )}
      {/* Overlay de Transición Anti-FOUC (Blanco Puro para transición invisible desde Login) */}
      <div
        role="presentation"
        className="fixed inset-0 bg-white transition-opacity duration-1000 ease-out z-[9999] flex flex-col items-center justify-center"
        style={{
          opacity: isPageLoaded ? 0 : 1,
          pointerEvents: isPageLoaded ? 'none' : 'all',
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: '#ffffff',
          zIndex: 9999,
        }}
      >
        {/* Spinner de respaldo minimalista, solo visible si tarda mucho */}
        {/* Overlay Simplificado (Blanco + Spinner Robusto) para evitar FOUC de logo complejo */}
        <div
          className={`flex items-center justify-center transition-all duration-700 ${isPageLoaded ? 'opacity-0' : 'opacity-100'}`}
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            className="w-12 h-12 border-4 border-slate-100 border-t-primary border-r-primary rounded-full animate-spin"
            style={{
              width: '48px',
              height: '48px',
              border: '4px solid #f1f5f9',
              borderTop: '4px solid #08557f',
              borderRight: '4px solid #08557f',
              borderRadius: '50%',
            }}
          ></div>
        </div>
      </div>
      {/* Modal Confirmación Marcar Todas */}
      {showMarkAllConfirm &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[2147483647] flex items-center justify-center p-4 bg-slate-900/60 md:backdrop-blur-sm animate-in fade-in duration-200">
            <div className="w-full max-w-sm rounded-[2rem] bg-white shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="p-8 text-center">
                <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-6">
                  <Bell className="h-8 w-8" />
                </div>
                <h3 className="text-xl font-black text-slate-900 mb-2">Marcar todas como leídas</h3>
                <p className="text-sm text-slate-500 leading-relaxed">
                  ¿Estás seguro de que deseas marcar todas las notificaciones como leídas? Esta
                  acción no se puede deshacer.
                </p>

                <div className="mt-8 flex flex-col gap-2">
                  <BotonAccion
                    type="button"
                    onClick={async () => {
                      await marcarTodasComoLeidas()
                      setShowMarkAllConfirm(false)
                    }}
                    className="w-full rounded-2xl bg-accion py-4 text-sm font-bold text-white hover:bg-accion-fuerte shadow-xl shadow-accion/20 transition-all active:scale-[0.98]"
                  >
                    Sí, marcar todas
                  </BotonAccion>
                  <button
                    type="button"
                    onClick={() => setShowMarkAllConfirm(false)}
                    className="w-full rounded-2xl bg-slate-50 py-4 text-sm font-bold text-slate-500 hover:bg-slate-100 transition-all"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
