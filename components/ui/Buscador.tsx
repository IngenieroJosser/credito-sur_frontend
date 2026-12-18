'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Loader2, Search, X } from 'lucide-react'
import Portal, { MODAL_ENCIMA_Z_INDEX } from '@/components/ui/Portal'
import { coincideConBusqueda, normalizarBusqueda, tokensDeBusqueda } from '@/lib/busqueda-por-palabras'

type Props = {
  valor: string
  cambiar: (texto: string) => void
  etiqueta: string
  opciones: readonly (string | null | undefined)[]
  buscando?: boolean
  relieve?: boolean
}

function resaltar(texto: string, consulta: string) {
  const palabras = tokensDeBusqueda(consulta)
  const letras = Array.from(texto)
  const normal = letras.map(normalizarBusqueda)
  const plano = normal.map((l) => l || ' ').join('')
  const marcas = new Set<number>()
  for (const palabra of palabras) {
    const inicio = plano.indexOf(palabra)
    if (inicio >= 0) {
      for (let i = inicio; i < inicio + palabra.length; i++) marcas.add(i)
    }
  }
  return letras.map((letra, i) => marcas.has(i)
    ? <mark className="bg-sky-100 font-bold text-sky-900" key={i}>{letra}</mark>
    : letra)
}

/** Alto máximo de la lista de sugerencias (max-h-52). */
const ALTO_MAXIMO_LISTA = 208

export default function Buscador({ valor, cambiar, etiqueta, opciones, buscando, relieve }: Readonly<Props>) {
  const id = useId()
  const campo = useRef<HTMLInputElement>(null)
  const envoltorioRef = useRef<HTMLDivElement>(null)
  const [abierto, abrir] = useState(false)
  const [activo, activar] = useState(-1)
  const [posicion, setPosicion] = useState<{
    top: number
    left: number
    width: number
    haciaArriba: boolean
  } | null>(null)
  const lista: string[] = []
  if (abierto && valor.trim() && !buscando) {
    for (const opcion of opciones) {
      const texto = opcion?.trim()
      if (texto && texto !== valor && !lista.includes(texto) && coincideConBusqueda([texto], valor)) lista.push(texto)
      if (lista.length === 5) break
    }
  }
  const elegir = (texto: string) => {
    cambiar(texto)
    campo.current?.focus()
    activar(-1)
    abrir(false)
  }

  /**
   * La lista va en un portal con posición fija, igual que `Selector`: con
   * `absolute` dentro del flujo de la página, cualquier tarjeta con
   * `overflow-hidden` o un contexto de apilado la recortaba o la pintaba
   * detrás del contenido siguiente — el síntoma era la lista «perdida» tras
   * el listado. Debajo del campo, o hacia arriba si ahí no cabe.
   */
  useEffect(() => {
    if (lista.length === 0) { setPosicion(null); return }

    const calcular = () => {
      const caja = envoltorioRef.current?.getBoundingClientRect()
      if (!caja) return
      const abajo = window.innerHeight - caja.bottom
      const haciaArriba = abajo < Math.min(ALTO_MAXIMO_LISTA + 8, 200) && caja.top > abajo
      setPosicion({
        top: haciaArriba ? caja.top : caja.bottom + 4,
        left: caja.left,
        width: caja.width,
        haciaArriba,
      })
    }

    calcular()
    window.addEventListener('resize', calcular)
    // `true` captura el desplazamiento de contenedores internos (diálogos).
    window.addEventListener('scroll', calcular, true)
    return () => {
      window.removeEventListener('resize', calcular)
      window.removeEventListener('scroll', calcular, true)
    }
  }, [lista.length])

  return (
    <div ref={envoltorioRef} className="relative w-full min-w-0 text-left">
      {buscando && valor.trim()
        ? <Loader2 aria-label="Buscando" role="status" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-blue-600" />
        : <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />}
      <input
        ref={campo} type="text" role="combobox" autoComplete="off" aria-label={etiqueta}
        aria-expanded={lista.length > 0} aria-autocomplete="list" aria-controls={lista.length ? id : undefined}
        aria-activedescendant={lista[activo] ? id + '-' + activo : undefined}
        placeholder={etiqueta} value={valor}
        onChange={e => { cambiar(e.target.value); abrir(true); activar(-1) }}
        onFocus={() => abrir(true)} onBlur={() => { abrir(false); activar(-1) }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !lista.length) return
          if (e.key === 'Escape') { e.stopPropagation(); abrir(false); activar(-1) }
          if (e.key === 'Enter' && lista[activo]) { e.preventDefault(); elegir(lista[activo]) }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            activar(e.key === 'ArrowDown' ? (activo + 1) % lista.length : activo <= 0 ? lista.length - 1 : activo - 1)
          }
        }}
        className={`w-full rounded-xl py-2.5 pl-10 pr-10 text-left text-sm font-medium text-slate-800 caret-blue-600 outline-none transition-colors placeholder:text-slate-400 focus:ring-2 focus:ring-blue-300 focus:border-blue-500 ${relieve ? 'bg-transparent' : 'border border-slate-200 bg-white shadow-sm'}`}
      />
      {valor && <button type="button" aria-label="Borrar búsqueda" onClick={() => elegir('')}
        className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-2 text-slate-500 hover:bg-slate-100">
        <X className="size-4" />
      </button>}
      {lista.length > 0 && posicion && <Portal>
        <div
          className="fixed animate-in fade-in zoom-in-95 duration-150"
          style={{
            zIndex: MODAL_ENCIMA_Z_INDEX,
            top: posicion.haciaArriba ? undefined : posicion.top,
            bottom: posicion.haciaArriba
              ? window.innerHeight - posicion.top + 4
              : undefined,
            left: posicion.left,
            width: posicion.width,
          }}
        >
          <ul id={id} role="listbox" aria-label="Sugerencias"
            className="max-h-52 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
            {lista.map((texto, i) => (
              <li key={texto} id={id + '-' + i} role="option" aria-selected={i === activo}
                onMouseDown={e => e.preventDefault()} onClick={() => elegir(texto)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    elegir(texto)
                  }
                }}
                className="cursor-pointer break-words px-3 py-2 text-sm text-slate-700 hover:bg-sky-50 aria-selected:bg-sky-50">
                {resaltar(texto, valor)}
              </li>
            ))}
          </ul>
        </div>
      </Portal>}
    </div>
  )
}
