'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras'
import { cn } from '@/lib/utils'

export type OpcionBusqueda<T extends string = string> = {
  value: T
  label: string
  /** Texto extra que también se puede buscar (categoría, código, etc.). */
  detalle?: string
}

type Props<T extends string = string> = {
  value: T | ''
  onChange: (value: T) => void
  opciones: readonly OpcionBusqueda<T>[]
  /** Nombre del campo para lectores de pantalla. */
  etiqueta: string
  placeholder?: string
  disabled?: boolean
  className?: string
  id?: string
}

const MAXIMO_VISIBLES = 60

/**
 * Selector con buscador: un campo de texto que filtra las opciones mientras
 * se escribe y deja elegir una de la lista.
 *
 * `Selector` no filtra a propósito —escribir salta a la opción, como el
 * nativo—, pero cuando el catálogo es largo (artículos del inventario) saltar
 * de una en una no sirve: hay que poder escribir «nevera» y ver solo las
 * neveras. Es el mismo patrón que `Buscador`, aplicado a elegir un valor en
 * vez de buscar en una lista ya visible.
 *
 * La lista cae en absoluto bajo el campo, sin portal: estos campos viven
 * dentro de formularios que ya se desplazan, y una capa flotante con
 * posicionamiento propio quedaría desalineada al hacer scroll.
 */
export function SelectorConBusqueda<T extends string = string>({
  value,
  onChange,
  opciones,
  etiqueta,
  placeholder = 'Escribe para buscar…',
  disabled = false,
  className,
  id,
}: Props<T>) {
  const idGenerado = useId()
  const idCampo = id || `buscador-${idGenerado}`
  const idLista = `${idCampo}-lista`

  const elegida = useMemo(() => opciones.find((o) => o.value === value) ?? null, [opciones, value])
  const [texto, setTexto] = useState(elegida?.label ?? '')
  const [abierto, setAbierto] = useState(false)
  const [activo, setActivo] = useState(-1)
  const entradaRef = useRef<HTMLInputElement>(null)
  const listaRef = useRef<HTMLUListElement>(null)

  // Si el valor cambia desde fuera (otro campo del formulario, una
  // reconsulta), el texto acompaña a la opción elegida.
  useEffect(() => {
    setTexto(elegida?.label ?? '')
  }, [value, elegida?.label])

  const filtradas = useMemo(() => {
    const consulta = texto.trim()
    const todas = !consulta || consulta === elegida?.label
      ? opciones
      : opciones.filter((o) => coincideConBusqueda([o.label, o.detalle], consulta))
    return todas.slice(0, MAXIMO_VISIBLES)
  }, [opciones, texto, elegida?.label])

  const elegir = (opcion: OpcionBusqueda<T>) => {
    onChange(opcion.value)
    setTexto(opcion.label)
    setAbierto(false)
    setActivo(-1)
    entradaRef.current?.focus()
  }

  const cerrar = () => {
    setAbierto(false)
    setActivo(-1)
    // Sin elegir nada, el campo vuelve a mostrar lo seleccionado: el texto a
    // medias no es un valor válido.
    setTexto(elegida?.label ?? '')
  }

  const onKeyDown = (evento: React.KeyboardEvent<HTMLInputElement>) => {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault()
      if (!abierto) { setAbierto(true); return }
      const paso = evento.key === 'ArrowDown' ? 1 : -1
      setActivo((i) => {
        const siguiente = i + paso
        if (siguiente < 0) return filtradas.length - 1
        if (siguiente >= filtradas.length) return 0
        return siguiente
      })
      return
    }
    if (evento.key === 'Enter' && abierto && activo >= 0 && filtradas[activo]) {
      evento.preventDefault()
      elegir(filtradas[activo])
      return
    }
    if (evento.key === 'Escape' && abierto) {
      // Escape es también el cierre del modal que contiene este campo: sin
      // esto, bajar la lista cerraría la pantalla entera.
      evento.preventDefault()
      evento.stopPropagation()
      cerrar()
    }
  }

  // El activo siempre queda a la vista dentro de la lista.
  useEffect(() => {
    if (activo < 0 || !listaRef.current) return
    listaRef.current.children[activo]?.scrollIntoView({ block: 'nearest' })
  }, [activo])

  return (
    <div className={cn('relative', className)}>
      <div className="relative">
        <Search size={16} aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          ref={entradaRef}
          id={idCampo}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-label={etiqueta}
          aria-expanded={abierto}
          aria-controls={idLista}
          aria-activedescendant={abierto && activo >= 0 ? `${idLista}-${activo}` : undefined}
          aria-autocomplete="list"
          disabled={disabled}
          placeholder={placeholder}
          value={texto}
          onChange={(e) => { setTexto(e.target.value); setAbierto(true); setActivo(-1) }}
          onFocus={() => setAbierto(true)}
          onBlur={cerrar}
          onKeyDown={onKeyDown}
          className="min-h-11 w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600"
        />
        <ChevronDown size={16} aria-hidden="true"
          className={cn('pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition-transform',
            abierto && 'rotate-180')} />
      </div>
      {abierto && !disabled && (
        <ul
          ref={listaRef}
          id={idLista}
          role="listbox"
          aria-label={etiqueta}
          className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {filtradas.length === 0 ? (
            <li className="px-3 py-2 text-sm text-slate-500">Sin coincidencias</li>
          ) : (
            filtradas.map((opcion, i) => (
              <li
                key={opcion.value}
                id={`${idLista}-${i}`}
                role="option"
                aria-selected={opcion.value === value}
                // mousedown antes que el blur del input, o la lista se cierra
                // antes de registrar la elección.
                onMouseDown={(e) => { e.preventDefault(); elegir(opcion) }}
                onMouseEnter={() => setActivo(i)}
                className={cn(
                  'flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm',
                  i === activo ? 'bg-blue-50 text-blue-950' : 'text-slate-800',
                  opcion.value === value && 'font-semibold',
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate">{opcion.label}</span>
                  {opcion.detalle ? <span className="block truncate text-xs text-slate-500">{opcion.detalle}</span> : null}
                </span>
                {opcion.value === value ? <Check size={15} aria-hidden="true" className="shrink-0 text-primary" /> : null}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}
