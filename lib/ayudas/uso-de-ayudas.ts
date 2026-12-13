import type { ClaveDeAyuda } from './textos-de-ayuda'

/**
 * Cuántas veces se abre cada ayuda contextual.
 *
 * El diccionario tiene 36 conceptos y ~120 puntos de uso, pero "estar puesto"
 * no es "ser leído": sin este contador no hay forma de saber qué `?` pulsan
 * los usuarios y cuáles son ruido. La pregunta que responde es concreta:
 * ¿qué ayuda nadie necesita? Esa se puede simplificar o quitar.
 *
 * Se guarda en localStorage del dispositivo: es una medida por persona y por
 * equipo, no una analítica central. No sale del navegador — no hay endpoint
 * de métricas y no se inventa uno aquí. Para leerla en desarrollo:
 *
 *   __usoAyudas()        // en la consola del navegador
 *
 * En producción los datos quedan en el equipo de cada usuario; si algún día
 * se quiere una vista global, el siguiente paso es un endpoint de métricas,
 * no este archivo.
 */

const CLAVE_STORAGE = 'credisur.uso-ayudas.v1'

/** Las ayudas con `texto` propio (una sola pantalla) se agrupan aparte. */
export type ClaveDeUso = ClaveDeAyuda | 'texto'

export function registrarUsoDeAyuda(clave: ClaveDeUso): void {
  try {
    // Si lo guardado no se puede leer, se empieza de cero: perder un conteo
    // es mejor que no contar nunca más.
    let datos: Record<string, number> = {}
    try {
      const bruto = localStorage.getItem(CLAVE_STORAGE)
      if (bruto) datos = JSON.parse(bruto)
    } catch {
      datos = {}
    }
    datos[clave] = (datos[clave] ?? 0) + 1
    localStorage.setItem(CLAVE_STORAGE, JSON.stringify(datos))
  } catch {
    // La analítica nunca puede romper la pantalla que está ayudando.
  }
}

export function leerUsoDeAyudas(): { clave: ClaveDeUso; usos: number }[] {
  try {
    const bruto = localStorage.getItem(CLAVE_STORAGE)
    if (!bruto) return []
    const datos = JSON.parse(bruto) as Record<string, number>
    return Object.entries(datos)
      .map(([clave, usos]) => ({ clave: clave as ClaveDeUso, usos }))
      .sort((a, b) => b.usos - a.usos)
  } catch {
    return []
  }
}

// Solo en desarrollo: una función global para consultarlo desde la consola.
if (typeof window !== 'undefined' && process.env.NODE_ENV === 'development') {
  ;(window as unknown as Record<string, unknown>).__usoAyudas = leerUsoDeAyudas
}
