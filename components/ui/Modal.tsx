'use client';

import React, { useEffect, useState, useRef } from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { MODAL_Z_INDEX } from '@/components/ui/Portal';
import Tooltip from '@/components/ui/Tooltip';
import { useModalDialog } from '@/hooks/use-modal-dialog';
import { cn } from '@/lib/utils';
import {
  BARRA_DE_ARRASTRE,
  CUERPO_HOJA_MODAL,
  FONDO_HOJA_MODAL,
  PANEL_HOJA_MODAL,
} from '@/lib/ui/hoja-modal';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'xxl';
  backdropClosable?: boolean;
  /**
   * Clases del cuerpo del diálogo.
   *
   * Por defecto `p-6`, que es como estaban ya todos los diálogos que usan este
   * componente: pasar esto no cambia a ninguno. Se abre para el contenido que
   * trae su propio desplazamiento y su propio pie (registrar pago en oficina):
   * ahí el cuerpo deja de desplazar (`overflow-hidden`) y pasa a ser una
   * columna que reparte el contenido que se mueve y el pie que se queda fijo.
   */
  bodyClassName?: string;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  backdropClosable = false,
  bodyClassName
}) => {
  const [mounted, setMounted] = useState(false);
  const mouseDownTargetRef = useRef<EventTarget | null>(null);
  // Escape para salir y el foco en el primer campo al abrir: le faltaban al
  // dialogo base, asi que le faltaban a los cuatro modales que lo usan.
  const { contenedorRef, propsDialogo } = useModalDialog<HTMLDivElement>({
    abierto: isOpen,
    onClose,
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  if (!mounted || !isOpen) return null;

  const sizeClasses = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    xxl: 'max-w-6xl'
  };

  return createPortal(
    /* Hoja desde abajo en el móvil y tarjeta centrada en escritorio. Antes
       salía centrado también en el teléfono: los botones quedaban en la mitad
       de la pantalla, lejos del pulgar, y al salir el teclado el panel se
       partía. Las clases viven en `lib/ui/hoja-modal` porque hay 102 diálogos
       escritos a mano que tienen que poder adoptar lo mismo. */
    <div
      className={FONDO_HOJA_MODAL}
      style={{ zIndex: MODAL_Z_INDEX }}
      onMouseDown={backdropClosable ? (e) => { mouseDownTargetRef.current = e.target } : undefined}
      onMouseUp={backdropClosable ? (e) => {
        if (e.target === e.currentTarget && mouseDownTargetRef.current === e.currentTarget) {
          onClose()
        }
        mouseDownTargetRef.current = null
      } : undefined}
    >
      {/* Backdrop: entra con un desvanecido suave */}
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none"
        aria-hidden="true"
      />

      {/* Modal Content: aparece con escala y un leve ascenso, en vez de surgir
          de golpe. Respeta prefers-reduced-motion. */}
      <div
        ref={contenedorRef}
        className={`${PANEL_HOJA_MODAL} ${sizeClasses[size]}`}
        {...propsDialogo}
        onClick={(e) => e.stopPropagation()}
      >
        {/* La barra que indica «esto se cierra hacia abajo». Solo en movil:
            en escritorio no significa nada. */}
        <div className={BARRA_DE_ARRASTRE} aria-hidden="true" />

        {/* Cabecera sobria: titulo oscuro sobre blanco y una linea que lo separa
            del contenido. Antes llevaba el azul de la marca en degradado, que
            chocaba con los demas dialogos escritos a mano (PagoModal,
            EstadoCuentaModal), todos con la misma cabecera clara. */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <h3 className="min-w-0 truncate text-lg font-bold text-slate-900">{title}</h3>
          <Tooltip texto="Cerrar">
            <button
              onClick={onClose}
              aria-label="Cerrar"
              className="shrink-0 rounded-full bg-slate-100 p-2 text-slate-500 transition-colors hover:bg-slate-200 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
            >
              <X className="w-5 h-5" />
            </button>
          </Tooltip>
        </div>

        {/* Body */}
        <div
          role="region"
          aria-label={title}
          tabIndex={0}
          className={cn(CUERPO_HOJA_MODAL, 'focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700', bodyClassName ?? 'p-6')}
        >
          {children}
        </div>

        {/* Pie con los botones.

            `sm:rounded-b-2xl` y no `rounded-b-2xl`: en el móvil el panel está
            pegado al borde inferior, así que redondear el pie deja dos muescas
            de fondo en las esquinas. En escritorio sí va redondeado, porque
            ahí el panel flota. */}
        {footer && (
          <div className="shrink-0 px-6 py-4 bg-slate-50 border-t border-slate-200 sm:rounded-b-2xl flex justify-end gap-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
