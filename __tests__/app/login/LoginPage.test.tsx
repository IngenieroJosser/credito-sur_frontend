import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import LoginPage from '@/app/login/page'
import { apiClient } from '@/lib/api/apiClient'

jest.mock('@/lib/api/apiClient', () => ({
  apiClient: { post: jest.fn() },
}))

const postMock = apiClient.post as jest.Mock

// 1. Mock de next/navigation
// Necesitamos mockear useRouter para evitar error fuera de Next.js context
const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockRefresh = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: mockRefresh,
  }),
  useSearchParams: () => new URLSearchParams(),
}))

// 2. Mock de next/image
// Next/Image es complejo de testear, lo reemplazamos por un img normal
jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: React.ComponentProps<'img'> & {
    fill?: boolean
    priority?: boolean
  }) => {
    // Filtramos props exclusivas de Next/Image que React lanza warning en <img>
    const { fill, priority, ...rest } = props
    return <img {...rest} alt={props.alt} />
  },
}))

// 3. Mock de lucide-react (Iconos)
jest.mock('lucide-react', () => ({
  Eye: () => <div data-testid="icon-eye" />,
  EyeOff: () => <div data-testid="icon-eye-off" />,
  Lock: () => <div data-testid="icon-lock" />,
  User: () => <div data-testid="icon-user" />,
  ChevronRight: () => <div data-testid="icon-chevron" />,
}))

// 4. La sesion ya no se establece con una Server Action sino con POST
// /api/sesion, asi que basta con el mock de fetch de mas abajo.

describe('LoginPage', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    }) as jest.Mock
    
    // Mock de localStorage
    const localStorageMock = (function() {
      let store: Record<string, string> = {}
      return {
        getItem: jest.fn((key: string) => store[key] || null),
        setItem: jest.fn((key: string, value: string) => {
          store[key] = value.toString()
        }),
        removeItem: jest.fn((key: string) => {
          delete store[key]
        }),
        clear: jest.fn(() => {
          store = {}
        }),
      }
    })()
    
    Object.defineProperty(window, 'localStorage', {
      value: localStorageMock,
    })
  })

  it('debería renderizar el formulario de login correctamente', () => {
    render(<LoginPage />)
    
    // Verificar elementos principales.
    // El campo pedia "Nombre de usuario" hasta que e6f4567 permitio entrar
    // tambien con el correo y lo renombro a "Usuario o correo".
    expect(screen.getByPlaceholderText(/Usuario o correo/i)).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Contraseña/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Acceder al Panel/i })).toBeInTheDocument()
    // El título está dividido en spans, usamos heading role que los concatena
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('CrediSur')
  })

  it('debería mostrar error si se intenta enviar formulario vacío', async () => {
    render(<LoginPage />)
    
    // Buscamos el botón
    const submitButton = screen.getByRole('button', { name: /Acceder al Panel/i })
    fireEvent.click(submitButton)
    
    // Esperamos a que aparezca el error
    // El error aparece en dos lugares: en el Toast (fixed) y abajo del botón
    // Buscamos cualquiera de los dos. getAllByText devuelve array, getByText falla si hay varios.
    await waitFor(() => {
      const errorMessages = screen.getAllByText('Credenciales requeridas')
      expect(errorMessages.length).toBeGreaterThan(0)
    })
  })

  it('debería permitir escribir usuario y contraseña', () => {
    render(<LoginPage />)
    
    const userInput = screen.getByPlaceholderText(/Usuario o correo/i)
    const passwordInput = screen.getByPlaceholderText(/Contraseña/i)
    
    fireEvent.change(userInput, { target: { value: 'admin' } })
    fireEvent.change(passwordInput, { target: { value: 'password123' } })
    
    expect(userInput).toHaveValue('admin')
    expect(passwordInput).toHaveValue('password123')
  })

  // Nota: Probar la integración real con el server action mockeado es complejo
  // debido al import dinámico dentro de la función.
  // Para esta prueba unitaria nos centramos en la UI y validaciones.
})

// ── Login con datos móviles inestables ──────────────────────────────────────
// La petición puede caer a mitad varias veces seguidas: el login reintenta
// hasta 3 veces antes de rendirse, y si la sesión offline guardada ya expiró
// el mensaje debe decir que el servidor no respondió — no «conéctate a
// internet», porque los datos móviles sí son internet.
describe('LoginPage — reintentos y sesión offline', () => {
  const jwtConExp = (exp: number) => `x.${btoa(JSON.stringify({ exp }))}.y`

  const sembrarSesionOffline = (token: string) => {
    window.localStorage.setItem('offline_session_cache', JSON.stringify({
      token,
      user: { id: 'u1', nombres: 'Super', apellidos: 'Admin', rol: 'SUPER_ADMINISTRADOR' },
      cachedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(),
    }))
  }

  const enviarLogin = () => {
    fireEvent.change(screen.getByPlaceholderText(/Usuario o correo/i), { target: { value: 'superadmin@creditosur.com' } })
    fireEvent.change(screen.getByPlaceholderText(/Contraseña/i), { target: { value: 'Clave123!' } })
    fireEvent.click(screen.getByRole('button', { name: /Acceder al Panel/i }))
  }

  beforeEach(() => {
    postMock.mockReset()
  })

  it('reintenta el login hasta 3 veces ante error de red y entra cuando el servidor responde', async () => {
    jest.setTimeout(30000)
    postMock
      .mockRejectedValueOnce({ statusCode: 0, message: 'Network Error' })
      .mockRejectedValueOnce({ statusCode: 0, message: 'Network Error' })
      .mockResolvedValueOnce({
        data: {
          access_token: 'tok-ok',
          usuario: { id: 'u1', nombres: 'Super', apellidos: 'Admin', rol: 'SUPER_ADMINISTRADOR', rutaDefault: '/admin' },
        },
      })

    render(<LoginPage />)
    enviarLogin()

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(3), { timeout: 15000 })
    await waitFor(() => {
      expect(localStorage.setItem).toHaveBeenCalledWith('token', 'tok-ok')
    }, { timeout: 5000 })
  }, 30000)

  it('con sesión offline expirada y servidor caído avisa que no pudo conectar, no «sin internet»', async () => {
    jest.setTimeout(30000)
    sembrarSesionOffline(jwtConExp(Math.floor(Date.now() / 1000) - 3600))
    postMock.mockRejectedValue({ statusCode: 0, message: 'Network Error' })

    render(<LoginPage />)
    enviarLogin()

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(3), { timeout: 15000 })
    await waitFor(() => {
      expect(screen.getAllByText(/No pudimos conectar con el servidor/i).length).toBeGreaterThan(0)
    }, { timeout: 10000 })
    expect(screen.queryByText(/Conéctate a internet para iniciar sesión/i)).not.toBeInTheDocument()
  }, 30000)

  it('con sesión offline vigente y servidor caído entra en modo sin conexión', async () => {
    jest.setTimeout(30000)
    sembrarSesionOffline(jwtConExp(Math.floor(Date.now() / 1000) + 8 * 3600))
    postMock.mockRejectedValue({ statusCode: 0, message: 'Network Error' })

    render(<LoginPage />)
    enviarLogin()

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(3), { timeout: 15000 })
    await waitFor(() => {
      expect(screen.getAllByText('Modo sin conexión').length).toBeGreaterThan(0)
    }, { timeout: 10000 })
  }, 30000)
})
