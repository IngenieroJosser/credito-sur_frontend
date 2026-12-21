'use client'

import { useState, useMemo, useEffect, useRef } from 'react'
import { logger } from '@/lib/logger'
import {
  DollarSign,
  Plus,
  Calculator,
  Calendar,
  CheckCircle2,
  Package,
  Banknote,
  Landmark,
  Loader2
} from 'lucide-react'
import { formatCOPInputValue, formatCurrency, formatLoanTerm, parseCOPInputToNumber } from '@/lib/utils'
import { montoEnPalabras } from '@/lib/dinero'
import { calcularPrestamoPreview, repartoConInteresConocido } from '@/lib/creditos/preview-credito'
import { Portal, MODAL_Z_INDEX } from '@/components/dashboards/shared/CobradorElements'
import { clientesService, Cliente } from '@/services/clientes-service'
import { articulosService, Articulo } from '@/services/articulos-service'
import { rutasService, Ruta } from '@/services/rutas-service'
import { offlineStore } from '@/lib/offline/offlineDb'
import { TipoAmortizacion } from '@/types/enums'
import { etiquetaTipoInteres, OPCIONES_TIPO_INTERES } from '@/lib/creditos/tipos-interes'
import { getBogotaDateKey, toBogotaDateTimeLocalInputValue } from '@/lib/rutas-core'
import FieldLabel from '@/components/ui/FieldLabel'
import { useAuth } from '@/hooks/useAuth'
import Cifra from '@/components/ui/Cifra'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { Selector } from '@/components/ui/Selector'
import { SelectorConBusqueda } from '@/components/ui/SelectorConBusqueda'
import { CampoFecha } from '@/components/ui/CampoFecha'
import AyudaContextual from '@/components/ui/AyudaContextual'
import BotonCerrarModal from '@/components/ui/BotonCerrarModal';

interface CrearCreditoModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (data: {
    creditType: 'prestamo' | 'articulo'
    clienteCreditoId: string
    monto: number
    tipoInteres?: TipoAmortizacion
    tipoAmortizacion?: TipoAmortizacion
    tasaInteres?: number
    cuotasTotales?: number
    cantidadCuotas?: number
    cuotas?: number
    frecuenciaPago?: string
    fechaInicio?: string
    fechaPrimerCobro?: string
    articuloId?: string
    precioProductoId?: string
    plazoMeses?: number
    numCuotas?: number
    cuotaInicialArticulo?: number
    notas?: string
    ventaContado?: boolean
    metodoPago?: 'EFECTIVO' | 'TRANSFERENCIA'
    rutaId?: string
  }) => void | Promise<void>
  defaultClienteId?: string
  defaultCreditType?: 'prestamo' | 'articulo'
  hideTypeSelector?: boolean
  defaultVentaContado?: boolean
  lockVentaContado?: boolean
  allowVentaContadoOption?: boolean
  /**
   * Ruta fija del contexto (p. ej. el detalle de una ruta): viaja en el
   * payload sin mostrar selector, y el backend la usa para el crédito y la
   * asignación del cliente.
   */
  rutaIdFija?: string
  /** Muestra el selector de ruta aunque el rol no sea de oficina. */
  mostrarSelectorRuta?: boolean
}

const dateTimeLocalToBogotaOffsetIso = (value: string) => {
  const clean = String(value || '').trim()
  if (!clean) return ''
  if (!clean.includes('T')) return `${clean}T00:00:00.000-05:00`
  const [datePart, timePartRaw = '00:00'] = clean.split('T')
  const timeParts = timePartRaw.split(':')
  const hh = timeParts[0]?.padStart(2, '0') || '00'
  const mm = timeParts[1]?.padStart(2, '0') || '00'
  const ss = timeParts[2]?.padStart(2, '0') || '00'
  return `${datePart}T${hh}:${mm}:${ss}.000-05:00`
}

const addDaysSkippingSunday = (date: Date, days: number) => {
  const target = new Date(date)
  target.setDate(target.getDate() + days)
  if (target.getDay() === 0) target.setDate(target.getDate() + 1)
  return target
}

/*
 * La quincena comercial de Credisur son DOS SEMANAS: 14 dias, siempre el mismo
 * dia de la semana. Aqui habia un `nextQuincenalDate` que aplastaba el primer
 * cobro al dia 15 o al 30 del mes, y un aviso en rojo que decia «los creditos
 * quincenales solo cobran el dia 15 o el dia 30». Con una cadencia de 14 dias
 * eso es falso —del 15 se pasa al 29— y contradecia al backend, que fecha las
 * cuotas con `calcularFechaVencimiento`.
 */
const DIAS_POR_QUINCENA = 14

/** El dia de la semana de una clave de dia, en palabras. */
const diaDeLaSemana = (clave: string) =>
  new Intl.DateTimeFormat('es-CO', {
    weekday: 'long',
    timeZone: 'America/Bogota',
  }).format(new Date(clave + 'T12:00:00-05:00'))

/** La misma clave de dia, corrida N dias. */
const sumarDiasAClave = (clave: string, dias: number) =>
  getBogotaDateKey(
    new Date(new Date(clave + 'T12:00:00-05:00').getTime() + dias * 86_400_000),
  )

/** Una clave de dia en texto corto para un aviso. */
const fechaLegibleDeClave = (clave: string) =>
  new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'long',
    timeZone: 'America/Bogota',
  }).format(new Date(clave + 'T12:00:00-05:00'))

const addOneMonthClamped = (base: Date) => {
  const baseKey = getBogotaDateKey(base)
  const [yearStr, monthStr, dayStr] = baseKey.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  const targetMonthIndex = month
  const lastDayOfTargetMonth = new Date(year, targetMonthIndex + 1, 0, 12, 0, 0, 0).getDate()
  return new Date(year, targetMonthIndex, Math.min(day, lastDayOfTargetMonth), 12, 0, 0, 0)
}

const getDefaultFirstCollectionDate = (frecuencia: string, base: Date = new Date()) => {
  switch (frecuencia) {
    case 'DIARIO':
      return getBogotaDateKey(addDaysSkippingSunday(base, 1))
    case 'SEMANAL':
      return sumarDiasAClave(getBogotaDateKey(base), 7)
    case 'QUINCENAL':
      return sumarDiasAClave(getBogotaDateKey(base), DIAS_POR_QUINCENA)
    case 'MENSUAL':
      return getBogotaDateKey(addOneMonthClamped(base))
    default:
      return getBogotaDateKey(base)
  }
}


export default function CrearCreditoModal({
  isOpen,
  onClose,
  onConfirm,
  defaultClienteId,
  defaultCreditType,
  hideTypeSelector,
  defaultVentaContado = false,
  lockVentaContado = false,
  allowVentaContadoOption = true,
  rutaIdFija,
  mostrarSelectorRuta,
}: CrearCreditoModalProps) {
  const { user } = useAuth()
  const [creditType, setCreditType] = useState<'prestamo' | 'articulo'>(defaultCreditType || 'prestamo')
  const [clienteCreditoId, setClienteCreditoId] = useState('')
  const [montoPrestamoInput, setMontoPrestamoInput] = useState('')
  const [tipoInteres, setTipoInteres] = useState<TipoAmortizacion>(TipoAmortizacion.INTERES_SIMPLE)
  const [tasaInteresInput, setTasaInteresInput] = useState('10')
  const [cuotasPrestamoInput, setCuotasPrestamoInput] = useState('12')
  const [cuotaInicialArticuloInput, setCuotaInicialArticuloInput] = useState('')
  // En un crédito de artículo el cliente entrega algo al llevarse la mercancía,
  // así que la inicial es obligatoria. En una venta de contado no hay inicial
  // que pedir: se paga todo de una vez.
  const cuotaInicialArticuloValida =
    parseCOPInputToNumber(cuotaInicialArticuloInput) > 0
  const [fechaCreditoInput, setFechaCreditoInput] = useState(() => {
    return toBogotaDateTimeLocalInputValue(new Date()) // YYYY-MM-DDTHH:mm
  })
  const [frecuenciaPago, setFrecuenciaPago] = useState('DIARIO')
  const [fechaPrimerCobro, setFechaPrimerCobro] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [notasInput, setNotasInput] = useState('')
  const mouseDownTargetRef = useRef<EventTarget | null>(null)

  const [articuloSeleccionadoId, setArticuloSeleccionadoId] = useState<string>('')
  const [planArticuloIndex, setPlanArticuloIndex] = useState<number | null>(null)
  const [esContado, setEsContado] = useState(false)
  const [metodoPago, setMetodoPago] = useState<'EFECTIVO' | 'TRANSFERENCIA'>('EFECTIVO')

  const [clientes, setClientes] = useState<Cliente[]>([])
  const [rutas, setRutas] = useState<Ruta[]>([])
  const [rutaId, setRutaId] = useState('')
  /**
   * Búsqueda remota de clientes para el selector.
   *
   * Con más de 100 clientes autorizados, cargar `obtenerTodos()` sin filtros
   * trae solo la primera página y el selector no puede ofrecer los clientes
   * de páginas siguientes. Al escribir, se busca en el backend con `search=`
   * sobre el conjunto completo; al vaciar, se restaura la lista inicial.
   */
  const [clientesBase, setClientesBase] = useState<Cliente[]>([])
  /*
   * El cliente elegido puede no estar en la primera página ni en los
   * resultados de una búsqueda: se guarda aparte para volver a inyectarlo
   * en `clientes` y que el selector siempre pueda mostrar su nombre.
   */
  const clienteElegidoRef = useRef<Cliente | null>(null)
  const busquedaClienteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [articulos, setArticulos] = useState<Articulo[]>([])
  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  useModalDialog({
    abierto: isOpen,
    onClose: () => handleReset(),
  })

  const puedeUsarFechaAntiguaCredito = [
    'ADMIN',
    'SUPER_ADMINISTRADOR',
  ].includes(String(user?.rol || '').toUpperCase())

  /*
   * El backend exige que todo crédito quede en una ruta («ningún crédito se
   * guarda sin ruta»). Oficina elige la ruta aquí; dentro del detalle de una
   * ruta viaja fija; al resto de roles el backend les resuelve la suya y el
   * selector no aparece. Una venta de contado no genera plan ni ruta.
   */
  const esRolOficina = ['ADMIN', 'SUPER_ADMINISTRADOR'].includes(
    String(user?.rol || '').toUpperCase(),
  )
  const mostrarSelectorRutaEfectivo =
    !esContado && !rutaIdFija && (mostrarSelectorRuta ?? esRolOficina)
  const rutaIdEfectiva = rutaIdFija || rutaId
  const hoyBogotaKey = getBogotaDateKey(new Date())
  const fechaCreditoKey = String(fechaCreditoInput || '').slice(0, 10) || hoyBogotaKey
  /**
   * La HORA del credito es la de creacion, no algo que se escriba.
   *
   * Este campo era un `datetime-local`, y medido: la hora no cambia ningun
   * resultado. El backend guarda `fechaInicio` con su hora, pero todo lo que
   * la lee pasa primero por el dia de Bogota —`calcularFechaVencimiento` y
   * `calculateLoanEndDate` empiezan por `getBogotaDayKey`—, y las tres
   * pantallas que la muestran (`DetallePrestamo`, `DetalleCliente` y el
   * portal del cliente) la pintan con `formatDate`, sin hora.
   *
   * Asi que el control nativo ofrecia al administrador elegir unas horas y
   * unos minutos que no significan nada, con el calendario y el reloj del
   * sistema operativo encima. Queda el dia, con el calendario del sistema, y
   * la hora sigue siendo la del momento de crearlo: para quien no puede
   * cambiar la fecha es exactamente lo que ya pasaba, y el orden entre dos
   * creditos del mismo dia se conserva.
   */
  const horaDeCreacion = String(fechaCreditoInput || '').slice(11) || '00:00'

  const puedeMostrarModoVenta = creditType === 'articulo' && allowVentaContadoOption && !lockVentaContado

  useEffect(() => {
    if (isOpen) {
      const nextCreditType = defaultCreditType || 'prestamo'
      const nextEsContado = nextCreditType === 'articulo' && (defaultVentaContado || lockVentaContado)
      setCreditType(nextCreditType)
      setClienteCreditoId(defaultClienteId || '')
      clienteElegidoRef.current = null
      setMontoPrestamoInput('')
      setTipoInteres(TipoAmortizacion.INTERES_SIMPLE)
      setTasaInteresInput('10')
      setCuotasPrestamoInput('12')
      setCuotaInicialArticuloInput('')
      setArticuloSeleccionadoId('')
      setPlanArticuloIndex(null)
      setFrecuenciaPago('DIARIO')
      setEsContado(nextEsContado)
      setRutaId('')
      setNotasInput('')
      setFechaCreditoInput(toBogotaDateTimeLocalInputValue(new Date()))
      setFechaPrimerCobro(getDefaultFirstCollectionDate('DIARIO'))
      Promise.all([
        // forCredit: true → el cobrador ve todos los clientes no bloqueados,
        // igual que el supervisor, sin restricción de ruta asignada.
        clientesService.obtenerTodos({ forCredit: true }),
        articulosService.obtenerArticulos(),
        mostrarSelectorRutaEfectivo || rutaIdFija
          ? rutasService.obtenerRutas({ activa: true, limit: 200 })
          : Promise.resolve([] as Ruta[]),
      ]).then(async ([c, a, r]) => {
        setClientes(c)
        setClientesBase(c)
        setArticulos(a)
        setRutas(r.filter((rt) => rt.activa))
        offlineStore.saveMany('clientes', c).catch(() => {})
        // El cliente inicial puede estar fuera de la primera página: se
        // trae aparte para que el selector muestre su nombre.
        if (defaultClienteId && !c.some((cli) => cli.id === defaultClienteId)) {
          try {
            const elegido = await clientesService.obtenerPorId(defaultClienteId)
            clienteElegidoRef.current = elegido
            setClientes((prev) => (prev.some((cli) => cli.id === elegido.id) ? prev : [...prev, elegido]))
            setClientesBase((prev) => (prev.some((cli) => cli.id === elegido.id) ? prev : [...prev, elegido]))
          } catch { /* el campo queda vacío; el id sigue viajando en el submit */ }
        }
      }).catch(async () => {
        // Fallback offline
        try {
          const offClientes = await offlineStore.getAll<Cliente>('clientes')
          setClientes(offClientes)
          // También la base: sin esto, el efecto de restauración de la
          // búsqueda (al vaciar el campo) la reemplazaría por una lista
          // vacía y el selector perdería todas las opciones offline.
          setClientesBase(offClientes)
        } catch { /* ignore */ }
      })
    }
  }, [isOpen, defaultClienteId, defaultCreditType, defaultVentaContado, lockVentaContado, rutaIdFija, mostrarSelectorRuta])

  /**
   * Búsqueda remota por texto: el `SelectorConBusqueda` avisa lo que se
   * escribe y aquí se reemplazan las opciones por los resultados del
   * backend (conjunto completo autorizado). Al elegir o vaciar se restaura
   * la lista inicial (hasta 100 clientes recientes).
   *
   * El cliente ya seleccionado se conserva aunque no esté en los resultados:
   * `clienteElegidoRef` lo guarda y se reinyecta en cada lista nueva.
   */
  const conClienteElegido = (lista: Cliente[]) => {
    // `clienteElegidoRef` y no `clienteCreditoId`: al elegir, el estado aún
    // no se actualizó en este render y la comparación fallaría.
    const elegio = clienteElegidoRef.current
    return elegio && !lista.some((c) => c.id === elegio.id) ? [...lista, elegio] : lista
  }

  const handleClienteSearch = (texto: string) => {
    if (busquedaClienteTimer.current) clearTimeout(busquedaClienteTimer.current)
    const consulta = texto.trim()
    if (!consulta) {
      setClientes(conClienteElegido(clientesBase))
      return
    }
    busquedaClienteTimer.current = setTimeout(async () => {
      try {
        const resultados = await clientesService.buscarClientes(consulta, {
          forCredit: true,
          limit: 50,
        })
        setClientes(conClienteElegido(resultados))
      } catch { /* silencioso: se queda con la lista anterior */ }
    }, 300)
  }

  const handleClienteChange = (id: string) => {
    setClienteCreditoId(id)
    const elegido = clientes.find((c) => c.id === id) ?? clientesBase.find((c) => c.id === id) ?? null
    clienteElegidoRef.current = elegido
  }

  const articuloSeleccionado = articulos.find(a => a.id === articuloSeleccionadoId)

  const planSeleccionado = useMemo(() => {
    if (!articuloSeleccionado) return null
    if (esContado) return null
    if (planArticuloIndex === null) return null
    return articuloSeleccionado.opcionesCuotas[planArticuloIndex] || null
  }, [articuloSeleccionado, planArticuloIndex, esContado])

  const mesesPlan = useMemo(() => {
    if (esContado) return 0
    if (!planSeleccionado) return 0
    const n = Number(planSeleccionado.numeroCuotas)
    return isNaN(n) ? 0 : n
  }, [planSeleccionado, esContado])

  const calculoCreditoArticulo = useMemo(() => {
    if (!articuloSeleccionado) return null
    const inicial = parseCOPInputToNumber(cuotaInicialArticuloInput)
    if (esContado) {
      const precioTotal = Number(articuloSeleccionado.precioContado || articuloSeleccionado.precioBase || 0)
      const aFinanciar = precioTotal
      const numCuotas = 1
      const valorCuota = precioTotal
      return { meses: 0, precioTotal, aFinanciar, numCuotas, valorCuota, valorUltimaCuota: valorCuota }
    }
    if (!planSeleccionado || !mesesPlan) return null
    const precioTotal = planSeleccionado.precioTotal
    const aFinanciar = Math.max(0, precioTotal - inicial)
    let numCuotas = 0
    if (frecuenciaPago === 'DIARIO') numCuotas = Math.ceil(mesesPlan * 30)
    else if (frecuenciaPago === 'SEMANAL') numCuotas = Math.ceil(mesesPlan * 4)
    else if (frecuenciaPago === 'QUINCENAL') numCuotas = Math.ceil(mesesPlan * 2)
    else if (frecuenciaPago === 'MENSUAL') numCuotas = Math.ceil(mesesPlan * 1)
    // Un credito de articulo no cobra tasa: el recargo ya viene en el precio del
    // plan, asi que el backend lo reparte con interes 0 y cuota base
    // `floor(aFinanciar / n)`, con la ultima absorbiendo el residuo.
    //
    // Aqui era `Math.ceil`, que da un peso MAS que lo que se cobra. Medido sobre
    // 1540 combinaciones de precio, cuota inicial, frecuencia y plazo tipicas:
    // 780 (50,6%) mostraban un peso de mas.
    const { valorCuota, valorUltimaCuota } = repartoConInteresConocido(
      TipoAmortizacion.INTERES_PLANO,
      aFinanciar,
      0,
      numCuotas,
    )
    return { meses: mesesPlan, precioTotal, aFinanciar, numCuotas, valorCuota, valorUltimaCuota }
  }, [planSeleccionado, mesesPlan, frecuenciaPago, cuotaInicialArticuloInput, articuloSeleccionado, esContado])

  const calculoPrestamo = useMemo(() => {
    if (creditType !== 'prestamo') return null
    const monto = parseCOPInputToNumber(montoPrestamoInput)
    const cuotas = Number(cuotasPrestamoInput)
    if (!monto || !cuotas) return null

    let meses = 0
    if (frecuenciaPago === 'DIARIO') meses = cuotas / 30
    else if (frecuenciaPago === 'SEMANAL') meses = cuotas / 4
    else if (frecuenciaPago === 'QUINCENAL') meses = cuotas / 2
    else if (frecuenciaPago === 'MENSUAL') meses = cuotas

    const tasa = Number(tasaInteresInput) || 0
    return calcularPrestamoPreview({
      monto,
      cuotas,
      tasa,
      meses,
      tipoInteres,
    })
  }, [creditType, montoPrestamoInput, cuotasPrestamoInput, frecuenciaPago, tasaInteresInput, tipoInteres])

  // Este es el formulario mas caro de perder del sistema: cliente, monto, tasa,
  // cuotas, fechas y, en articulos, el plan elegido. Un clic en el fondo lo
  // borraba todo sin preguntar.
  const hayDatosSinGuardar =
    isSubmitting ||
    clienteCreditoId !== '' ||
    montoPrestamoInput !== '' ||
    articuloSeleccionadoId !== '' ||
    cuotaInicialArticuloInput !== '' ||
    notasInput !== ''

  if (!isOpen) return null

  const handleReset = () => {
    setClienteCreditoId('')
    const nextCreditType = defaultCreditType || 'prestamo'
    setCreditType(nextCreditType)
    setMontoPrestamoInput('')
    setTipoInteres(TipoAmortizacion.INTERES_SIMPLE)
    setTasaInteresInput('10')
    setCuotasPrestamoInput('12')
    setCuotaInicialArticuloInput('')
    setArticuloSeleccionadoId('')
    setPlanArticuloIndex(null)
    setFrecuenciaPago('DIARIO')
    setEsContado(nextCreditType === 'articulo' && (defaultVentaContado || lockVentaContado))
    setMetodoPago('EFECTIVO')
    setNotasInput('')
    setFechaCreditoInput(toBogotaDateTimeLocalInputValue(new Date()))
    onClose()
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 capa-modal flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 md:backdrop-blur-sm animate-in fade-in duration-200"
        style={{ zIndex: MODAL_Z_INDEX }}
        onMouseDown={(e) => { mouseDownTargetRef.current = e.target }}
        onMouseUp={(e) => {
          if (
            e.target === e.currentTarget &&
            mouseDownTargetRef.current === e.currentTarget &&
            !hayDatosSinGuardar
          ) {
            handleReset()
          }
          mouseDownTargetRef.current = null
        }}
      >
        <div
          className="flex w-full flex-col overflow-hidden bg-white shadow-2xl animate-in zoom-in-95 duration-200 h-[100dvh] sm:h-auto sm:max-h-[90vh] rounded-none sm:rounded-3xl sm:max-w-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Encabezado fijo: antes se iba con el scroll y en el celular se
              perdia el titulo y la X al bajar por el formulario. */}
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 p-4 sm:p-6">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {creditType === 'articulo' && esContado ? 'Punto de venta' : 'Gestión de créditos'}
              </p>
              <h3 className="text-lg font-bold text-slate-900">
                {creditType === 'articulo' && esContado ? 'Registrar venta' : 'Nuevo crédito'}
              </h3>
            </div>
            <BotonCerrarModal onClose={handleReset} />
          </div>

          {/* Lo unico que se desplaza */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">

            {!hideTypeSelector ? (
              <div className="mb-6 rounded-2xl border border-slate-200 bg-slate-50 p-5">
                {/* Grupo de botones: `aria-labelledby`, no `htmlFor`. */}
                <FieldLabel id="credito-tipo" required className="mb-3">
                  Tipo de Crédito
                </FieldLabel>
                <div
                  role="group"
                  aria-labelledby="credito-tipo"
                  className="grid grid-cols-2 gap-3"
                >
                  <button
                    type="button"
                    onClick={() => setCreditType('prestamo')}
                    className={`p-4 rounded-xl border-2 transition-all ${
                      creditType === 'prestamo'
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <DollarSign className="h-6 w-6 mx-auto mb-2" />
                    <div className="font-bold text-sm">Préstamo en Efectivo</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreditType('articulo')}
                    className={`p-4 rounded-xl border-2 transition-all ${
                      creditType === 'articulo'
                        ? 'border-orange-500 bg-orange-50 text-orange-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <Package className="h-6 w-6 mx-auto mb-2" />
                    <div className="font-bold text-sm">Crédito por Artículo</div>
                  </button>
                </div>
              </div>
            ) : (
              <div className="mb-6 flex justify-center">
                <div className={`p-4 rounded-xl border-2 text-center w-56 ${
                  esContado
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-orange-500 bg-orange-50 text-orange-700'
                }`}>
                  <Package className="h-6 w-6 mx-auto mb-2" />
                  <div className="font-bold text-sm">{esContado ? 'Venta de Contado' : 'Crédito por Artículo'}</div>
                </div>
              </div>
            )}

            <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-5">
              <div>
                <FieldLabel htmlFor="crearcreditomodal-cliente" required>Cliente</FieldLabel>
                <SelectorConBusqueda
                  id="crearcreditomodal-cliente"
                  value={clienteCreditoId}
                  onChange={handleClienteChange}
                  etiqueta="Cliente"
                  placeholder="Escribe nombre, cédula o teléfono…"
                  className="bg-slate-50"
                  alEscribir={handleClienteSearch}
                  opciones={clientes.map((c) => ({
                    value: c.id,
                    label: `${c.nombres} ${c.apellidos}`,
                    detalle: [c.dni, c.telefono, c.codigo].filter(Boolean).join(' · '),
                  }))}
                />
              </div>

              {mostrarSelectorRutaEfectivo && (
                <div>
                  <FieldLabel htmlFor="crearcreditomodal-ruta">Ruta</FieldLabel>
                  <Selector
                    id="crearcreditomodal-ruta"
                    value={rutaId}
                    onChange={setRutaId}
                    etiqueta="Ruta del crédito"
                    placeholder="Automática: la ruta del cliente"
                    className="bg-slate-50 p-3 font-medium text-slate-900"
                    opciones={rutas.map((r) => ({
                      value: r.id,
                      label: r.nombre + (r.zona ? ` · ${r.zona}` : ''),
                    }))}
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Si el cliente ya tiene ruta se usa esa; elige una solo cuando
                    el crédito deba quedar en otra o el cliente no tiene ninguna.
                  </p>
                </div>
              )}

              {creditType === 'prestamo' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <FieldLabel htmlFor="crearcreditomodal-monto-del-prestamo" required ayuda="montoPrestado" deAyuda="el monto del préstamo">Monto del Préstamo</FieldLabel>
                      <div className="relative">
                        <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                        <input
                          id="crearcreditomodal-monto-del-prestamo"
                          type="text"
                          inputMode="numeric"
                          value={montoPrestamoInput}
                          onChange={(e) => setMontoPrestamoInput(formatCOPInputValue(e.target.value))}
                          className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:border-primary focus:ring-0 font-bold text-slate-900"
                          placeholder="0"
                        />
                      </div>
                      {/*
                        * El importe en palabras: entre los puntos de miles,
                        * 1.000.000 y 10.000.000 se parecen, y aquí no había
                        * ningún aviso al crear deuda.
                        */}
                      {montoEnPalabras(parseCOPInputToNumber(montoPrestamoInput)) ? (
                        <p className="mt-1.5 text-xs font-medium text-slate-500 first-letter:uppercase">
                          {montoEnPalabras(parseCOPInputToNumber(montoPrestamoInput))}
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <FieldLabel htmlFor="crearcreditomodal-tipo-de-interes" required ayuda="tipoDeInteres" deAyuda="el tipo de interés">Tipo de Interés</FieldLabel>
                      <Selector
                        id="crearcreditomodal-tipo-de-interes"
                        value={tipoInteres}
                        onChange={(v) => setTipoInteres(v as TipoAmortizacion)}
                        etiqueta="Tipo de interés"
                        className="bg-slate-50 p-3 font-medium text-slate-900"
                        opciones={OPCIONES_TIPO_INTERES}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <FieldLabel htmlFor="crearcreditomodal-tasa-de-interes" required>Tasa de Interés (%)</FieldLabel>
                      <input
                        id="crearcreditomodal-tasa-de-interes"
                          type="text"
                          inputMode="decimal"
                          value={tasaInteresInput}
                          onChange={(e) => setTasaInteresInput(e.target.value.replace(/[^0-9.]/g, ''))}
                          className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:border-primary focus:ring-0 font-medium text-slate-900"
                          placeholder="10.0"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="crearcreditomodal-cuotas" required>Cuotas</FieldLabel>
                      <input
                        id="crearcreditomodal-cuotas"
                        type="text"
                        inputMode="numeric"
                        value={cuotasPrestamoInput}
                        onChange={(e) => setCuotasPrestamoInput(e.target.value.replace(/\D/g, ''))}
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:border-primary focus:ring-0 font-medium text-slate-900"
                        placeholder="12"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <FieldLabel htmlFor="crearcreditomodal-frecuencia-de-pago" required ayuda="frecuenciaDePago" deAyuda="la frecuencia de pago">Frecuencia de Pago</FieldLabel>
                      <Selector
                        id="crearcreditomodal-frecuencia-de-pago"
                        value={frecuenciaPago}
                        onChange={(val) => {
                          setFrecuenciaPago(val)
                          setFechaPrimerCobro(getDefaultFirstCollectionDate(val))
                        }}
                        etiqueta="Frecuencia de pago"
                        className="bg-slate-50 p-3 font-medium text-slate-900"
                        opciones={[
                          { value: 'DIARIO', label: 'Diario' },
                          { value: 'SEMANAL', label: 'Semanal' },
                          { value: 'QUINCENAL', label: 'Quincenal' },
                          { value: 'MENSUAL', label: 'Mensual' },
                        ]}
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="crearcreditomodal-fecha-credito" required>Fecha Crédito</FieldLabel>
                      <CampoFecha
                        id="crearcreditomodal-fecha-credito"
                        value={fechaCreditoKey}
                        onChange={(dia) => setFechaCreditoInput(`${dia}T${horaDeCreacion}`)}
                        min={puedeUsarFechaAntiguaCredito ? undefined : hoyBogotaKey}
                        disabled={!puedeUsarFechaAntiguaCredito}
                        className="font-medium"
                      />
                    </div>
                  </div>

                  {calculoPrestamo && (
                    <div className="bg-blue-50 border border-blue-100 rounded-2xl p-5 space-y-4 animate-in zoom-in-95 duration-200">
                      <div className="flex justify-between items-center pb-3 border-b border-blue-200/50">
                        <div className="flex items-center gap-2">
                          <div className="shrink-0 p-1.5 bg-blue-500 rounded-lg text-white">
                            <Calculator className="w-3.5 h-3.5" />
                          </div>
                          <span className="text-[10px] font-black text-blue-800 uppercase tracking-widest">Resumen Financiero</span>
                        </div>
                        <Cifra valor={Number(calculoPrestamo.total)} tamano="grande" as="span" className="font-black text-blue-900" classNameCaja="min-w-0 flex-1 text-right" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="bg-white/50 p-3 rounded-xl border border-blue-100">
                          <div className="text-[10px] text-blue-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                            <Calculator className="w-3 h-3" />
                            Sistema
                          </div>
                          <div className="font-black text-blue-900 text-sm leading-tight">
                            {calculoPrestamo.sistema}
                          </div>
                        </div>
                        <div className="bg-white/50 p-3 rounded-xl border border-blue-100">
                          <div className="text-[10px] text-blue-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                            <Calendar className="w-3 h-3" />
                            Plazo Real
                          </div>
                          <div className="font-black text-blue-900 text-lg">
                            {calculoPrestamo.numCuotas} <span className="text-[10px] font-bold text-blue-600 uppercase tracking-tighter">Pagos {frecuenciaPago.toLowerCase()}s</span>
                          </div>
                        </div>
                        <div className="bg-white/50 p-3 rounded-xl border border-blue-100">
                          <div className="text-[10px] text-blue-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                            <DollarSign className="w-3 h-3" />
                            Interés Total<AyudaContextual ayuda="interesTotal" de="el interés total" tamano="pequeno" />
                          </div>
                          <div className="font-black text-blue-900 text-lg">
                            {formatCurrency(calculoPrestamo.intereses)}
                          </div>
                        </div>
                        <div className="bg-white/50 p-3 rounded-xl border border-blue-100">
                          <div className="text-[10px] text-blue-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                            <DollarSign className="w-3 h-3" />
                            Valor Cuota
                          </div>
                          <div className="font-black text-blue-900 text-lg">
                            {formatCurrency(calculoPrestamo.valorCuota)}
                          </div>
                        </div>
                        {/* La última cuota absorbe el residuo del reparto, así que
                            casi nunca vale lo mismo que las demás. El dato ya se
                            calculaba y no se mostraba: quien vende el crédito
                            cotizaba la cuota normal para todas. Solo aparece
                            cuando de verdad difiere. */}
                        {calculoPrestamo.valorUltimaCuota != null &&
                          calculoPrestamo.valorUltimaCuota !== calculoPrestamo.valorCuota && (
                          <div className="bg-white/50 p-3 rounded-xl border border-blue-100 sm:col-span-2">
                            <div className="text-[10px] text-blue-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                              <DollarSign className="w-3 h-3" />
                              Última cuota (cuota {calculoPrestamo.numCuotas})
                            </div>
                            <div className="font-black text-blue-900 text-lg">
                              {formatCurrency(calculoPrestamo.valorUltimaCuota)}
                            </div>
                            <div className="text-[10px] text-blue-600 font-medium mt-1">
                              Cierra el crédito con el resto del reparto: las cuotas 1 a{' '}
                              {calculoPrestamo.numCuotas - 1} son de {formatCurrency(calculoPrestamo.valorCuota)}.
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="text-[11px] text-blue-600 font-medium italic text-center">
                        Duración: {formatLoanTerm({
                          plazoMeses: calculoPrestamo.meses,
                          cantidadCuotas: calculoPrestamo.numCuotas,
                          frecuenciaPago,
                        })} de crédito.
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="bg-blue-50/50 border border-blue-100 rounded-2xl p-4 flex gap-3 items-start">
                    <Calculator className="w-5 h-5 text-blue-600 mt-0.5" />
                    <p className="text-xs font-medium text-blue-900 leading-relaxed">
                      <strong>{lockVentaContado ? 'Venta de contado:' : 'Venta de Artículos:'}</strong>{' '}
                      {lockVentaContado
                        ? 'Selecciona el cliente y el artículo. No se generan cuotas ni plan de pagos.'
                        : allowVentaContadoOption
                          ? <>Elige crédito por meses o marca <strong>Compra de Contado<AyudaContextual ayuda="ventaDeContado" de="una compra de contado" tamano="pequeno" /></strong>. En contado no se generan cuotas ni plan de pagos.</>
                          : 'Selecciona el artículo, plazo, frecuencia y fecha de primer cobro.'}
                    </p>
                  </div>

                  {puedeMostrarModoVenta && (
                  <div className="mt-3">
                    {/* Grupo de botones: `aria-labelledby`, no `htmlFor`. */}
                    <FieldLabel id="credito-modo-venta" required>
                      Modo de Venta
                    </FieldLabel>
                    <div
                      role="group"
                      aria-labelledby="credito-modo-venta"
                      className="flex items-center gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => { setEsContado(false) }}
                        className={`px-4 py-2 rounded-xl border-2 text-sm font-bold transition-all ${
                          !esContado ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        Crédito
                      </button>
                      <button
                        type="button"
                        onClick={() => { setEsContado(true); setPlanArticuloIndex(null); setFrecuenciaPago('MENSUAL') }}
                        className={`px-4 py-2 rounded-xl border-2 text-sm font-bold transition-all ${
                          esContado ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        Contado
                      </button>
                    </div>
                  </div>
                  )}

                  {esContado && (
                    <fieldset className="my-3">
                      <legend className="mb-2 text-sm font-semibold text-slate-700">Método de pago</legend>
                      <div className="grid grid-cols-2 gap-2">
                        {([
                          { id: 'EFECTIVO', label: 'Efectivo', Icono: Banknote },
                          { id: 'TRANSFERENCIA', label: 'Transferencia', Icono: Landmark },
                        ] as const).map(({ id, label, Icono }) => (
                          <button key={id} type="button" aria-pressed={metodoPago === id} onClick={() => setMetodoPago(id)}
                            className={`flex min-h-11 min-w-0 flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-medium ${metodoPago === id
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
                            <Icono size={16} aria-hidden="true" />
                            <span className="min-w-0 break-words">{label}</span>
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <FieldLabel htmlFor="crearcreditomodal-articulo" required>Artículo</FieldLabel>
                      <SelectorConBusqueda
                        id="crearcreditomodal-articulo"
                        value={articuloSeleccionadoId}
                        onChange={(v) => {
                          setArticuloSeleccionadoId(v)
                          setPlanArticuloIndex(null)
                          setEsContado(Boolean(defaultVentaContado || lockVentaContado))
                        }}
                        etiqueta="Artículo"
                        placeholder="Buscar por nombre o SKU…"
                        className="bg-slate-50"
                        opciones={articulos.map((articulo) => ({
                          value: articulo.id,
                          label: articulo.nombre,
                          detalle: [
                            articulo.codigo ? `SKU: ${articulo.codigo}` : undefined,
                            articulo.categoria,
                            articulo.descripcion,
                          ]
                            .filter(Boolean)
                            .join(' · '),
                        }))}
                      />
                    </div>

                    <div>
                      {!esContado && (
                        <>
                          <FieldLabel htmlFor="crearcreditomodal-plazo-meses" required className="mt-3">Plazo (Meses)</FieldLabel>
                          <p className="mb-2 text-sm font-bold text-slate-700">
                            Plazo del artículo
                            <AyudaContextual
                              ayuda="plazoEnMeses"
                              de="el plazo del artículo"
                              tamano="pequeno"
                            />
                          </p>
                          <Selector
                            id="crearcreditomodal-plazo-meses"
                            value={planArticuloIndex !== null ? String(planArticuloIndex) : ''}
                            onChange={(v) => {
                              setPlanArticuloIndex(v ? parseInt(v) : null)
                            }}
                            disabled={!articuloSeleccionadoId}
                            etiqueta="Plazo del artículo"
                            placeholder="Seleccionar plazo..."
                            className="bg-slate-50 p-3 font-bold text-slate-900"
                            opciones={(articuloSeleccionado?.opcionesCuotas ?? [])
                              .map((op, idx) => ({ op, idx, meses: Number(op.numeroCuotas) }))
                              .filter(({ meses }) => !isNaN(meses))
                              .map(({ op, idx, meses }) => ({
                                value: String(idx),
                                label:
                                  meses +
                                  (meses === 1 ? ' Mes' : ' Meses') +
                                  ' - Total: ' +
                                  formatCurrency(op.precioTotal),
                              }))}
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {!esContado && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <FieldLabel htmlFor="crearcreditomodal-frecuencia-de-pago-2" required ayuda="frecuenciaDePago" deAyuda="la frecuencia de pago">Frecuencia de Pago</FieldLabel>
                        <Selector
                          id="crearcreditomodal-frecuencia-de-pago-2"
                          value={frecuenciaPago}
                          onChange={(val) => {
                            setFrecuenciaPago(val)
                            setFechaPrimerCobro(getDefaultFirstCollectionDate(val))
                          }}
                          etiqueta="Frecuencia de pago"
                          className="bg-slate-50 p-3 font-bold text-slate-900"
                          opciones={[
                            { value: 'DIARIO', label: 'Diaria' },
                            { value: 'SEMANAL', label: 'Semanal' },
                            { value: 'QUINCENAL', label: 'Quincenal' },
                            { value: 'MENSUAL', label: 'Mensual' },
                          ]}
                        />
                      </div>
                      <div>
                        <FieldLabel htmlFor="crearcreditomodal-cuota-inicial" required ayuda="cuotaInicialDeArticulo" deAyuda="la cuota inicial">Cuota Inicial</FieldLabel>
                        <div className="relative">
                          <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
                          <input
                            id="crearcreditomodal-cuota-inicial"
                            type="text"
                            inputMode="numeric"
                            value={cuotaInicialArticuloInput}
                            onChange={(e) => setCuotaInicialArticuloInput(formatCOPInputValue(e.target.value))}
                            className={`w-full pl-10 pr-4 py-3 rounded-xl focus:border-primary focus:ring-0 font-bold text-slate-900 ${
                              cuotaInicialArticuloValida
                                ? 'bg-slate-50 border border-slate-200'
                                : 'bg-red-50 border border-red-300'
                            }`}
                            placeholder="0"
                          />
                        </div>
                        {!cuotaInicialArticuloValida && (
                          <p className="mt-1 text-xs font-semibold text-red-600">
                            Escriba lo que el cliente entrega al llevarse el artículo.
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  <div>
                    <FieldLabel htmlFor="crearcreditomodal-fecha-credito-2" required>{esContado ? 'Fecha de venta' : 'Fecha Crédito'}</FieldLabel>
                    <CampoFecha
                      id="crearcreditomodal-fecha-credito-2"
                      value={fechaCreditoKey}
                      onChange={(dia) => setFechaCreditoInput(`${dia}T${horaDeCreacion}`)}
                      min={puedeUsarFechaAntiguaCredito ? undefined : hoyBogotaKey}
                      disabled={!puedeUsarFechaAntiguaCredito}
                      className="font-bold"
                    />
                  </div>

                  {calculoCreditoArticulo && (
                    <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-5 space-y-4 animate-in zoom-in-95 duration-200">
                      <div className="flex justify-between items-center pb-3 border-b border-emerald-200/50">
                        <div className="flex items-center gap-2">
                          <div className="shrink-0 p-1.5 bg-emerald-500 rounded-lg text-white">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </div>
                          <span className="text-[10px] font-black text-emerald-800 uppercase tracking-widest">{esContado ? 'Precio Contado' : 'A Financiar'}</span>
                        </div>
                        <Cifra valor={Number(esContado ? calculoCreditoArticulo.precioTotal : calculoCreditoArticulo.aFinanciar)} tamano="grande" as="span" className="font-black text-emerald-900" classNameCaja="min-w-0 flex-1 text-right" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="bg-white/50 p-3 rounded-xl border border-emerald-100">
                          <div className="text-[10px] text-emerald-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                            <Calendar className="w-3 h-3" />
                            Cuotas
                          </div>
                          <div className="font-black text-emerald-900 text-lg">
                            {calculoCreditoArticulo.numCuotas} <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-tighter">{esContado ? '' : `x ${frecuenciaPago}`}</span>
                          </div>
                        </div>
                        <div className="bg-white/50 p-3 rounded-xl border border-emerald-100">
                          <div className="text-[10px] text-emerald-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                            <DollarSign className="w-3 h-3" />
                            Valor Cuota
                          </div>
                          <div className="font-black text-emerald-900 text-lg">
                            {formatCurrency(esContado ? calculoCreditoArticulo.precioTotal : calculoCreditoArticulo.valorCuota)}
                          </div>
                        </div>
                        {/* La ultima cuota absorbe el residuo del reparto. En un
                            articulo el residuo llega a ser de casi un peso por
                            cuota, asi que con 180 cuotas diarias la ultima puede
                            estar cientos de pesos por encima. Solo aparece cuando
                            de verdad difiere. */}
                        {!esContado &&
                          calculoCreditoArticulo.valorUltimaCuota != null &&
                          calculoCreditoArticulo.valorUltimaCuota !== calculoCreditoArticulo.valorCuota && (
                          <div className="bg-white/50 p-3 rounded-xl border border-emerald-100 sm:col-span-2">
                            <div className="text-[10px] text-emerald-800 font-bold uppercase mb-1 flex items-center gap-1.5">
                              <DollarSign className="w-3 h-3" />
                              Ultima cuota (cuota {calculoCreditoArticulo.numCuotas})
                            </div>
                            <div className="font-black text-emerald-900 text-lg">
                              {formatCurrency(calculoCreditoArticulo.valorUltimaCuota)}
                            </div>
                            <div className="text-[10px] text-emerald-600 font-medium mt-1">
                              Cierra el credito: las cuotas 1 a {calculoCreditoArticulo.numCuotas - 1} son de{' '}
                              {formatCurrency(calculoCreditoArticulo.valorCuota)}.
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}

              {!(creditType === 'articulo' && esContado) && (
                <div>
                  <FieldLabel htmlFor="crearcreditomodal-fecha-primer-cobro" required>Fecha Primer Cobro</FieldLabel>
                  {(() => {
                    const esFechaPasada = !puedeUsarFechaAntiguaCredito && !!fechaPrimerCobro && fechaPrimerCobro < hoyBogotaKey
                    const esAnteriorFechaCredito = !!fechaPrimerCobro && fechaPrimerCobro < fechaCreditoKey
                    const venceEnDomingo = fechaPrimerCobro
                      ? new Date(fechaPrimerCobro + 'T12:00:00').getDay() === 0
                      : false
                    const inputInvalido = esFechaPasada || esAnteriorFechaCredito
                    return (
                      <div className="space-y-1">
                        <CampoFecha
                          id="crearcreditomodal-fecha-primer-cobro"
                          value={fechaPrimerCobro}
                          onChange={(valorFecha) => setFechaPrimerCobro(valorFecha)}
                          min={puedeUsarFechaAntiguaCredito ? undefined : hoyBogotaKey}
                          className={`w-full px-4 py-3 border rounded-xl focus:ring-0 font-medium text-slate-900 transition-colors ${
                            inputInvalido
                              ? 'border-red-400 bg-red-50 focus:border-red-500'
                              : 'bg-slate-50 border-slate-200 focus:border-primary'
                          }`}
                        />
                        {esFechaPasada && (
                          <p className="text-xs text-red-600 font-semibold flex items-center gap-1">
                            <span>⚠</span> La fecha del primer cobro no puede ser un día pasado.
                          </p>
                        )}
                        {esAnteriorFechaCredito && (
                          <p className="text-xs text-red-600 font-semibold flex items-center gap-1">
                            <span>⚠</span> La fecha del primer cobro no puede ser anterior a la fecha del crédito.
                          </p>
                        )}
                        {venceEnDomingo && (
                          <p className="text-xs text-slate-600">
                            Se conserva el vencimiento pactado. El cobro pasa a la próxima jornada.
                          </p>
                        )}
                        {fechaPrimerCobro && !inputInvalido && frecuenciaPago === 'QUINCENAL' && (
                          <p className="text-xs text-emerald-600 font-semibold flex items-center gap-1">
                            <span>✓</span> Cobro cada <strong>14 días</strong>, siempre un {diaDeLaSemana(fechaPrimerCobro)}. Siguiente: {fechaLegibleDeClave(sumarDiasAClave(fechaPrimerCobro, DIAS_POR_QUINCENA))}
                          </p>
                        )}
                      </div>
                    )
                  })()}
                </div>
              )}

              <div>
                <FieldLabel htmlFor="crearcreditomodal-notas-opcional">Notas (Opcional)</FieldLabel>
                <textarea
                  id="crearcreditomodal-notas-opcional"
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl focus:border-primary focus:ring-0 font-medium text-slate-900 resize-none"
                  rows={3}
                  placeholder="Observaciones adicionales..."
                  value={notasInput}
                  onChange={(e) => setNotasInput(e.target.value)}
                ></textarea>
              </div>

              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="text-xs font-bold text-slate-500 uppercase mb-2">Resumen</div>
                <div className="space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-medium">Tipo:</span>
                    <span className="font-bold text-slate-900">
                      {creditType === 'prestamo'
                        ? 'Préstamo en Efectivo'
                        : esContado
                          ? 'Venta de Contado'
                          : 'Crédito de un Artículo'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600 font-medium">Estado Inicial:</span>
                    <span className="font-bold text-blue-600">
                      {creditType === 'articulo' && esContado ? 'Venta directa' : 'Pendiente de Aprobación'}
                    </span>
                  </div>
                  {creditType === 'prestamo' && (
                    <div className="flex justify-between">
                      <span className="text-slate-600 font-medium">Sistema:</span>
                      <span className="font-bold text-slate-900">
                        {etiquetaTipoInteres(tipoInteres)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
          </div>

          {/* Acciones fijas: en el celular quedan siempre a la vista, sin tener
              que bajar hasta el final del formulario. */}
          <div className="flex shrink-0 gap-3 border-t border-slate-200 bg-slate-50 px-4 py-4 sm:px-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={isSubmitting}
                  className="flex-1 rounded-xl border border-slate-300 bg-white py-3 font-bold text-slate-700 transition-all hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  onClick={async () => {
                    if (isSubmitting) return
                    setIsSubmitting(true)
                    try {
                      const fechaInicioPayload = dateTimeLocalToBogotaOffsetIso(fechaCreditoInput)
                      const payload = creditType === 'prestamo'
                        ? {
                            creditType,
                            clienteCreditoId,
                            monto: parseCOPInputToNumber(montoPrestamoInput),
                            tipoInteres: tipoInteres,
                            tipoAmortizacion: tipoInteres,
                            tasaInteres: Number(tasaInteresInput),
                            cuotas: Number(cuotasPrestamoInput),
                            cantidadCuotas: Number(cuotasPrestamoInput),
                            cuotasTotales: Number(cuotasPrestamoInput),
                            plazoMeses: (calculoPrestamo?.meses && calculoPrestamo.meses > 0) ? calculoPrestamo.meses : 1,
                            frecuenciaPago,
                            fechaInicio: fechaInicioPayload,
                            fechaPrimerCobro,
                            notas: notasInput.trim() || undefined,
                            rutaId: rutaIdEfectiva || undefined,
                          }
                        : {
                            creditType,
                            clienteCreditoId,
                            articuloId: articuloSeleccionadoId,
                            articuloNombre: articuloSeleccionado?.nombre,
                            precioProductoId: articuloSeleccionado
                              ? (
                                  esContado
                                    ? articuloSeleccionado.precioContadoId
                                    : (planArticuloIndex !== null
                                      ? articuloSeleccionado.opcionesCuotas[planArticuloIndex]?.id
                                      : undefined)
                                )
                              : undefined,
                            monto: calculoCreditoArticulo?.precioTotal || 0,
                            cuotaInicialArticulo: parseCOPInputToNumber(cuotaInicialArticuloInput),
                            frecuenciaPago: esContado ? 'MENSUAL' : frecuenciaPago,
                            fechaInicio: fechaInicioPayload,
                            fechaPrimerCobro: esContado ? undefined : fechaPrimerCobro,
                            plazoMeses: esContado ? 1 : mesesPlan,
                            cantidadCuotas: esContado ? 1 : (calculoCreditoArticulo?.numCuotas || 0),
                            ventaContado: esContado ? true : undefined,
                            metodoPago: esContado ? metodoPago : undefined,
                            notas: notasInput.trim() || undefined,
                            rutaId: esContado ? undefined : (rutaIdEfectiva || undefined),
                          }
                      
                      logger.log('[CrearCreditoModal] payload to send:', payload);
                      await onConfirm(payload)
                      handleReset()
                    } catch (error) {
                      console.error('Error al crear crédito:', error)
                    } finally {
                      setIsSubmitting(false)
                    }
                  }}
                  disabled={
                    isSubmitting ||
                    !clienteCreditoId ||
                    (creditType === 'prestamo' ? !montoPrestamoInput : !calculoCreditoArticulo) ||
                    (creditType === 'articulo' && !esContado && !cuotaInicialArticuloValida) ||
                    (!(creditType === 'articulo' && esContado) && !fechaPrimerCobro) ||
                    (fechaPrimerCobro ? fechaPrimerCobro < fechaCreditoKey : false) ||
                    (!puedeUsarFechaAntiguaCredito && fechaPrimerCobro ? fechaPrimerCobro < hoyBogotaKey : false)
                  }
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accion py-3 font-bold text-white shadow-lg shadow-accion/25 transition-all hover:bg-accion-fuerte active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-accion focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Plus className="h-5 w-5" />
                  )}
                  {isSubmitting ? 'Procesando...' : (creditType === 'articulo' && esContado ? 'Registrar venta' : 'Crear crédito')}
                </button>
          </div>
          </div>
        </div>
      </div>
    </Portal>
  )
}
