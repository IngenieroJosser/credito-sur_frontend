'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { syncManager, SyncResult } from '@/lib/offline/syncManager'
import { checkRealConnectivity, setConnectivityResult } from '@/lib/offline/connectivity'
import { anotarChequeo } from '@/lib/offline/aviso-de-backend'

export interface OfflineState {
  isOnline: boolean
  browserOnline: boolean
  backendReachable: boolean
  pendingOps: number
  failedOps: number
  syncingOps: number
  completedOps: number
  isSyncing: boolean
  lastSyncResult: SyncResult | null
}

export function useOffline() {
  // Estado inicial: browserOnline usa navigator.onLine, backendReachable inicia en true
  const [state, setState] = useState<OfflineState>({
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    browserOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    backendReachable: true,
    pendingOps: 0,
    failedOps: 0,
    syncingOps: 0,
    completedOps: 0,
    isSyncing: false,
    lastSyncResult: null,
  })

  const syncInProgress = useRef(false)
  /** Chequeos seguidos que han fallado. Se pone a cero en cuanto uno acierta. */
  const fallosSeguidos = useRef(0)

  /**
   * Pasar el resultado de un chequeo por la regla, y quedarse con la cuenta.
   *
   * La decision vive en `lib/offline/aviso-de-backend.ts`, con el motivo
   * escrito y con sus pruebas: aqui solo se guarda el contador.
   */
  const pasarPorLaRegla = useCallback((respondio: boolean): boolean => {
    const { fallos, disponible } = anotarChequeo(fallosSeguidos.current, respondio)
    fallosSeguidos.current = fallos
    return disponible
  }, [])
  const browserOnlineRef = useRef(typeof navigator !== 'undefined' ? navigator.onLine : true)

  // Mantener el ref sincronizado con el estado
  useEffect(() => {
    browserOnlineRef.current = state.browserOnline
  }, [state.browserOnline])

  // Actualizar contadores de la cola
  const refreshCounts = useCallback(async () => {
    try {
      const db = (await import('@/lib/offline/offlineQueue')).offlineQueue
      const [pending, failed, syncing, completed] = await Promise.all([
        db.countPending(),
        db.countFailed(),
        db.countSyncing(),
        db.countCompleted(),
      ])
      setState((prev) => ({
        ...prev,
        pendingOps: pending,
        failedOps: failed,
        syncingOps: syncing,
        completedOps: completed,
      }))
    } catch {
      // IndexedDB puede no estar disponible en SSR
    }
  }, [])

  // Sincronizar: subir operaciones pendientes
  const syncNow = useCallback(async (): Promise<SyncResult | null> => {
    // Verificar conectividad del navegador antes de intentar sincronizar
    if (syncInProgress.current || !browserOnlineRef.current) return null

    syncInProgress.current = true
    setState((prev) => ({ ...prev, isSyncing: true }))

    try {
      const result = await syncManager.processQueue()
      setState((prev) => ({ ...prev, isSyncing: false, lastSyncResult: result }))
      await refreshCounts()
      return result
    } catch (err) {
      console.error('[useOffline] Error en sync:', err)
      setState((prev) => ({ ...prev, isSyncing: false }))
      return null
    } finally {
      syncInProgress.current = false
    }
  }, [refreshCounts])

  // Descargar datos para uso offline
  const downloadForOffline = useCallback(async () => {
    if (!browserOnlineRef.current) return null

    setState((prev) => ({ ...prev, isSyncing: true }))
    try {
      /*
       * A mano SIEMPRE es completa. La politica por rol decide que se baja
       * SOLO al entrar; si alguien pulsa el boton de descargar es porque
       * sabe que se va a quedar sin señal, y ahi su rol no manda.
       */
      const result = await syncManager.downloadAll({ completa: true })
      setState((prev) => ({ ...prev, isSyncing: false }))
      return result
    } catch (err) {
      console.error('[useOffline] Error descargando datos:', err)
      setState((prev) => ({ ...prev, isSyncing: false }))
      return null
    }
  }, [])

  // Escuchar cambios de conectividad
  useEffect(() => {
    const handleOnline = () => {
      // Actualizar el ref inmediatamente antes del setState
      browserOnlineRef.current = true

      // Marcar que el navegador está online, pero NO asumir que el backend está disponible
      setState((prev) => ({ ...prev, browserOnline: true, isOnline: true }))

      // Validar conectividad real del backend antes de sincronizar
      void checkRealConnectivity().then((backendOk) => {
        setState((prev) => ({
          ...prev,
          backendReachable: pasarPorLaRegla(backendOk),
        }))

        setConnectivityResult(backendOk)

        // Solo sincronizar si el backend responde
        if (backendOk) {
          void syncNow()
        }
      })
    }

    const handleOffline = () => {
      // Actualizar el ref inmediatamente antes del setState
      browserOnlineRef.current = false
      /*
       * Sin red del navegador no hay duda ninguna, asi que esto SI es
       * inmediato: la regla de los dos fallos es para el servidor que no
       * contesta, no para el aparato que se quedo sin señal. Y se reinicia la
       * cuenta para que al volver no arrastre fallos viejos.
       */
      fallosSeguidos.current = 0

      // El evento offline actualiza browserOnline inmediatamente
      setState((prev) => ({
        ...prev,
        browserOnline: false,
        isOnline: false,
        backendReachable: false,
      }))
      setConnectivityResult(false)
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('offline-queue-changed', refreshCounts)

    // Verificar conectividad real del backend al montar
    checkRealConnectivity().then((backendOk) => {
      setState((prev) => ({
        ...prev,
        backendReachable: pasarPorLaRegla(backendOk),
      }))
      setConnectivityResult(backendOk)
    })

    // Cargar contadores iniciales
    refreshCounts()

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('offline-queue-changed', refreshCounts)
    }
  }, [syncNow, refreshCounts])

  // Polling cada 30s: verificar conectividad del backend + actualizar contadores
  useEffect(() => {
    const interval = setInterval(async () => {
      // Si el navegador está offline, no hacer ping al backend
      if (!browserOnlineRef.current) {
        setState((prev) => {
          if (!prev.backendReachable) return prev

          setConnectivityResult(false)
          return {
            ...prev,
            backendReachable: false,
          }
        })

        await refreshCounts()
        return
      }

      // Si el navegador está online, verificar conectividad del backend
      const backendOk = await checkRealConnectivity()

      const aMostrar = pasarPorLaRegla(backendOk)

      setState((prev) => {
        if (prev.backendReachable !== aMostrar) {
          setConnectivityResult(backendOk)
          return { ...prev, backendReachable: aMostrar }
        }

        return prev
      })

      await refreshCounts()
    }, 30_000)

    return () => clearInterval(interval)
  }, [refreshCounts])

  return {
    ...state,
    syncNow,
    downloadForOffline,
    refreshCounts,
  }
}
