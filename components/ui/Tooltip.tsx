'use client'

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
} from 'react'
import Portal, { TOOLTIP_Z_INDEX } from '@/components/ui/Portal'
import { usePunteroGrueso } from '@/hooks/use-puntero-grueso'

/**
 * La ayuda que explica un control.
 *
 * El sistema está lleno de botones que son solo un icono: la X de cerrar, el
 * lápiz de editar, el ojo de ver el expediente, la papelera. Quien los usa a
 * diario los reconoce; quien entra nuevo, no. El `title` del navegador no sirve
 * de sustituto: tarda un segundo largo en salir, no se ve en móvil y no se
 * puede leer con el teclado.
 *
 * Tres cosas que este componente hace y el `title` no:
 *
 *  - **Funciona con el dedo.** El cobrador trabaja en el móvil, donde no hay
 *    «pasar el ratón por encima». Aquí un toque largo lo muestra, y tocar
 *    fuera lo cierra. En un puntero fino sale al pasar por encima, como se
 *    espera.
 *  - **Se lee con el teclado.** Aparece al enfocar el control y se cierra con
 *    Escape, y va enlazado con `aria-describedby` para que un lector de
 *    pantalla lo anuncie junto al nombre del botón.
 *  - **No se recorta.** Se dibuja en un portal, encima del modal que lo
 *    contenga, porque muchas tarjetas del sistema llevan `overflow-hidden` y
 *    cortarían un tooltip dibujado dentro.
 *
 * Respeta `prefers-reduced-motion`: si el sistema pide menos movimiento, no
 * hay transición.
 */

type Lado = 'arriba' | 'abajo'

interface TooltipProps {
  /** Lo que se explica. Si está vacío, el control se dibuja sin ayuda. */
  texto?: string | null
  /** El control al que acompaña. Recibe los manejadores y `aria-describedby`. */
  children: ReactElement
  /** Por defecto sale arriba; si no cabe, se coloca abajo solo. */
  lado?: Lado
  /**
   * Abrir y cerrar al PULSAR, en vez de al pasar por encima.
   *
   * Es lo que necesita un `?` de ayuda, que esta ahi justamente para que lo
   * pulsen: con el toque largo de 400 ms —que es lo correcto cuando la ayuda
   * acompana a un boton que hace otra cosa— un `?` parece no responder.
   */
  abrirAlPulsar?: boolean
}

export default function Tooltip({
  texto,
  children,
  lado = 'arriba',
  abrirAlPulsar = false,
}: TooltipProps) {
  const id = useId()
  const punteroGrueso = usePunteroGrueso()
  const [visible, setVisible] = useState(false)
  const [posicion, setPosicion] = useState<{
    top: number
    left: number
    lado: Lado
  } | null>(null)

  /**
   * Cuándo fue la última pulsación de puntero sobre el control (reloj de
   * pared), de CUALQUIER tipo: dedo, mouse o lápiz.
   *
   * `(pointer: coarse)` no basta: en un portátil táctil da «fine», y en modo
   * «sitio de escritorio» del navegador el toque puede llegar reportado como
   * `pointerType: 'mouse'`. Por eso la ayuda de un icono NO se abre con
   * `pointerenter` en un aparato de dedo — ahí no existe el hover— y además
   * se descarta cualquier `pointerenter`/`focus` que llegue pegado a un
   * `pointerdown`: es el evento de compatibilidad que el navegador
   * sintetiza tras el tap, o el foco programático que un modal mueve a su
   * primera X al abrirse — medido por usuarios: «al dar Ver detalle se abre
   * el tooltip de Cerrar». No es una intención de leer la ayuda.
   *
   * El foco de verdad (Tab) llega sin puntero reciente y sí abre; para eso
   * está también el `?` de `AyudaContextual`, que responde al toque porque
   * para eso está.
   */
  const ultimoPunteroRef = useRef(0)
  // eslint-disable-next-line react-hooks/purity -- solo corre dentro de manejadores de eventos
  const punteroReciente = () => Date.now() - ultimoPunteroRef.current < 900

  const ocultar = useCallback(() => {
    setVisible(false)
  }, [])

  /**
   * Se mide el ancla en el momento de mostrar, no antes: la tarjeta puede
   * haberse movido con un scroll y una posición guardada quedaría desfasada.
   */
  const mostrar = useCallback((ancla: HTMLElement | null) => {
    if (!ancla || !texto) return

    const caja = ancla.getBoundingClientRect()
    const cabeArriba = caja.top > 56
    const ladoFinal: Lado = lado === 'arriba' && cabeArriba ? 'arriba' : 'abajo'

    setPosicion({
      top: ladoFinal === 'arriba' ? caja.top - 8 : caja.bottom + 8,
      left: caja.left + caja.width / 2,
      lado: ladoFinal,
    })
    setVisible(true)
  }, [lado, texto])

  // Cerrar con Escape y al hacer scroll: un tooltip anclado a una posición
  // vieja queda flotando en medio de la nada.
  useEffect(() => {
    if (!visible) return
    const alPulsar = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') ocultar()
    }
    window.addEventListener('keydown', alPulsar)
    window.addEventListener('scroll', ocultar, true)
    window.addEventListener('resize', ocultar)
    return () => {
      window.removeEventListener('keydown', alPulsar)
      window.removeEventListener('scroll', ocultar, true)
      window.removeEventListener('resize', ocultar)
    }
  }, [visible, ocultar])

  // Sin texto no hay nada que explicar: se devuelve el control tal cual.
  if (!texto || !isValidElement(children)) return children ?? null

  /**
   * El manejador que el control ya tuviera, leido en el momento de disparar.
   *
   * No se lee `children.props` durante el render a proposito: en React 19 las
   * props incluyen `ref`, y tocarlas ahi hace saltar la regla de los hooks.
   */
  const propio = <E,>(nombre: string) =>
    (children.props as Record<string, unknown> | undefined)?.[nombre] as
      | ((evento: E) => void)
      | undefined

  // La regla marca cualquier `cloneElement` con props durante el render por
  // si toca una `ref`. Aqui no toca ninguna: los manejadores solo leen refs
  // dentro de callbacks y las props del hijo se leen al disparar el evento.
  // La alternativa -envolver el control en un <span>- si romperia la
  // maquetacion de los botones con `flex-1` o `w-full`, que hay unos
  // cuantos, asi que clonar es lo correcto aqui.
  const propsDelAncla = (abrirAlPulsar
      ? {
          'aria-describedby': visible ? id : undefined,
          'aria-expanded': visible,
          onClick: (evento: React.MouseEvent<HTMLElement>) => {
            propio<React.MouseEvent>('onClick')?.(evento)
            if (visible) ocultar()
            else mostrar(evento.currentTarget)
          },
          // El foco no la abre aqui: con el clic ya abierta, enfocar volveria
          // a abrirla y el segundo clic la cerraria y la abriria de nuevo.
          onBlur: (evento: React.FocusEvent) => {
            propio<React.FocusEvent>('onBlur')?.(evento)
            if (!punteroGrueso) ocultar()
          },
        }
      : {
          'aria-describedby': visible ? id : undefined,
          /*
           * La ayuda solo se abre con puntero que NO sea el dedo.
           *
           * `pointerenter` llega para mouse, lápiz y también para el toque —
           * por eso se mira `pointerType`, no el evento. Y ya no se escuchan
           * `mouseenter`/`touchstart` de compatibilidad: el navegador los
           * sintetiza tras cada tap y en un portátil táctil —donde
           * `(pointer: coarse)` no aplica— abrían la hoja de ayuda encima de
           * la acción que el mismo toque acababa de ejecutar. Medido por
           * usuarios: «el botón no hace nada, solo abre el tooltip».
           *
           * `pointerdown` deja constancia del tipo de puntero para el `focus`
           * que sigue a un toque: ese foco es de compatibilidad, no de
           * teclado, y no debe abrir la ayuda. El foco de verdad (Tab) llega
           * sin `pointerdown` previo y sí la abre.
           */
          onPointerDown: (evento: React.PointerEvent<HTMLElement>) => {
            propio<React.PointerEvent>('onPointerDown')?.(evento)
            // eslint-disable-next-line react-hooks/purity -- manejador de evento
            ultimoPunteroRef.current = Date.now()
          },
          onPointerEnter: (evento: React.PointerEvent<HTMLElement>) => {
            propio<React.PointerEvent>('onPointerEnter')?.(evento)
            // En un aparato de dedo no hay hover de verdad: cualquier
            // pointerenter aqui —aunque llegue reportado como 'mouse' en
            // modo escritorio— es ruido del toque, no una lectura de ayuda.
            if (punteroGrueso) return
            if (evento.pointerType === 'touch' || punteroReciente()) return
            mostrar(evento.currentTarget)
          },
          onPointerLeave: (evento: React.PointerEvent) => {
            propio<React.PointerEvent>('onPointerLeave')?.(evento)
            ocultar()
          },
          onFocus: (evento: React.FocusEvent<HTMLElement>) => {
            propio<React.FocusEvent>('onFocus')?.(evento)
            // El foco que llega pegado a una pulsación es el de
            // compatibilidad del tap o el programático del modal que abre:
            // no abre la ayuda.
            if (punteroReciente()) return
            mostrar(evento.currentTarget)
          },
          onBlur: (evento: React.FocusEvent) => {
            propio<React.FocusEvent>('onBlur')?.(evento)
            ocultar()
          },
      }) as Record<string, unknown>

  /*
   * Un control DESHABILITADO no dispara eventos de ratón.
   *
   * Medido en el navegador sobre el botón «Archivar» de un super
   * administrador, que va deshabilitado: al pasar el ratón salían CERO
   * tooltips. O sea que la ayuda desaparecía exactamente donde más falta
   * hace, porque el texto de un control apagado casi siempre explica POR QUÉ
   * lo está: «Domingo no laborable», «Solo puedes importar cuando la
   * validación no tenga errores», «Escribe el precio total para agregarla».
   *
   * El `title` del navegador sí salía —lo pinta el navegador, no el JS—, así
   * que al cambiarlos por este componente se perdió la explicación. Esto lo
   * devuelve: cuando el hijo está deshabilitado, y SOLO entonces, los
   * eventos se escuchan en una envoltura, que sí los recibe.
   *
   * Se envuelve solo en ese caso a propósito. Envolver siempre rompería la
   * maquetación de los botones con `flex-1` o `w-full`, que es la razón por
   * la que este componente clona en vez de envolver; un control apagado rara
   * vez es uno de esos, y la envoltura hereda el ancho por si acaso.
   */
  const hijoDeshabilitado = Boolean(
    (children.props as { disabled?: boolean })?.disabled,
  )

   
  const conAncla = hijoDeshabilitado ? (
    <span
      className="inline-flex w-[inherit] max-w-full"
      onPointerDown={(evento) => {
        ultimoPunteroRef.current = Date.now()
      }}
      onPointerEnter={(evento) => {
        // Mismo criterio que el control habilitado: en aparato de dedo no
        // hay hover, y el pointerenter sintetizado tras el toque no abre.
        if (punteroGrueso) return
        if (evento.pointerType === 'touch' || punteroReciente()) return
        mostrar(evento.currentTarget)
      }}
      onPointerLeave={ocultar}
    >
      {cloneElement(children, {
        'aria-describedby': visible ? id : undefined,
      } as Record<string, unknown>)}
    </span>
  ) : (
    // eslint-disable-next-line react-hooks/refs
    cloneElement(children, propsDelAncla)
  )

  // En el teléfono la explicación sale como hoja desde abajo. Se mira
  // `punteroGrueso` y no el tamaño: lo que decide es con qué se señala.
  if (visible && punteroGrueso) {
    return (
      <>
        {conAncla}
        <Portal>
          {/* El fondo cierra al tocarlo, que es lo que cualquiera intenta
              primero. Sin esto, en el móvil la ayuda se quedaba abierta: se
              cerraba con Escape —que no existe en un teléfono— o haciendo
              scroll. */}
          <div
            style={{ zIndex: TOOLTIP_Z_INDEX }}
            className="fixed inset-0 flex items-end justify-center bg-slate-900/30 md:backdrop-blur-sm animate-in fade-in duration-150 motion-reduce:animate-none"
            onClick={ocultar}
          >
            {/*
              * La hoja va en blanco, como el resto del sistema.
              *
              * Era `bg-slate-900/95` con texto blanco: un panel oscuro en una
              * aplicación que no tiene ni una superficie oscura. Al abrirse
              * desde abajo en el teléfono ocupa media pantalla, así que la
              * diferencia no es un detalle.
              */}
            <div
              id={id}
              role="tooltip"
              className="w-full rounded-t-2xl border-t border-slate-200 bg-white px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm font-medium leading-relaxed text-slate-700 shadow-[0_-8px_30px_rgb(0,0,0,0.12)] animate-in slide-in-from-bottom duration-200 ease-out motion-reduce:animate-none"
            >
              <div
                className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200"
                aria-hidden="true"
              />
              {texto}
            </div>
          </div>
        </Portal>
      </>
    )
  }

  return (
    <>
      {conAncla}
      {visible && posicion ? (
        <Portal>
          <div
            id={id}
            role="tooltip"
            style={{
              position: 'fixed',
              top: posicion.top,
              left: posicion.left,
              transform:
                posicion.lado === 'arriba'
                  ? 'translate(-50%, -100%)'
                  : 'translate(-50%, 0)',
              zIndex: TOOLTIP_Z_INDEX,
            }}
            // Blanco con borde, como las tarjetas y los modales. El fondo
            // oscuro de antes era la única superficie negra del sistema.
            className="pointer-events-none max-w-[16rem] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium leading-snug text-slate-700 shadow-[0_8px_30px_rgb(0,0,0,0.12)] animate-in fade-in zoom-in-95 duration-150 motion-reduce:animate-none"
          >
            {texto}
          </div>
        </Portal>
      ) : null}
    </>
  )
}
