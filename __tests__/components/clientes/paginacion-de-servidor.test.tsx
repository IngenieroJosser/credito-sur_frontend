import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ClientesFeature from '@/components/clientes/ClientesFeature'
import { clientesService } from '@/services/clientes-service'
import { offlineStore } from '@/lib/offline/offlineDb'

jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({
    can: () => true,
    canForPath: () => true,
    rol: 'ADMIN',
  }),
}))

jest.mock('@/components/providers/NotificationProvider', () => ({
  useNotification: () => ({ showNotification: jest.fn() }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: jest.fn(),
}))

jest.mock('@/hooks/usePageFocusRefresh', () => ({
  usePageFocusRefresh: jest.fn(),
}))

jest.mock('@/lib/offline/offlineDb', () => ({
  offlineStore: {
    getAll: jest.fn(),
    saveMany: jest.fn(),
    count: jest.fn(),
    getSyncMeta: jest.fn(),
  },
}))

jest.mock('@/services/clientes-service', () => ({
  clientesService: {
    obtenerConEstadisticas: jest.fn(),
    eliminarCliente: jest.fn(),
  },
}))

jest.mock('@/services/export-service', () => ({
  exportService: { exportClientes: jest.fn() },
}))

// Los hijos visuales no son el objeto de esta prueba: se reemplazan por
// controles mínimos que conservan las props que usa el listado.
jest.mock('@/components/ui/Buscador', () => ({
  __esModule: true,
  default: ({ etiqueta, valor, cambiar }: any) => (
    <input
      aria-label={etiqueta}
      value={valor}
      onChange={(e) => cambiar(e.target.value)}
    />
  ),
}))

jest.mock('@/components/filtros/BarraDeFiltros', () => ({
  __esModule: true,
  default: ({ buscador, children }: any) => (
    <div>
      {buscador}
      {children}
    </div>
  ),
}))

jest.mock('@/components/filtros/GrupoDeFiltros', () => ({
  __esModule: true,
  default: ({ nombre, valor, onChange, opciones }: any) => (
    <select
      aria-label={nombre}
      value={valor}
      onChange={(e) => onChange(e.target.value)}
    >
      {opciones.map((o: { id: string; label: string }) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}))

jest.mock('@/components/filtros/FiltroRuta', () => ({
  __esModule: true,
  default: ({ selectedRutaId, onRutaChange }: any) => (
    <select
      aria-label="Ruta"
      value={selectedRutaId ?? ''}
      onChange={(e) => onRutaChange(e.target.value || null)}
    >
      <option value="">Todas</option>
      <option value="ruta-1">Ruta 1</option>
    </select>
  ),
}))

jest.mock('@/components/ui/Tooltip', () => ({
  __esModule: true,
  default: ({ children }: any) => <>{children}</>,
}))

jest.mock('@/components/ui/MenuAcciones', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('@/components/ui/Insignia', () => ({
  __esModule: true,
  default: ({ children }: any) => <>{children}</>,
}))

jest.mock('@/components/ui/ExportButton', () => ({
  __esModule: true,
  ExportButton: () => null,
}))

jest.mock('@/components/ui/Modal', () => ({
  __esModule: true,
  Modal: () => null,
}))

jest.mock('@/components/clientes/NuevoClienteModal', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('@/components/cliente/ClientePortalModal', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('@/components/cobranza/PagoOficina', () => ({
  __esModule: true,
  PagoOficinaModal: () => null,
}))

const cliente = (id: number, estadoAprobacion = 'APROBADO') => ({
  id: `cliente-${id}`,
  codigo: `C-${id}`,
  dni: `100000${id}`,
  nombres: `Cliente ${id}`,
  apellidos: 'Prueba',
  telefono: '3001234567',
  correo: null,
  direccion: null,
  nivelRiesgo: 'VERDE',
  estadoAprobacion,
  montoTotal: 100000,
  montoMora: 0,
  diasMora: 0,
  ultimaVisita: null,
  rutaId: 'ruta-1',
  prestamosActivos: 1,
})

const respuesta = (pagina: number, clientes: any[], total = 143) => ({
  clientes,
  estadisticas: {
    total,
    buenComportamiento: 0,
    enRiesgo: 0,
    scorePromedio: 0,
    sinMora: total,
    riesgoMedio: 0,
    altoRiesgo: 0,
  },
  paginacion: {
    total,
    pagina,
    limite: 8,
    totalPaginas: Math.max(1, Math.ceil(total / 8)),
  },
})

const obtener = clientesService.obtenerConEstadisticas as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  ;(offlineStore.getAll as jest.Mock).mockResolvedValue([])
  ;(offlineStore.saveMany as jest.Mock).mockResolvedValue(undefined)
  ;(offlineStore.count as jest.Mock).mockResolvedValue(0)
  ;(offlineStore.getSyncMeta as jest.Mock).mockResolvedValue(null)
})

describe('listado de clientes paginado en el servidor', () => {
  it('pide la primera página de 8 y navega con la página siguiente', async () => {
    obtener
      .mockResolvedValueOnce(
        respuesta(1, Array.from({ length: 8 }, (_, i) => cliente(i + 1))),
      )
      .mockResolvedValueOnce(
        respuesta(2, Array.from({ length: 8 }, (_, i) => cliente(i + 9))),
      )

    render(<ClientesFeature initialClientes={[]} />)

    await waitFor(() => {
      expect(obtener).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, limit: 8 }),
      )
    })
    await waitFor(() => {
      expect(
        screen.getAllByText('Mostrando 8 de 143 resultados').length,
      ).toBeGreaterThan(0)
    })

    fireEvent.click(screen.getAllByRole('button', { name: /Siguiente/i })[0])

    await waitFor(() => {
      expect(obtener).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, limit: 8 }),
      )
    })
  })

  it('el filtro Pendientes viaja al backend y vuelve a la página 1', async () => {
    obtener.mockImplementation((filtros: { page?: number }) =>
      Promise.resolve(
        respuesta(
          filtros?.page ?? 1,
          Array.from({ length: 8 }, (_, i) => cliente(i + 1, 'PENDIENTE')),
          8,
        ),
      ),
    )

    render(<ClientesFeature initialClientes={[]} />)

    await waitFor(() => expect(obtener).toHaveBeenCalled())

    fireEvent.change(screen.getByLabelText('Estado'), {
      target: { value: 'PENDIENTE' },
    })

    await waitFor(
      () => {
        expect(obtener).toHaveBeenLastCalledWith(
          expect.objectContaining({
            estadoAprobacion: 'PENDIENTE',
            page: 1,
            limit: 8,
          }),
        )
      },
      { timeout: 1500 },
    )
  })

  it('sin conexión pagina la copia local y no inventa un total del servidor', async () => {
    const cache = Array.from({ length: 10 }, (_, i) => cliente(i + 1))
    obtener.mockRejectedValue(new Error('sin red'))
    ;(offlineStore.getAll as jest.Mock).mockResolvedValue(cache)

    render(<ClientesFeature initialClientes={[]} />)

    await waitFor(() => {
      expect(
        screen.getAllByText('Mostrando 8 de 10 resultados').length,
      ).toBeGreaterThan(0)
    })

    fireEvent.click(screen.getAllByRole('button', { name: /Siguiente/i })[0])

    await waitFor(() => {
      expect(
        screen.getAllByText('Mostrando 2 de 10 resultados').length,
      ).toBeGreaterThan(0)
    })
  })
})
