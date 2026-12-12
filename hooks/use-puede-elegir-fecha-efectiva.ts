import { useEffect, useState } from 'react'

import { puedeElegirFechaEfectiva } from '@/lib/pagos/fecha-efectiva'

/**
 * ¿Puede quien está usando la pantalla elegir la fecha efectiva?
 *
 * ── Por qué no usa `useAuth` ────────────────────────────────────────────────
 *
 * `useAuth` llama a `useRouter` para echar al login a quien no tenga sesión, y
 * eso arrastra el router de Next a cualquier componente que lo use. Las cinco
 * pruebas de `PagoOficina` cayeron con «invariant expected app router to be
 * mounted» en cuanto el formulario de cobro empezó a leer el rol. Un modal de
 * cobro no tiene por qué saber de rutas; solo necesita el rol.
 *
 * ── Por qué en un efecto y no en el render ──────────────────────────────────
 *
 * `localStorage` no existe en el servidor. Leerlo durante el render daría un
 * HTML distinto del que produce el navegador y rompería la hidratación —ya
 * pasó con una guarda de `navigator`, que en Node existe y devolvía el valor
 * contrario—. Así que arranca en `false` y el campo aparece al montar: para
 * quien no puede fecharlo no aparece nunca, que es lo que se quiere.
 */
export function usePuedeElegirFechaEfectiva(): boolean {
  const [puede, setPuede] = useState(false)

  useEffect(() => {
    const leer = () => {
      try {
        const guardado = window.localStorage.getItem('user')
        const rol = guardado ? JSON.parse(guardado)?.rol : null
        setPuede(puedeElegirFechaEfectiva(rol))
      } catch {
        setPuede(false)
      }
    }
    leer()
    window.addEventListener('userUpdated', leer)
    return () => window.removeEventListener('userUpdated', leer)
  }, [])

  return puede
}
