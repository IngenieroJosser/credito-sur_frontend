import { useEffect } from 'react'
import type { Dispatch, SetStateAction } from 'react'

interface FiltrosDeCredito {
  estado: string
  frecuencia: string
  ruta: string
}

export function leerFiltrosDeCredito(params: URLSearchParams) {
  const estado = params.get('estado') || ''
  const frecuencia = params.get('frecuencia') || ''
  const ruta = params.get('ruta') || ''
  const pagina = Number(params.get('pagina'))
  return {
    estado: ['ACTIVO', 'EN_MORA', 'PAGADO'].includes(estado) ? estado : 'todos',
    frecuencia: ['DIARIO', 'SEMANAL', 'QUINCENAL', 'MENSUAL'].includes(frecuencia) ? frecuencia : 'todos',
    ruta: ruta === 'sin-ruta' || /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(ruta) ? ruta : 'todas',
    pagina: Number.isInteger(pagina) && pagina > 0 && pagina <= 100000 ? pagina : 1,
  }
}

// No exponer en la URL el texto libre, que puede contener cédulas o nombres.
export function useFiltrosDeCredito<T extends FiltrosDeCredito>(
  listo: boolean, filtros: T, pagina: number,
  setFiltros: Dispatch<SetStateAction<T>>, setPagina: (pagina: number) => void,
) {
  useEffect(() => {
    const restaurar = () => {
      const { pagina, ...valores } = leerFiltrosDeCredito(new URLSearchParams(window.location.search))
      setFiltros(prev => ({ ...prev, ...valores }))
      setPagina(pagina)
    }
    restaurar()
    window.addEventListener('popstate', restaurar)
    return () => window.removeEventListener('popstate', restaurar)
  }, [setFiltros, setPagina])

  const { estado, frecuencia, ruta } = filtros
  useEffect(() => {
    if (!listo) return
    const url = new URL(window.location.href)
    for (const [clave, valor] of Object.entries({ estado, frecuencia, ruta, pagina: String(pagina) })) {
      if (valor === 'todos' || valor === 'todas' || valor === '1') url.searchParams.delete(clave)
      else url.searchParams.set(clave, valor)
    }
    if (url.href !== window.location.href) window.history.replaceState(null, '', url)
  }, [listo, estado, frecuencia, ruta, pagina])
}
