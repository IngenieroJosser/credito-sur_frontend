'use client'

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import Portal, { MODAL_ENCIMA_Z_INDEX } from '@/components/ui/Portal'
import { usePunteroGrueso } from '@/hooks/use-puntero-grueso'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras'
import { BARRA_DE_ARRASTRE } from '@/lib/ui/hoja-modal'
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
const ALTO_MAXIMO_LISTA = 288

function OpcionesLista<T extends string>({
  idBase,
  filtradas,
  value,
  activo,
  listaRef,
  elegir,
  marcarActivo,
}: Readonly<{
  idBase: string
  filtradas: readonly OpcionBusqueda<T>[]
  value: T | ''
  activo: number
  listaRef: RefObject<HTMLUListElement | null>
  elegir: (opcion: OpcionBusqueda<T>) => void
  marcarActivo: (i: number) => void
}>) {
  return (
    <ul
      ref={listaRef}
      id={idBase}
      role="listbox"
      aria-label="Opciones"
      className="max-h-56 overflow-y-auto py-1"
    >
      {filtradas.length === 0 ? (
        <li className="px-3 py-2 text-sm text-slate-500">Sin coincidencias</li>
      ) : (
        filtradas.map((opcion, i) => (
          <li
            key={opcion.value}
            id={`${idBase}-${i}`}
            role="option"
            aria-selected={opcion.value === value}
            // mousedown antes que el blur del input, o la lista se cierra
            // antes de registrar la elección.
            onMouseDown={(e) => { e.preventDefault(); elegir(opcion) }}
            onMouseEnter={() => marcarActivo(i)}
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
  )
}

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
 * La lista va en un portal, igual que `Selector`: con el dedo abre una hoja
 * desde abajo y con ratón cae fija bajo el campo (o hacia arriba si no cabe).
 * Antes era `absolute` dentro del formulario y cualquier `overflow-hidden` o
 * contexto de apilado de por medio la recortaba o la pintaba detrás del
 * contenido siguiente — el síntoma era la lista «perdida» tras el listado.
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
  const punteroGrueso = usePunteroGrueso()
  const idGenerado = useId()
  const idCampo = id || `buscador-${idGenerado}`
  const idLista = `${idCampo}-lista`
  const idHoja = `${idCampo}-hoja`
  const idVigente = punteroGrueso ? idHoja : idLista

  const elegida = useMemo(() => opciones.find((o) => o.value === value) ?? null, [opciones, value])
  const [texto, setTexto] = useState(elegida?.label ?? '')
  const [abierto, setAbierto] = useState(false)
  const [activo, setActivo] = useState(-1)
  const [posicion, setPosicion] = useState<{
    top: number
    left: number
    width: number
    haciaArriba: boolean
  } | null>(null)
  const envoltorioRef = useRef<HTMLDivElement>(null)
  const entradaRef = useRef<HTMLInputElement>(null)
  const hojaRef = useRef<HTMLInputElement>(null)
  const hojaPanelRef = useRef<HTMLDivElement>(null)
  const listaRef = useRef<HTMLUListElement>(null)
  const mouseDownRef = useRef<EventTarget | null>(null)

  // Al abrir la hoja el cursor lógico ya está en su buscador.
  useEffect(() => {
    if (abierto && punteroGrueso) hojaRef.current?.focus()
  }, [abierto, punteroGrueso])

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
    setPosicion(null)
    entradaRef.current?.focus()
  }

  const cerrar = () => {
    setAbierto(false)
    setActivo(-1)
    setPosicion(null)
    // Sin elegir nada, el campo vuelve a mostrar lo seleccionado: el texto a
    // medias no es un valor válido.
    setTexto(elegida?.label ?? '')
  }

  /**
   * Dónde cae la lista con ratón: debajo del campo, o hacia arriba si ahí no
   * cabe — la misma decisión que `Selector`, porque un campo al final de un
   * formulario largo abriría una lista fuera de la ventana.
   */
  useEffect(() => {
    if (!abierto || punteroGrueso) return

    const calcular = () => {
      const caja = envoltorioRef.current?.getBoundingClientRect()
      if (!caja) return
      const debajo = window.innerHeight - caja.bottom
      const haciaArriba = debajo < Math.min(ALTO_MAXIMO_LISTA, 200) && caja.top > debajo
      setPosicion({
        top: haciaArriba ? caja.top : caja.bottom + 4,
        left: caja.left,
        width: caja.width,
        haciaArriba,
      })
    }

    calcular()
    window.addEventListener('resize', calcular)
    // `true` para capturar también el desplazamiento de un contenedor interno,
    // que es lo habitual dentro de un diálogo.
    window.addEventListener('scroll', calcular, true)
    return () => {
      window.removeEventListener('resize', calcular)
      window.removeEventListener('scroll', calcular, true)
    }
  }, [abierto, punteroGrueso])

  /** Cerrar al tocar fuera: el portal vive fuera del árbol del campo. */
  useEffect(() => {
    if (!abierto) return
    const alTocar = (evento: MouseEvent) => {
      const destino = evento.target as Node
      if (envoltorioRef.current?.contains(destino)) return
      if (listaRef.current?.contains(destino)) return
      if (hojaPanelRef.current?.contains(destino)) return
      cerrar()
    }
    document.addEventListener('mousedown', alTocar)
    return () => document.removeEventListener('mousedown', alTocar)
  }, [abierto])

  // El activo siempre queda a la vista dentro de la lista.
  useEffect(() => {
    if (activo < 0 || !listaRef.current) return
    listaRef.current.children[activo]?.scrollIntoView({ block: 'nearest' })
  }, [activo])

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

  const listaOpciones = (
    <OpcionesLista
      idBase={idVigente}
      filtradas={filtradas}
      value={value}
      activo={activo}
      listaRef={listaRef}
      elegir={elegir}
      marcarActivo={setActivo}
    />
  )

  // Con el dedo: una hoja que sube desde abajo con su propio buscador, como
  // el resto de los diálogos de este proyecto. El cierre por fondo usa el
  // mismo patrón que `Modal` (mouseDown/mouseUp verificando el target), no
  // un onClick sobre el fondo.
  const hojaTactil = (
    <div
      className="fixed inset-0 flex items-end bg-slate-900/40 md:backdrop-blur-sm animate-in fade-in duration-200"
      style={{ zIndex: MODAL_ENCIMA_Z_INDEX }}
      onMouseDown={(e) => { mouseDownRef.current = e.target }}
      onMouseUp={(e) => {
        if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) cerrar()
        mouseDownRef.current = null
      }}
    >
      <div
        ref={hojaPanelRef}
        role="dialog"
        aria-modal="true"
        aria-label={etiqueta}
        className="flex max-h-[75dvh] w-full flex-col rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl animate-in slide-in-from-bottom-4 duration-200"
      >
        <div className={BARRA_DE_ARRASTRE} />
        <p className="px-4 pb-2 pt-1 text-sm font-bold text-slate-900">{etiqueta}</p>
        <div className="relative px-4 pb-2">
          <Search size={16} aria-hidden="true"
            className="pointer-events-none absolute left-7 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            ref={hojaRef}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-label={`${etiqueta} — buscar`}
            aria-expanded="true"
            aria-controls={idHoja}
            aria-autocomplete="list"
            placeholder={placeholder}
            value={texto}
            onChange={(e) => { setTexto(e.target.value); setActivo(-1) }}
            onKeyDown={onKeyDown}
            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2">
          {listaOpciones}
        </div>
      </div>
    </div>
  )

  const listaFija = posicion ? (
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
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
        {listaOpciones}
      </div>
    </div>
  ) : null

  return (
    <div ref={envoltorioRef} className={cn('relative', className)}>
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
          aria-controls={abierto ? idVigente : undefined}
          aria-activedescendant={abierto && activo >= 0 ? `${idVigente}-${activo}` : undefined}
          aria-autocomplete="list"
          disabled={disabled}
          placeholder={placeholder}
          value={texto}
          onChange={(e) => { setTexto(e.target.value); setAbierto(true); setActivo(-1) }}
          onFocus={() => setAbierto(true)}
          onBlur={punteroGrueso ? undefined : cerrar}
          onKeyDown={onKeyDown}
          className="min-h-11 w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-600"
        />
        <ChevronDown size={16} aria-hidden="true"
          className={cn('pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition-transform',
            abierto && 'rotate-180')} />
      </div>
      {/* El portal se decide antes del JSX para no anidar ternarios. */}
      {abierto && !disabled ? (
        <Portal>
          {punteroGrueso ? hojaTactil : listaFija}
        </Portal>
      ) : null}
    </div>
  )
}
