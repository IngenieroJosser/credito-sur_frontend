'use client'

import { useEffect, useState, type RefObject } from 'react'

export type PosicionDesplegable = {
  top: number
  left: number
  width: number
  haciaArriba: boolean
}

/**
 * Dónde cae una lista que va en portal: debajo del campo, o hacia arriba si
 * ahí no cabe — un campo al final de un formulario largo abriría una lista
 * fuera de la ventana. Se recalcula al redimensionar y al desplazarse,
 * incluidos los contenedores internos (diálogos), por eso el `true`.
 *
 * La comparten `Selector`, `SelectorConBusqueda` y `Buscador`: antes cada
 * uno copiaba el mismo efecto y las tres copias divergían en detalles.
 */
export function usePosicionDesplegable(
  campoRef: RefObject<HTMLElement | null>,
  abierto: boolean,
  punteroGrueso: boolean,
  altoMaximo = 288,
): PosicionDesplegable | null {
  const [posicion, setPosicion] = useState<PosicionDesplegable | null>(null)

  useEffect(() => {
    if (!abierto || punteroGrueso) {
      setPosicion(null)
      return
    }

    const medir = () => {
      const caja = campoRef.current?.getBoundingClientRect()
      if (!caja) return
      const huecoDebajo = window.innerHeight - caja.bottom
      const haciaArriba = huecoDebajo < Math.min(altoMaximo, 200) && caja.top > huecoDebajo
      setPosicion({
        top: haciaArriba ? caja.top : caja.bottom + 4,
        left: caja.left,
        width: caja.width,
        haciaArriba,
      })
    }

    medir()
    window.addEventListener('resize', medir)
    window.addEventListener('scroll', medir, true)
    return () => {
      window.removeEventListener('resize', medir)
      window.removeEventListener('scroll', medir, true)
    }
  }, [campoRef, abierto, punteroGrueso, altoMaximo])

  return posicion
}
