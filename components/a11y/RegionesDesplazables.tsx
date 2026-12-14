'use client'

import { useEffect } from 'react'

/**
 * Regiones desplazables accesibles por teclado.
 *
 * axe `scrollable-region-focusable`: un `div.overflow-x-auto` con tabla o
 * lista ancha no se puede recorrer con teclado si no es enfocable —solo el
 * ratón mueve el scroll—. En este proyecto hay decenas de tablas que usan la
 * clase directa, sin componente compartido, así que la corrección no puede
 * vivir en cada archivo: este componente las marca una sola vez, al montarse
 * el armazón, y reacciona a lo que se agregue después (paginación, modales,
 * datos que llegan tarde).
 *
 * Solo toca lo que DE VERDAD desborda: una región que cabe entera no gana un
 * tab stop inútil.
 */
const SELECTOR = '[class*="overflow-x-auto"], [class*="overflow-y-auto"], [class*="overflow-auto"]'

function marcarDesplazables(raiz: ParentNode) {
  raiz.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
    if (el.hasAttribute('tabindex')) return
    const desborda =
      el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
    if (desborda) el.setAttribute('tabindex', '0')
  })
}

export default function RegionesDesplazables() {
  useEffect(() => {
    let programado = 0
    const revisar = () => {
      cancelAnimationFrame(programado)
      programado = requestAnimationFrame(() => marcarDesplazables(document))
    }
    marcarDesplazables(document)
    const observador = new MutationObserver(revisar)
    observador.observe(document.body, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(programado)
      observador.disconnect()
    }
  }, [])
  return null
}
