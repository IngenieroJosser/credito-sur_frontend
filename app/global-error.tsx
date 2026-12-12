'use client'

import { useEffect } from 'react'
import { logger } from '@/lib/logger'

/**
 * Límite de error raíz: cubre un fallo en el layout global, donde el
 * boundary de segmento ya no alcanza. Debe incluir <html> y <body>.
 * Sin estilos de la app (pueden ser justo lo que falló): HTML mínimo.
 */
export default function GlobalError({
  error,
  reset,
}: Readonly<{
  error: Error & { digest?: string }
  reset: () => void
}>) {
  useEffect(() => {
    logger.error('Error global de renderizado', { digest: error.digest })
  }, [error])

  return (
    <html lang="es">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'system-ui, sans-serif',
          background: '#f8fafc',
          color: '#1e293b',
        }}
      >
        <div style={{ maxWidth: '28rem', textAlign: 'center', padding: '0 1.5rem' }}>
          <h1 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '0.75rem' }}>
            No se pudo cargar la aplicación
          </h1>
          <p style={{ fontSize: '0.875rem', lineHeight: 1.6, color: '#64748b', marginBottom: '1.5rem' }}>
            Ocurrió un problema inesperado. Inténtalo nuevamente; si el
            problema persiste, comuníquese con el administrador.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              padding: '0.625rem 1.25rem',
              borderRadius: '0.75rem',
              border: 'none',
              background: '#0f766e',
              color: '#fff',
              fontSize: '0.875rem',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Intentar de nuevo
          </button>
        </div>
      </body>
    </html>
  )
}
