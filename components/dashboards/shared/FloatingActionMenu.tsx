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
  orange: 'bg-orange-50 text-orange-700',
  emerald: 'bg-emerald-50 text-emerald-700',
  rose: 'bg-rose-50 text-rose-700',
  blue: 'bg-blue-50 text-blue-700',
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
          className="fixed inset-0 capa-modal bg-slate-950/10"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      <div
        ref={menuRef}
        className="fixed right-4 z-[60] flex flex-col items-end gap-4 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] sm:right-6 pointer-events-none"
      >
        <div
          ref={panelRef}
          id={menuId}
          inert={!isOpen}
          className={`relative flex max-h-[calc(100dvh-8.5rem)] w-64 max-w-[calc(100vw-2rem)] flex-col gap-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-xl transition duration-200 ease-out motion-reduce:transition-none ${
            isOpen
              ? 'translate-y-0 scale-100 opacity-100 pointer-events-auto'
              : 'translate-y-4 scale-95 opacity-0 pointer-events-none'
          }`}
        >
          {actions.map((action, index) => (
                <button
                  type="button"
                  key={`${action.label}-${index}`}
                  data-fab-action={action.label}
                  onClick={() => {
                    setIsOpen(false)
                    action.onClick()
                  }}
                  className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${colorMap[action.color || 'primary']}`}
                  >
                    {action.icon}
                  </span>
                  <span className="min-w-0 break-words">{action.label}</span>
                </button>
          ))}
        </div>

        <button
          type="button"
          ref={botonRef}
          onClick={() => setIsOpen((prev) => !prev)}
          className="pointer-events-auto grid h-14 w-14 place-items-center rounded-full bg-primary text-white shadow-lg hover:bg-primary-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          aria-label={isOpen ? 'Cerrar acciones' : 'Abrir acciones'}
          aria-expanded={isOpen}
          aria-controls={menuId}
        >
          {isOpen ? <X className="h-6 w-6" aria-hidden="true" /> : <Plus className="h-6 w-6" aria-hidden="true" />}
        </button>
      </div>
    </>,
    document.body,
  )
}
