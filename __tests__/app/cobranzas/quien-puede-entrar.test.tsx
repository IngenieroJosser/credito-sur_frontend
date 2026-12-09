import { render, screen, waitFor } from '@testing-library/react'

/**
 * Quién puede llegar a la pantalla del cobrador.
 *
 * ── Qué se vino a comprobar ─────────────────────────────────────────────────
 *
 * El diagnóstico decía que la protección de `VistaCobrador` «dependía de la
 * navegación y no de una guarda de render»: es decir, que entrando por la URL
 * directamente la pantalla se montaría un instante —con sus peticiones y sus
 * datos— antes de que el `router.replace` se llevara a nadie.
 *
 * Medido aquí, **no es así**. `app/cobranzas/page.tsx` arranca con
 * `authorized === null` y devuelve `null`: el primer render no monta nada. El
 * efecto comprueba el rol y solo pasa a `true` si es `COBRADOR`; para todos
 * los demás se queda en `null` y redirige. `VistaCobrador` no llega a montarse
 * ni un render.
 *
 * Estas pruebas lo dejan fijado por el único sitio donde se nota: si el
 * componente se monta o no. El doble lleva un contador, así que un futuro
 * cambio que lo monte «solo mientras redirige» hace fallar la prueba.
 *
 * ── Lo que esto NO es ───────────────────────────────────────────────────────
 *
 * El frontend no es la autoridad de seguridad y no se duplica ningún control
 * aquí. Los 227 endpoints del backend llevan su `@Roles` con `JwtAuthGuard` +
 * `RolesGuard`; los de `routes.controller.ts` que usa esta pantalla también.
 * Un rol equivocado que forzara el montaje no obtendría datos: lo que esta
 * guarda evita es el ruido y la confusión, no el acceso.
 */

let vecesMontado = 0
jest.mock('@/components/dashboards/VistaCobrador', () => ({
  __esModule: true,
  default: () => {
    vecesMontado += 1
    return <div data-testid="vista-cobrador">pantalla del cobrador</div>
  },
}))

const router = { replace: jest.fn(), push: jest.fn(), prefetch: jest.fn(), back: jest.fn() }
jest.mock('next/navigation', () => ({ useRouter: () => router }))

jest.mock('../../../app/not-found', () => ({
  __esModule: true,
  default: () => <div data-testid="no-encontrada">404</div>,
}))

function montar() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const CobranzasPage = require('@/app/cobranzas/page').default
  return render(<CobranzasPage />)
}

function sesionCon(rol: string) {
  localStorage.setItem('user', JSON.stringify({ id: 'u-1', nombres: 'Quien', rol }))
  localStorage.setItem('token', 'token-de-prueba')
}

describe('/cobranzas: quién puede llegar a la pantalla del cobrador', () => {
  beforeEach(() => {
    localStorage.clear()
    router.replace.mockClear()
    vecesMontado = 0
  })

  it('el COBRADOR entra', async () => {
    sesionCon('COBRADOR')
    montar()

    await waitFor(() => expect(screen.getByTestId('vista-cobrador')).toBeInTheDocument())
    expect(router.replace).not.toHaveBeenCalled()
    expect(vecesMontado).toBeGreaterThan(0)
  })

  /**
   * Los seis roles que no son cobrador, entrando por la URL directa.
   *
   * Lo que se comprueba no es solo que se les redirija: es que la pantalla
   * **no se monta ni una vez**. `vecesMontado` es la aserción que importa.
   */
  it.each([
    ['SUPER_ADMINISTRADOR', '/admin'],
    ['ADMIN', '/admin'],
    ['COORDINADOR', '/coordinador'],
    ['SUPERVISOR', '/supervisor'],
    ['CONTADOR', '/contador/contable'],
    ['PUNTO_DE_VENTA', '/punto-de-venta'],
  ])('%s no monta la pantalla y se va a %s', async (rol, destino) => {
    sesionCon(rol)
    montar()

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(destino))
    expect(vecesMontado).toBe(0)
    expect(screen.queryByTestId('vista-cobrador')).not.toBeInTheDocument()
  })

  it('sin sesión se va al login y no monta nada', async () => {
    montar()

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'))
    expect(vecesMontado).toBe(0)
  })

  it('una sesión ilegible se va al login y no monta nada', async () => {
    localStorage.setItem('user', '{esto no es json')
    montar()

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'))
    expect(vecesMontado).toBe(0)
  })

  it('un rol desconocido se va al login y no monta nada', async () => {
    sesionCon('ROL_INVENTADO')
    montar()

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'))
    expect(vecesMontado).toBe(0)
  })

  it('una sesión sin rol se va al login y no monta nada', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 'u-1' }))
    montar()

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'))
    expect(vecesMontado).toBe(0)
  })

  /**
   * El primer render, antes de que corra ningún efecto.
   *
   * Es el punto exacto del hallazgo: si la pantalla se montara en el render
   * inicial y la guarda llegara después, el administrador vería un instante la
   * vista del cobrador y se dispararían sus peticiones.
   *
   * `render` ya corre los efectos, así que para ver ese instante hay que
   * impedir que corran: con `useEffect` anulado, el documento sale **vacío**
   * incluso para un cobrador legítimo. Eso demuestra que el montaje cuelga del
   * estado que pone la guarda y no del render.
   */
  it('con el efecto anulado no monta nada, ni siquiera para el cobrador', () => {
    sesionCon('COBRADOR')
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require('react')
    const sinEfectos = jest.spyOn(React, 'useEffect').mockImplementation(() => {})
    try {
      const { container } = montar()
      expect(container).toBeEmptyDOMElement()
      expect(vecesMontado).toBe(0)
    } finally {
      sinEfectos.mockRestore()
    }
  })
})
