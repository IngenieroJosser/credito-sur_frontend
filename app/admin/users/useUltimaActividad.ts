import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { formatFechaBogota, formatHoraBogota } from '@/lib/format-date'
import { logger } from '@/lib/logger'
import { usuariosService } from '@/services/usuarios-service'

export function formatearActividad(valor?: string | null) {
  const fecha = formatFechaBogota(valor)
  return fecha ? `${fecha}, ${formatHoraBogota(valor)}` : 'Sin registro'
}

export function useUltimaActividad<T extends { id: string; ultimaActividad: string }>(
  habilitado: boolean, setUsers: Dispatch<SetStateAction<T[]>>,
) {
  useEffect(() => {
    if (!habilitado) return
    let activo = true
    let consultando = false
    const actualizar = async () => {
      if (consultando || document.hidden || !navigator.onLine) return
      consultando = true
      try {
        const datos = await usuariosService.obtenerActividad()
        if (!activo) return
        const actividad = new Map(datos.map(u => [u.id, formatearActividad(u.ultimaActividad)]))
        setUsers(usuarios => usuarios.map(user => {
          const ultimaActividad = actividad.get(user.id)
          return ultimaActividad && ultimaActividad !== user.ultimaActividad
            ? { ...user, ultimaActividad } : user
        }))
      } catch (error) {
        logger.warn('No se pudo actualizar la actividad de usuarios', error)
      } finally {
        consultando = false
      }
    }
    const timer = window.setInterval(actualizar, 60_000)
    document.addEventListener('visibilitychange', actualizar)
    window.addEventListener('online', actualizar)
    return () => {
      activo = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', actualizar)
      window.removeEventListener('online', actualizar)
    }
  }, [habilitado, setUsers])
}
