'use client'

import type { ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, X } from 'lucide-react'

export interface FabAction {
  label: string
  icon: ReactNode
  onClick: () => void
  color?: 'primary' | 'orange' | 'emerald' | 'rose' | 'blue'
}

interface FloatingActionMenuProps {
  actions: FabAction[]
}

const colorMap = {
  primary: 'bg-sky-50 text-primary',
  orange: 'bg-orange-50 text-precaucion',
  emerald: 'bg-emerald-50 text-aprobar',
  rose: 'bg-rose-50 text-critica',
  blue: 'bg-blue-50 text-accion',
}

export default function FloatingActionMenu({ actions }: FloatingActionMenuProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const botonRef = useRef<HTMLButtonElement | null>(null)
  const menuId = useId()

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!isOpen) return

    panelRef.current?.querySelector('button')?.focus()

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      setIsOpen(false)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false)
        botonRef.current?.focus()
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('touchstart', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('touchstart', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  if (!mounted) return null

  return createPortal(
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-[59] bg-slate-950/[0.08]"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      <div
        ref={menuRef}
        className="fixed right-4 z-[60] flex flex-col items-end gap-4 bottom-[calc(7rem+env(safe-area-inset-bottom))] sm:right-6 lg:bottom-[calc(1.5rem+env(safe-area-inset-bottom))] pointer-events-none"
      >
        <div
          id={menuId}
          ref={panelRef}
          inert={!isOpen}
          className={`relative flex max-h-[calc(100dvh-8.5rem)] flex-col overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-xl transition-all duration-200 motion-reduce:transition-none ${
            isOpen
              ? 'translate-y-0 scale-100 opacity-100 pointer-events-auto'
              : 'translate-y-4 scale-95 opacity-0 pointer-events-none'
          }`}
        >

          <div className="relative z-10 flex flex-col gap-3">
            {actions.map((action, index) => {
              const colors = colorMap[action.color || 'primary']

              return (
                <button
                  type="button"
                  key={`${action.label}-${index}`}
                  data-fab-action={action.label}
                  onClick={() => {
                    setIsOpen(false)
                    action.onClick()
                  }}
                  className="flex w-60 max-w-[calc(100vw-4rem)] items-center justify-between gap-3 rounded-xl px-3 py-1 text-left hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-accion"
                >
                  <span
                    className="text-sm font-semibold text-slate-800"
                  >
                    {action.label}
                  </span>

                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${colors}`}
                  >
                    {action.icon}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <button
          type="button"
          ref={botonRef}
          onClick={() => setIsOpen((prev) => !prev)}
          className={`relative overflow-hidden rounded-full border border-white/20 p-4 text-white shadow-[0_18px_45px_rgba(8,85,127,0.38)] transition-all duration-300 active:scale-95 pointer-events-auto ${
            isOpen
              ? 'bg-accion-fuerte'
              : 'bg-accion hover:scale-105 hover:bg-accion-fuerte'
          }`}
          aria-label={isOpen ? 'Cerrar acciones' : 'Abrir acciones'}
          aria-expanded={isOpen}
          aria-controls={menuId}
        >
          <span className="pointer-events-none absolute inset-x-2 top-0 h-px bg-gradient-to-r from-transparent via-white/80 to-transparent" />
          <span className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-transparent" />

          <span className="relative z-10 block">
            {isOpen ? <X className="h-6 w-6" /> : <Plus className="h-6 w-6" />}
          </span>
        </button>
      </div>
    </>,
    document.body,
  )
}
