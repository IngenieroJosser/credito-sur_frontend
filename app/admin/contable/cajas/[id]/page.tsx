'use client'
import { avisoDeCifraIncompleta } from '@/lib/contable/cifras-completas'
import { formatFechaHumanaBogota } from '@/lib/format-date'
import { formatHoraBogota } from '@/lib/format-date'
import { mensajeDeError } from '@/lib/mensaje-de-error'


import Paginador from '@/components/ui/Paginador'
import { SkeletonDetalle } from '@/components/ui/Skeleton'

import { createPortal } from 'react-dom'
import { use, useCallback, useMemo, useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Wallet, TrendingUp, TrendingDown, Calendar, User, DollarSign, CheckCircle, AlertCircle, XCircle, ArrowDownLeft, ArrowUpRight, CheckCircle2, X,
  Clock,
} from 'lucide-react'
import { formatCOPInputValue, parseCOPInputToNumber } from '@/lib/utils'
import MoneyAmount from '@/components/contable/MoneyAmount'
import { useNotification } from '@/components/providers/NotificationProvider'
import { createTransaccion, getCajaById, getMovimientosLedger, type MovimientoLedger } from '@/services/contabilidad-service'
import { usuariosService } from '@/services/usuarios-service'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { formatRoleLabel } from '@/lib/display-labels'
import { categoriasPorTipo } from '@/lib/contable/categorias-movimiento'
import Tooltip from '@/components/ui/Tooltip'
import { listaDeRespuesta } from '@/lib/lista-de-respuesta'
import { Selector } from '@/components/ui/Selector'

interface CajaDetalle {
  id: string
  nombre: string
  responsable: string
  tipo: string
  estado: string
  saldoActual: number
  /** El minimo que la caja deberia tener. Es un dato real del modelo. */
  saldoMinimo: number
  /** Cuando se abrio, que no es cuando se toco por ultima vez. */
  ultimaActualizacion: string
  totalRegistradoRango: number
  saldoPrevioRango: number
  rangoInicio: string
  rangoFin: string
  ingresosDia: number
  egresosDia: number
  fechaApertura: string
  movimientos: Array<{ id: string | number; tipo: string; concepto: string; monto: number; hora: string; usuario: string }>
}

const mapLedgerCajaMovimiento = (entry: MovimientoLedger, cajaId: string) => {
  const lineasCaja = entry.lineas.filter((linea) => linea.cajaId === cajaId)
  const debitoCaja = lineasCaja.reduce((acc, linea) => acc + Number(linea.debitAmount || 0), 0)
  const creditoCaja = lineasCaja.reduce((acc, linea) => acc + Number(linea.creditAmount || 0), 0)
  return {
    id: entry.id,
    tipo: debitoCaja >= creditoCaja ? 'INGRESO' : 'EGRESO',
    concepto: entry.descripcion || entry.tipo,
    monto: Math.max(debitoCaja, creditoCaja),
    hora: formatHoraBogota(entry.fecha, { hour: '2-digit', minute: '2-digit' }),
    usuario: entry.creadoPorId || 'Sistema',
  }
}

export default function DetalleCajaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const [caja, setCaja] = useState<CajaDetalle | null>(null)
  const [loadingCaja, setLoadingCaja] = useState(true)
  const [usuariosAutorizados, setUsuariosAutorizados] = useState<Array<{id: string; nombre: string; rol: string}>>([])
  const [showEditarCajaModal, setShowEditarCajaModal] = useState(false)
  const [showRegistrarMovimientoModal, setShowRegistrarMovimientoModal] = useState(false)
  const [editForm, setEditForm] = useState({ nombre: '', responsable: '', saldoInicialInput: '' })
  /** Cuando el libro no cupo en la peticion, lo que hay que decirle a la persona. */
  const [avisoCifras, setAvisoCifras] = useState<string | null>(null)
  const [movimientoForm, setMovimientoForm] = useState({
    tipo: 'INGRESO' as 'INGRESO' | 'EGRESO',
    categoria: '',
    montoInput: '',
    concepto: '',
    referencia: '',
    accountCode: '',
  })

  const { showNotification } = useNotification()

  const fetchCaja = useCallback(async () => {
    setLoadingCaja(true)
    try {
      const getBogotaDateKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })

      const hoyKey = getBogotaDateKey(new Date())
      const ayerTmp = new Date()
      ayerTmp.setDate(ayerTmp.getDate() - 1)
      const ayerKey = getBogotaDateKey(ayerTmp)

      const cajaData = await getCajaById(id)
      const ledgerRes = await getMovimientosLedger({ cajaId: id, limit: 500 })

      /*
       * Si el libro tiene mas de 500 asientos, estas cifras salen CORTAS.
       *
       * Todo lo de abajo -ingresos, egresos, saldo previo, total del rango-
       * se suma en el navegador sobre lo que trajo esa peticion. Medido en
       * la base local: 124 y 310 asientos por caja, o sea que hoy no se
       * alcanza; pero una caja de oficina con meses de movimiento si, y
       * entonces el numero sale menor y con pinta de bueno.
       *
       * No se puede arreglar sumando mas rapido: se avisa, con los dos
       * numeros, que es lo unico honesto mientras la suma no la haga el
       * servidor.
       */
      setAvisoCifras(avisoDeCifraIncompleta(ledgerRes))

      const txEnRango = (t: MovimientoLedger) => {
        const key = new Date(t.fecha).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
        return key >= ayerKey && key <= hoyKey
      }

      const totalRegistradoRango = (ledgerRes.data || [])
        .filter((entry) => txEnRango(entry))
        .reduce((s: number, entry: MovimientoLedger) => {
          const lineasCaja = entry.lineas.filter((linea) => linea.cajaId === id)
          const debitos = lineasCaja.reduce((acc, linea) => acc + Number(linea.debitAmount || 0), 0)
          const creditos = lineasCaja.reduce((acc, linea) => acc + Number(linea.creditAmount || 0), 0)
          return s + debitos - creditos
        }, 0)

      const saldoActual = cajaData?.saldo || 0
      const saldoPrevioRango = (ledgerRes.data || [])
        .filter((entry) => {
          const key = new Date(entry.fecha).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
          return key < ayerKey
        })
        .reduce((s: number, entry: MovimientoLedger) => {
          const lineasCaja = entry.lineas.filter((linea) => linea.cajaId === id)
          const debitos = lineasCaja.reduce((acc, linea) => acc + Number(linea.debitAmount || 0), 0)
          const creditos = lineasCaja.reduce((acc, linea) => acc + Number(linea.creditAmount || 0), 0)
          return s + debitos - creditos
        }, 0)

      /*
       * «Ingresos Hoy» y «Egresos Hoy» son de HOY.
       *
       * Sumaban TODO el libro de la caja -hasta las 500 ultimas entradas- y
       * lo mostraban bajo un rotulo que dice «Hoy». Una caja con meses de
       * movimiento ponia su historico entero como si fuera la jornada, y a
       * partir de ahi no habia forma de saber como habia ido el dia.
       */
      const esDeHoy = (entry: MovimientoLedger) =>
        new Date(entry.fecha).toLocaleDateString('en-CA', {
          timeZone: 'America/Bogota',
        }) === hoyKey

      const sumarLineas = (
        entradas: MovimientoLedger[],
        campo: 'debitAmount' | 'creditAmount',
      ) =>
        entradas.reduce((s, entry) => {
          const lineas = entry.lineas.filter((linea) => linea.cajaId === id)
          return s + lineas.reduce((acc, l) => acc + Number(l[campo] || 0), 0)
        }, 0)

      const deHoy = (ledgerRes.data || []).filter(esDeHoy)
      const ingresos = sumarLineas(deHoy, 'debitAmount')
      const egresos = sumarLineas(deHoy, 'creditAmount')

      setCaja({
        id: cajaData?.id || id,
        nombre: cajaData?.nombre || '',
        responsable: cajaData?.responsable || '',
        tipo: cajaData?.tipo || 'PRINCIPAL',
        estado: cajaData?.estado || 'ABIERTA',
        saldoActual,
        /*
         * `saldoMinimo` es un dato REAL de la caja; `saldoInicial` no existe
         * en el modelo. La pantalla lo enseñaba como «Saldo Inicial: $ 0»,
         * que se lee «esta caja abrio sin dinero» en vez de «ese dato no
         * existe». Es la regla de siempre: un cero en dinero no es un hueco.
         */
        saldoMinimo: Number(cajaData?.saldoMinimo) || 0,
        totalRegistradoRango,
        saldoPrevioRango,
        rangoInicio: ayerKey,
        rangoFin: hoyKey,
        ingresosDia: ingresos,
        egresosDia: egresos,
        // La apertura es `creadaEn`. Antes iba `ultimaActualizacion`, o sea
        // que una caja de agosto usada hoy decia que se abrio hoy.
        fechaApertura: cajaData?.creadaEn || '',
        ultimaActualizacion: cajaData?.ultimaActualizacion || '',
        movimientos: listaDeRespuesta(ledgerRes).map((entry) => mapLedgerCajaMovimiento(entry, id)),
      })
      setEditForm({ nombre: cajaData?.nombre || '', responsable: cajaData?.responsable || '', saldoInicialInput: '' })
      try {
        const users = await usuariosService.obtenerTodos()
        setUsuariosAutorizados((users).map((u) => ({ id: u.id, nombre: `${u.nombres} ${u.apellidos}`, rol: u.rol })))
      } catch { /* ignore */ }
    } catch (err) {
      console.error('Error cargando caja:', err)
      setCaja(null)
    } finally {
      setLoadingCaja(false)
    }
  }, [id])

  useEffect(() => {
    fetchCaja()
  }, [fetchCaja])

  useRealtimeData(['dashboards_actualizados', 'pagos_actualizados', 'prestamos_actualizados', 'rutas_actualizadas'], fetchCaja)

  const handleRegistrarMovimiento = async () => {
    const monto = parseCOPInputToNumber(movimientoForm.montoInput)
    if (monto <= 0) {
      showNotification('error', 'El monto debe ser mayor a 0', 'Validación')
      return
    }
    if (!movimientoForm.concepto.trim()) {
      showNotification('error', 'Debe ingresar un concepto', 'Validación')
      return
    }
    if (!movimientoForm.categoria) {
      showNotification('error', 'Debe seleccionar una categoría', 'Validación')
      return
    }

    try {
      await createTransaccion({
        cajaId: id,
        tipo: movimientoForm.tipo,
        monto,
        descripcion: movimientoForm.concepto,
        tipoReferencia: movimientoForm.categoria,
        referenciaId: movimientoForm.referencia?.trim() ? movimientoForm.referencia.trim() : undefined,
      })

      showNotification('success', 'Movimiento registrado correctamente', 'Éxito')
      setShowRegistrarMovimientoModal(false)
      setMovimientoForm({ tipo: 'INGRESO', categoria: '', montoInput: '', concepto: '', referencia: '', accountCode: '' })
      await fetchCaja()
    } catch (error) {
      console.error('Error registrando movimiento:', error)
      // La cadena que habia aqui ponia `error?.response?.message` ANTES del
      // `Array.isArray`, asi que cuando el backend mandaba la lista de campos del
      // ValidationPipe el segundo termino la devolvia tal cual y el `join` no
      // llegaba a correr: acababa en `String(array)`, con comas y sin espacios.
      // `mensajeDeError` une la lista donde sea que venga.
      const msg = mensajeDeError(error, 'No se pudo registrar el movimiento')
      showNotification('error', msg, 'Error')
    }
  }

  // Mismos nombres claros que el panel general (fuente única).
  const [categoriasIngreso, setCategoriasIngreso] = useState(
    categoriasPorTipo('INGRESO').map((c) => ({ id: c.code, label: c.label })),
  )

  const [categoriasEgreso, setCategoriasEgreso] = useState(
    categoriasPorTipo('EGRESO').map((c) => ({ id: c.code, label: c.label })),
  )

  // Estado para crear nueva categoría inline
  const [nuevaCategoria, setNuevaCategoria] = useState('')
  const [isCreatingCategory, setIsCreatingCategory] = useState(false)

  const handleCrearCategoria = () => {
    if (!nuevaCategoria.trim()) return
    const id = nuevaCategoria.trim().toUpperCase().replace(/\s+/g, '_')
    const nueva = { id, label: nuevaCategoria.trim() }
    
    if (movimientoForm.tipo === 'INGRESO') {
      setCategoriasIngreso(prev => [...prev, nueva])
    } else {
      setCategoriasEgreso(prev => [...prev, nueva])
    }
    
    setMovimientoForm(p => ({ ...p, categoria: id }))
    setNuevaCategoria('')
    setIsCreatingCategory(false)
    showNotification('success', 'Categoría creada correctamente', 'Éxito')
  }

  const movimientosPorPagina = 4
  const [paginaMovimientos, setPaginaMovimientos] = useState(1)

  // Va antes de los returns tempranos: puesto después, mientras la caja
  // cargaba se ejecutaba un hook menos que ya cargada, y en cuanto el número
  // cambia entre dos renders React tumba la pantalla con el error 310.
  //
  // La caja puede no estar todavía, así que la lista se protege aquí; abajo ya
  // se sabe que existe.
  const movimientosPaginadosMemo = useMemo(() => {
    const movimientos = caja?.movimientos ?? []
    const start = (paginaMovimientos - 1) * movimientosPorPagina
    return movimientos.slice(start, start + movimientosPorPagina)
  }, [caja?.movimientos, paginaMovimientos])

  if (loadingCaja) {
    return (
      <SkeletonDetalle />
    )
  }

  if (!caja) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-red-500">No se pudo cargar la caja</p>
      </div>
    )
  }

  const totalPaginasMovimientos = Math.max(1, Math.ceil(caja.movimientos.length / movimientosPorPagina))
  const movimientosPaginados = movimientosPaginadosMemo

  const openEditarCaja = () => {
    setEditForm({
      nombre: caja.nombre,
      responsable: caja.responsable,
      saldoInicialInput: '',
    })
    setShowEditarCajaModal(true)
  }

  const openRegistrarMovimiento = () => {
    setMovimientoForm({
      tipo: 'INGRESO',
      categoria: '',
      montoInput: '',
      concepto: '',
      referencia: '',
      accountCode: '',
    })
    setShowRegistrarMovimientoModal(true)
  }

  const renderInPortal = (node: React.ReactNode) => {
    if (typeof document === 'undefined') return null
    return createPortal(node, document.body)
  }

  return (
    <div className="min-h-screen bg-slate-50/50 p-8">
      {/* Background Pattern */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-blue-400 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 w-full mx-auto space-y-8">
        {/* Header */}
        <div className="flex items-center gap-4">
          <button aria-label="Volver" 
            onClick={() => router.back()}
            className="p-2 hover:bg-white rounded-full transition-colors border border-transparent hover:border-slate-200 shadow-sm hover:shadow"
          >
            <ArrowLeft className="h-6 w-6 text-slate-600" />
          </button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">
              <span className="text-blue-600">Detalle</span> <span className="text-orange-500">Caja</span>
            </h1>
            <p className="text-slate-500">Visualización de estado y movimientos</p>
          </div>
        </div>

        {/* Resumen Principal */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Tarjeta de Información */}
          <div className="md:col-span-2 bg-white rounded-2xl p-6 shadow-sm border border-slate-100">
            <div className="flex justify-between items-start mb-6">
              <div className="flex items-center gap-3">
                <div className="shrink-0 p-3 bg-blue-50 rounded-xl">
                  <Wallet className="h-6 w-6 text-blue-600" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">{caja.nombre}</h2>
                  <div className="flex items-center gap-2 mt-1">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                      caja.estado === 'ABIERTA' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                    }`}>
                      {caja.estado === 'ABIERTA' ? <CheckCircle className="w-3 h-3 mr-1"/> : <AlertCircle className="w-3 h-3 mr-1"/>}
                      {caja.estado}
                    </span>
                    <span className="text-slate-400 text-sm">•</span>
                    <span className="text-slate-500 text-sm flex items-center gap-1">
                      <User className="w-3 h-3" /> {caja.responsable}
                    </span>
                  </div>
                </div>
              </div>
              <div className="text-right">
                <p className="text-sm text-slate-500 mb-1">Saldo Actual</p>
                <MoneyAmount value={caja.saldoActual} amountClassName="text-3xl font-bold text-slate-900" />
                <div className="mt-3 space-y-1">
                  <p className="text-xs font-medium text-slate-500">Total registrado ({caja.rangoInicio} → {caja.rangoFin})</p>
                  <MoneyAmount value={caja.totalRegistradoRango} meaning="signed" amountClassName="text-sm font-bold text-slate-900" />
                  <p className="text-xs font-medium text-slate-500">Saldo previo al rango</p>
                  <MoneyAmount value={caja.saldoPrevioRango} amountClassName="text-sm font-bold text-slate-900" />
                </div>
              </div>
            </div>

            {avisoCifras && (
              <p
                role="status"
                className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900"
              >
                {avisoCifras}
              </p>
            )}

            <div className="grid grid-cols-2 gap-4 pt-6 border-t border-slate-100">
              <div className="p-4 bg-green-50 rounded-xl border border-green-100">
                <div className="flex items-center gap-2 mb-2">
                  <div className="shrink-0 p-1.5 bg-green-100 rounded-lg">
                    <TrendingUp className="h-4 w-4 text-green-600" />
                  </div>
                  <span className="text-sm font-medium text-green-700">Ingresos Hoy</span>
                </div>
                <MoneyAmount value={caja.ingresosDia} amountClassName="text-2xl font-bold text-slate-900" />
              </div>
              <div className="p-4 bg-red-50 rounded-xl border border-red-100">
                <div className="flex items-center gap-2 mb-2">
                  <div className="shrink-0 p-1.5 bg-red-100 rounded-lg">
                    <TrendingDown className="h-4 w-4 text-red-600" />
                  </div>
                  <span className="text-sm font-medium text-red-700">Egresos Hoy</span>
                </div>
                <MoneyAmount value={caja.egresosDia} meaning="expense" amountClassName="text-2xl font-bold text-slate-900" />
              </div>
            </div>
          </div>

          {/* Detalles Adicionales */}
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-100 space-y-6">
            <div>
              <h3 className="text-sm font-medium text-slate-500 mb-3 uppercase tracking-wider">Detalles de Apertura</h3>
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <Calendar className="h-5 w-5 text-slate-400" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">Fecha de apertura</p>
                    {/* Formateada: antes salia el ISO crudo con su zona. */}
                    <p className="text-sm text-slate-500">
                      {caja.fechaApertura
                        ? formatFechaHumanaBogota(caja.fechaApertura)
                        : 'No disponible'}
                    </p>
                  </div>
                </div>
                {/*
                  Aqui decia «Saldo Inicial: $ 0» siempre, y ese campo NO
                  existe en el modelo `Caja`: estaba escrito a mano como cero.
                  «$ 0» se lee «abrio sin dinero», no «ese dato no existe».
                  En su lugar van dos que si son reales y sirven: cuando se
                  toco por ultima vez, y el minimo que deberia tener.
                */}
                <div className="flex items-center gap-3">
                  <Clock className="h-5 w-5 text-slate-400" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      Último movimiento
                    </p>
                    <p className="text-sm text-slate-500">
                      {caja.ultimaActualizacion
                        ? formatFechaHumanaBogota(caja.ultimaActualizacion)
                        : 'Sin movimientos'}
                    </p>
                  </div>
                </div>
                {caja.saldoMinimo > 0 && (
                  <div className="flex items-center gap-3">
                    <DollarSign className="h-5 w-5 text-slate-400" />
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        Saldo mínimo
                      </p>
                      <MoneyAmount
                        value={caja.saldoMinimo}
                        amountClassName="text-sm text-slate-500"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
            
            <div className="pt-4 border-t border-slate-100">
              <button 
                onClick={openEditarCaja}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-white border border-slate-200 text-slate-700 font-medium rounded-xl hover:bg-slate-50 hover:border-slate-300 transition-all"
              >
                Editar Configuración
              </button>
            </div>
          </div>
        </div>

        {/* Listado de Movimientos */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex justify-between items-center">
            <h3 className="text-lg font-bold text-slate-900">Movimientos Recientes</h3>
            <button 
              onClick={openRegistrarMovimiento}
              className="text-sm text-blue-600 font-medium hover:text-blue-700 hover:underline"
            >
              Registrar Nuevo
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {movimientosPaginados.map((mov) => (
              <div key={mov.id} className="p-4 hover:bg-slate-50 transition-colors flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className={`p-2 rounded-lg ${
                    mov.tipo === 'INGRESO' ? 'bg-green-100 text-green-600' : 'bg-red-100 text-red-600'
                  }`}>
                    {mov.tipo === 'INGRESO' ? <TrendingUp className="h-5 w-5" /> : <TrendingDown className="h-5 w-5" />}
                  </div>
                  <div>
                    <p className="font-medium text-slate-900">{mov.concepto}</p>
                    <div className="flex items-center gap-2 text-sm text-slate-500">
                      <span>{mov.hora}</span>
                      <span>•</span>
                      <span>{mov.usuario}</span>
                    </div>
                  </div>
                </div>
                <div className="font-bold text-slate-900">
                  <MoneyAmount
                    value={mov.monto}
                    meaning={mov.tipo === 'EGRESO' ? 'expense' : 'signed'}
                    amountClassName="font-bold text-slate-900"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="p-4 border-t border-slate-100 bg-white">
            <Paginador
              pagina={paginaMovimientos}
              totalPaginas={totalPaginasMovimientos}
              onCambiar={setPaginaMovimientos}
              className="mt-0"
            />
          </div>
        </div>

        {showEditarCajaModal && renderInPortal(
          <div className="fixed inset-0 capa-modal flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none">
            <div className="w-full max-w-xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
              <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Caja</p>
                  <h3 className="text-lg font-bold text-slate-900">Editar Configuración</h3>
                </div>
                <button aria-label="Cerrar"
                  type="button"
                  onClick={() => setShowEditarCajaModal(false)}
                  className="shrink-0 p-2 rounded-xl hover:bg-slate-100 text-slate-500"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700">Nombre</label>
                    <input
                      value={editForm.nombre}
                      onChange={(e) => setEditForm((p) => ({ ...p, nombre: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700">Responsable</label>
                    <Selector
                      value={editForm.responsable}
                      onChange={(v) => setEditForm((p) => ({ ...p, responsable: v }))}
                      etiqueta="Responsable"
                      placeholder="Seleccionar responsable..."
                      className="text-sm font-medium text-slate-900"
                      opciones={usuariosAutorizados.map((u) => ({
                        value: u.nombre,
                        label: u.nombre + ' (' + formatRoleLabel(u.rol) + ')',
                      }))}
                    />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-bold text-slate-700">Saldo Inicial (referencia)</label>
                    <div className="relative">
                      <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                      <input
                        type="text"
                        inputMode="numeric"
                        value={editForm.saldoInicialInput}
                        onChange={(e) => setEditForm((p) => ({ ...p, saldoInicialInput: formatCOPInputValue(e.target.value) }))}
                        className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 bg-white font-bold text-slate-900"
                        placeholder="0"
                      />
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-500 font-medium">
                  El movimiento se registrará en esta caja.
                </p>
              </div>

              <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowEditarCajaModal(false)}
                  className="px-5 py-3 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => setShowEditarCajaModal(false)}
                  className="px-6 py-3 rounded-xl bg-accion text-white text-sm font-bold hover:bg-accion-fuerte"
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>
        )}

        {showRegistrarMovimientoModal && renderInPortal(
          <div className="fixed inset-0 capa-modal flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none">
            <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
              <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Movimientos</p>
                  <h3 className="text-lg font-bold text-slate-900">Registrar Movimiento</h3>
                </div>
                <button aria-label="Cerrar"
                  type="button"
                  onClick={() => setShowRegistrarMovimientoModal(false)}
                  className="shrink-0 p-2 rounded-xl hover:bg-slate-100 text-slate-500"
                >
                  <XCircle className="h-5 w-5" />
                </button>
              </div>

              <div className="p-6 space-y-6">
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMovimientoForm((p) => ({ ...p, tipo: 'INGRESO', categoria: '' }))}
                    className={
                      movimientoForm.tipo === 'INGRESO'
                        ? 'flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold bg-accion text-white border-accion'
                        : 'flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }
                  >
                    <ArrowDownLeft className="h-4 w-4" />
                    Ingreso
                  </button>
                  <button
                    type="button"
                    onClick={() => setMovimientoForm((p) => ({ ...p, tipo: 'EGRESO', categoria: '' }))}
                    className={
                      movimientoForm.tipo === 'EGRESO'
                        ? 'flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold bg-rose-600 text-white border-rose-600'
                        : 'flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }
                  >
                    <ArrowUpRight className="h-4 w-4" />
                    Egreso
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700">Categoría</label>
                    {isCreatingCategory ? (
                        <div className="flex gap-2">
                             <input 
                                autoFocus
                                value={nuevaCategoria}
                                onChange={(e) => setNuevaCategoria(e.target.value)}
                                placeholder="Nombre nueva categoría..."
                                className="flex-1 px-4 py-3 rounded-xl border border-blue-200 bg-blue-50 text-sm font-bold text-blue-900 focus:ring-2 focus:ring-blue-100 outline-none placeholder:text-blue-300"
                             />
                             <Tooltip texto="Confirmar">
                               <button
                                  type="button" 
                                  onClick={handleCrearCategoria}
                                  className="shrink-0 p-3 bg-accion text-white rounded-xl hover:bg-accion-fuerte transition-colors"
                                 aria-label="Confirmar"
                               >
                                  <CheckCircle2 className="h-5 w-5" />
                               </button>
                             </Tooltip>
                             <button aria-label="Cancelar" 
                                type="button"
                                onClick={() => setIsCreatingCategory(false)}
                                className="shrink-0 p-3 bg-slate-100 text-slate-500 rounded-xl hover:bg-slate-200 transition-colors"
                             >
                                <X className="h-5 w-5" />
                             </button>
                        </div>
                    ) : (
                        <Selector
                          value={movimientoForm.categoria}
                          onChange={(v) => {
                            if (v === 'NUEVA_CATEGORIA') {
                              setIsCreatingCategory(true)
                              setNuevaCategoria('')
                            } else {
                              setMovimientoForm((p) => ({ ...p, categoria: v }))
                            }
                          }}
                          etiqueta="Categoría del movimiento"
                          placeholder="Seleccione una categoría..."
                          className="text-sm font-medium text-slate-900"
                          opciones={[
                            ...(movimientoForm.tipo === 'INGRESO'
                              ? categoriasIngreso
                              : categoriasEgreso
                            ).map((cat) => ({ value: cat.id, label: cat.label })),
                            {
                              value: 'NUEVA_CATEGORIA',
                              label: '+ Crear nueva categoría...',
                            },
                          ]}
                        />
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700">Monto</label>
                    <div className="relative">
                      <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                      <input
                        type="text"
                        inputMode="numeric"
                        value={movimientoForm.montoInput}
                        onChange={(e) => setMovimientoForm((p) => ({ ...p, montoInput: formatCOPInputValue(e.target.value) }))}
                        className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 bg-white font-bold text-slate-900"
                        placeholder="0"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-bold text-slate-700">Concepto / Descripción</label>
                    <input
                      value={movimientoForm.concepto}
                      onChange={(e) => setMovimientoForm((p) => ({ ...p, concepto: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900"
                      placeholder="Ej: Compra de papelería"
                    />
                  </div>

                  <div className="space-y-2 md:col-span-2">
                    <label className="text-sm font-bold text-slate-700">Referencia (Opcional)</label>
                    <input
                      value={movimientoForm.referencia}
                      onChange={(e) => setMovimientoForm((p) => ({ ...p, referencia: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900"
                      placeholder="Ej: Factura #123"
                    />
                  </div>
                </div>

                {/*
                  * Aquí había un aviso que decía «Este modal es solo frontend
                  * (mock). No persiste cambios en base de datos», y era FALSO:
                  * `handleRegistrarMovimiento` llama a `createTransaccion`,
                  * que hace `POST /accounting/transacciones` con clave de
                  * idempotencia y cola offline.
                  *
                  * O sea que el cartel mentía en la dirección peligrosa:
                  * invitaba al contador a pulsar «Guardar» para probar, y cada
                  * prueba creaba un movimiento real en la caja. Se quita.
                  */}
              </div>

              <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowRegistrarMovimientoModal(false)}
                  className="px-5 py-3 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={
                    parseCOPInputToNumber(movimientoForm.montoInput) <= 0 ||
                    !movimientoForm.concepto.trim() ||
                    !movimientoForm.categoria
                  }
                  onClick={handleRegistrarMovimiento}
                  className="px-6 py-3 rounded-xl bg-accion text-white text-sm font-bold hover:bg-accion-fuerte disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
