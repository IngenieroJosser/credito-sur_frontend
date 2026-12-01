'use client'
import { estadoDeError } from '@/lib/mensaje-de-error'

import React, { createContext, useContext, useEffect, useState, useRef } from 'react'
import { io, Socket } from 'socket.io-client'
import { Notificacion, notificacionesService } from '@/services/notificaciones-service'
import { toast } from 'sonner'
import { formatShortDateTime } from "@/lib/utils/format";
import { showLocalNotification } from '@/lib/push/pushNotifications'
import { refreshSesion } from '@/services/autenticacion-service'
import { logger } from '@/lib/logger'
import { raizBackend } from '@/lib/api/baseUrl'

interface NotificacionesContextProps {
  socket: Socket | null;
  notificaciones: Notificacion[];
  unreadCount: number;
  showDropdown: boolean;
  setShowDropdown: (val: boolean) => void;
  isBellRinging: boolean;
  marcarComoLeida: (id: string) => void;
  marcarTodasComoLeidas: () => void;
  refreshNotificaciones: () => void;
}

const NotificacionesContext = createContext<NotificacionesContextProps>({
  socket: null,
  notificaciones: [],
  unreadCount: 0,
  showDropdown: false,
  setShowDropdown: () => {},
  isBellRinging: false,
  marcarComoLeida: () => {},
  marcarTodasComoLeidas: () => {},
  refreshNotificaciones: () => {},
})

export const useNotificaciones = () => useContext(NotificacionesContext)

export function NotificacionesProvider({ children }: { children: React.ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null)
  const [notificaciones, setNotificaciones] = useState<Notificacion[]>([])
  const [showDropdown, setShowDropdown] = useState(false)
  const [isBellRinging, setIsBellRinging] = useState(false)
  const bellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const fetchNotificaciones = async () => {
    try {
      const data = await notificacionesService.obtenerTodas()
      // Validar que la respuesta sea un array antes de llamar a setNotificaciones.
      // Sin esta guarda, si el backend devuelve un objeto paginado (o cualquier
      // no-array), el render que llama a notificaciones.filter() lanza
      // TypeError: notificaciones.filter is not a function.
      setNotificaciones(Array.isArray(data) ? data : [])
    } catch (e) {
      // Lo que sale de un `catch` es `unknown`; de el se leen dos campos para el log.
      const err = (e || {}) as { message?: string; error?: string }
      const statusCode = estadoDeError(e)
      if (statusCode === 401 || statusCode === 403) {
        return
      }
      const details = {
        statusCode,
        message: err?.message,
        error: err?.error,
      }
      try {
        console.error(`Error fetching notifications: ${JSON.stringify(details)}`)
      } catch {
        console.error('Error fetching notifications')
      }
    }
  }

  /** Activa la animación de la campanita por 1.5s */
  const ringBell = () => {
    setIsBellRinging(true)
    if (bellTimerRef.current) clearTimeout(bellTimerRef.current)
    bellTimerRef.current = setTimeout(() => setIsBellRinging(false), 1500)
  }

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    
    // Solo intentar conectar y descargar si hay sesión
    if (!token) return;

    // Carga inicial de notificaciones (solo si hay red; offline se omite para
    // no generar peticiones fallidas en consola)
    if (typeof navigator === 'undefined' || navigator.onLine) {
      fetchNotificaciones()
    }

    let currentUserId: string | null = null

    try {
      if (token) {
        // Decodificación rápida del JWT para obtener el ID de usuario sin librerías pesadas
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const padding = '='.repeat((4 - (base64.length % 4)) % 4);
        const payload = JSON.parse(atob(base64 + padding));
        currentUserId = payload.sub || payload.id
      }
    } catch (error) {
      // Un token ilegible solo significa que no se conoce al usuario aqui.
      // Se avisa solo en desarrollo, que es donde sirve.
      logger.warn('No se pudo leer el token para identificar al usuario', error)
    }

    // Inicialización del socket
    const baseUrl = raizBackend() // Socket.io va a la raíz, sin /api-credisur

    logger.log(`[Socket] Intentando conectar a: ${baseUrl}`);

    // autoConnect: false → controlamos nosotros CUÁNDO conectar. Offline no se
    // conecta (evita el bombardeo de "WebSocket connection failed" en consola);
    // al volver la red se conecta solo.
    const newSocket = io(baseUrl, {
      transports: ['websocket', 'polling'],
      autoConnect: false,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      withCredentials: true,
      auth: { token },
    })

    const conectarSiHayRed = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!newSocket.connected) newSocket.connect();
    };

    const alRecuperarRed = () => conectarSiHayRed();
    const alPerderRed = () => {
      if (newSocket.connected) newSocket.disconnect();
    };

    window.addEventListener('online', alRecuperarRed);
    window.addEventListener('offline', alPerderRed);

    // Intento inicial (solo si hay red)
    conectarSiHayRed();

    let hasLoggedError = false;

    newSocket.on('connect', () => {
      hasLoggedError = false;
      logger.log(`[Socket] Conectado con ID: ${newSocket.id}`);
      if (currentUserId) {
        newSocket.emit('register', { userId: currentUserId })
      }
    })

    // Cuando un admin actualiza permisos de un usuario, el backend emite usuarios_actualizados.
    // Si aplica a este usuario, refrescamos sesión (token + permisos + sidebar) sin requerir re-login.
    newSocket.on('usuarios_actualizados', async (payload) => {
      try {
        if (!currentUserId) return;
        if (payload?.accion !== 'PERMISOS_ACTUALIZADOS') return;
        if (payload?.usuarioId && String(payload.usuarioId) !== String(currentUserId)) return;

        const refreshed = await refreshSesion();
        if (refreshed?.access_token) {
          localStorage.setItem('token', refreshed.access_token);
        }

        if (refreshed?.usuario) {
          // El usuario guardado en localStorage: texto JSON que puede estar ilegible,
          // asi que se lee como objeto indexable y no por un `any`.
          const existingRaw = localStorage.getItem('user');
          let existing: Record<string, unknown> | null = null;
          try {
            existing = existingRaw ? (JSON.parse(existingRaw) as Record<string, unknown>) : null;
          } catch {
            existing = null;
          }
          const mergedUser = {
            ...(existing || {}),
            ...refreshed.usuario,
          };
          localStorage.setItem('user', JSON.stringify(mergedUser));
        }

        window.dispatchEvent(new Event('userUpdated'));
      } catch {
        // No interrumpir la app si falla el refresh; el cambio se aplicará en el próximo login.
      }
    })

    newSocket.on('connect_error', (error) => {
      if (!hasLoggedError) {
        logger.warn(`[Socket] Desconectado o esperando backend... (${error.message})`);
        hasLoggedError = true;
      }
    })

    newSocket.on('disconnect', (reason) => {
      if (reason !== 'io client disconnect') {
        logger.warn(`[Socket] Desconectado: ${reason}. Reintentando...`);
      }
    })

    // Helper compartido: procesa y muestra una notificación entrante
    const handleIncomingNotification = (notificacion: Notificacion, forceInfo = false) => {
      const formattedNotif = {
        ...notificacion,
        fecha: formatShortDateTime((notificacion).creadoEn || notificacion.fecha, 'Fecha desconocida'),
      };
      setNotificaciones(prev => [formattedNotif, ...prev]);
      ringBell();

      if (!forceInfo) {
        const isSuccess = ['EXITO', 'APROBADA'].some(k => notificacion.tipo?.includes(k) || notificacion.titulo?.toUpperCase().includes(k));
        const isError = ['RECHAZADA', 'ERROR', 'FRACASO'].some(k => notificacion.tipo?.includes(k) || notificacion.titulo?.toUpperCase().includes(k));
        if (isSuccess) toast.success(notificacion.titulo, { description: notificacion.mensaje, duration: 8000 });
        else if (isError) toast.error(notificacion.titulo, { description: notificacion.mensaje, duration: 8000 });
        else toast.info(notificacion.titulo, { description: notificacion.mensaje, duration: 5000 });
      } else {
        toast.info(notificacion.titulo, { description: notificacion.mensaje, duration: 5000 });
      }

      showLocalNotification(notificacion.titulo, { body: notificacion.mensaje });
    };

    // Escuchar nuevas notificaciones directas
    newSocket.on('nueva_notificacion', (notificacion: Notificacion) => handleIncomingNotification(notificacion))

    // Escuchar cambios de estado (ej. se marcaron como leídas en otra pestaña)
    newSocket.on('notificaciones_actualizadas', () => {
      fetchNotificaciones()
    })

    // Escuchar notificaciones globales (para todos los usuarios)
    newSocket.on('nueva_notificacion_global', (notificacion: Notificacion) => handleIncomingNotification(notificacion, true))

    setSocket(newSocket)

    return () => {
      window.removeEventListener('online', alRecuperarRed)
      window.removeEventListener('offline', alPerderRed)
      newSocket.disconnect()
      if (bellTimerRef.current) clearTimeout(bellTimerRef.current)
    }
  }, [])

  const unreadCount = notificaciones.filter(n => !n.leida).length

  const marcarComoLeida = async (id: string) => {
    try {
      await notificacionesService.marcarComoLeida(id)
      setNotificaciones(prev => prev.map(n => n.id === id ? { ...n, leida: true } : n))
    } catch(e) {
      console.error(e)
    }
  }

  const marcarTodasComoLeidas = async () => {
    try {
      const unreadList = notificaciones.filter(n => !n.leida)
      if (unreadList.length === 0) {
        setShowDropdown(false)
        return
      }
      
      await Promise.all(unreadList.map(n => notificacionesService.marcarComoLeida(n.id)))
      setNotificaciones(prev => prev.map(n => ({...n, leida: true})))
      setShowDropdown(false)
    } catch(e) {
      console.error(e)
    }
  }

  const refreshNotificaciones = fetchNotificaciones

  return (
    <NotificacionesContext.Provider value={{
      socket,
      notificaciones,
      unreadCount,
      showDropdown,
      setShowDropdown,
      isBellRinging,
      marcarComoLeida,
      marcarTodasComoLeidas,
      refreshNotificaciones
    }}>
      {children}
    </NotificacionesContext.Provider>
  )
}
