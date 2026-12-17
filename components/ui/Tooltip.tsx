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

/** Milisegundos de pulsación para que cuente como «toque largo». */
const ESPERA_TOQUE_LARGO = 400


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

  const temporizadorRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /**
   * Si la ayuda se abrió con toque largo, el `click` que llega al soltar el
   * dedo no debe ejecutar la acción del botón: quien mantuvo el dedo para leer
   * «Cerrar» no pidió cerrar. Se consume una sola vez y se limpia al ocultar.
   */
  const tragarClicRef = useRef(false)

  const limpiarTemporizador = useCallback(() => {
    if (temporizadorRef.current) {
      clearTimeout(temporizadorRef.current)
      temporizadorRef.current = null
    }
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

  const ocultar = useCallback(() => {
    limpiarTemporizador()
    tragarClicRef.current = false
    setVisible(false)
  }, [limpiarTemporizador])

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

  useEffect(() => limpiarTemporizador, [limpiarTemporizador])

  /** Toque largo: se guarda el elemento porque el evento se recicla. */
  const iniciarToqueLargo = useCallback(
    (ancla: HTMLElement) => {
      limpiarTemporizador()
      temporizadorRef.current = setTimeout(() => {
        tragarClicRef.current = true
        mostrar(ancla)
      }, ESPERA_TOQUE_LARGO)
    },
    [limpiarTemporizador, mostrar],
  )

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
  // si toca una `ref`. Aqui no toca ninguna: `temporizadorRef` solo se usa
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
          onMouseEnter: (evento: React.MouseEvent<HTMLElement>) => {
            propio<React.MouseEvent>('onMouseEnter')?.(evento)
            // En táctil el navegador sintetiza mouseenter al tocar: sin este
            // freno, un simple tap abría la hoja de ayuda ENCIMA del modal
            // que el mismo toque acababa de abrir. En dedo solo cuenta el
            // toque largo de `onTouchStart`.
            if (!punteroGrueso) mostrar(evento.currentTarget)
          },
          onMouseLeave: (evento: React.MouseEvent) => {
            propio<React.MouseEvent>('onMouseLeave')?.(evento)
            ocultar()
          },
          onFocus: (evento: React.FocusEvent<HTMLElement>) => {
            propio<React.FocusEvent>('onFocus')?.(evento)
            // En táctil el foco llega con el toque, no con el teclado: si la
            // ayuda se abriera aquí, un simple tap mostraría la hoja encima
            // del modal que el mismo toque acaba de abrir.
            if (!punteroGrueso) mostrar(evento.currentTarget)
          },
          onBlur: (evento: React.FocusEvent) => {
            propio<React.FocusEvent>('onBlur')?.(evento)
            ocultar()
          },
          /*
           * En táctil NO hay tooltip automático.
           *
           * Antes un toque largo de 400 ms abría la hoja de ayuda y el `click`
           * que lo soltaba se tragaba (`tragarClicRef`): en la práctica, en un
           * teléfono cualquiera apoya el dedo un instante de más —o el botón
           * tarda en responder— y «el botón no hace nada, solo abre el
           * tooltip». Medido por usuarios: hasta el botón de cerrar del modal
           * parecía muerto. La ayuda de un icono en el móvil ya tiene su
           * sitio: el `aria-label` para el lector de pantalla y el `?` de
           * `AyudaContextual`/`abrirAlPulsar`, que sí responde al toque porque
           * para eso está.
           *
           * Sin estos manejadores el `onClick` original del control queda
           * intacto (cloneElement solo pisa las props que se le pasan), así
           * que el botón ejecuta su acción al primer toque, siempre.
           */
          ...(punteroGrueso
            ? {}
            : {
                onTouchStart: (evento: React.TouchEvent<HTMLElement>) => {
                  propio<React.TouchEvent>('onTouchStart')?.(evento)
                  iniciarToqueLargo(evento.currentTarget)
                },
                onTouchEnd: (evento: React.TouchEvent) => {
                  propio<React.TouchEvent>('onTouchEnd')?.(evento)
                  limpiarTemporizador()
                },
                onTouchCancel: ocultar,
                onClick: (evento: React.MouseEvent<HTMLElement>) => {
                  if (tragarClicRef.current) {
                    tragarClicRef.current = false
                    evento.preventDefault()
                    return
                  }
                  propio<React.MouseEvent>('onClick')?.(evento)
                },
              }),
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
      onMouseEnter={(evento) => {
        if (!punteroGrueso) mostrar(evento.currentTarget)
      }}
      onMouseLeave={ocultar}
      {...(punteroGrueso
        ? {}
        : {
            onTouchStart: (evento: React.TouchEvent) =>
              iniciarToqueLargo(evento.currentTarget as HTMLElement),
            onTouchEnd: limpiarTemporizador,
            onTouchCancel: ocultar,
          })}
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
            className="fixed inset-0 flex items-end justify-center bg-slate-900/30 backdrop-blur-sm animate-in fade-in duration-150 motion-reduce:animate-none"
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
