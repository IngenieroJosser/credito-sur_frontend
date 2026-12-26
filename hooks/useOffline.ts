'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { esReintentable, syncManager, SyncResult } from '@/lib/offline/syncManager'
import { checkRealConnectivity, checkRealConnectivityForce, setConnectivityResult } from '@/lib/offline/connectivity'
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

export function useOffline(automatico = true) {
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
        db.getFailed(),
        db.countSyncing(),
        db.countCompleted(),
      ])
      setState((prev) => ({
        ...prev,
        pendingOps: pending,
        failedOps: failed.length,
        syncingOps: syncing,
        completedOps: completed,
      }))
      return pending > 0 || failed.some(esReintentable)
    } catch {
      // IndexedDB puede no estar disponible en SSR
      return false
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

  // La red puede volver sin que el navegador emita "online" (p. ej. al
  // recuperarse el servidor). El mismo chequeo de salud impulsa la cola.
  useEffect(() => {
    let vigente = true
    const comprobar = async (reconexion = false) => {
      if (!browserOnlineRef.current) return
      const backendOk = await (reconexion ? checkRealConnectivityForce() : checkRealConnectivity())
      if (!vigente || !browserOnlineRef.current) return
      const disponible = pasarPorLaRegla(backendOk)
      setState(prev => ({ ...prev, backendReachable: disponible }))
      const hayTrabajo = await refreshCounts()
      if (vigente && automatico && backendOk && hayTrabajo) await syncNow()
    }

    const handleOnline = () => {
      // Actualizar el ref inmediatamente antes del setState
      browserOnlineRef.current = true

      // Marcar que el navegador está online, pero NO asumir que el backend está disponible
      setState((prev) => ({ ...prev, browserOnline: true, isOnline: true }))

      void comprobar(true)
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

    if (browserOnlineRef.current) void comprobar()
    else handleOffline()
    const interval = setInterval(() => void comprobar(), 30_000)

    return () => {
      vigente = false
      clearInterval(interval)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('offline-queue-changed', refreshCounts)
    }
  }, [syncNow, refreshCounts, pasarPorLaRegla, automatico])

  return {
    ...state,
    syncNow,
    downloadForOffline,
    refreshCounts,
  }
}
