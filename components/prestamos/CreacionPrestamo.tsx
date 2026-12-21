'use client';
import {
  riesgoClienteBadgeClasses,
  riesgoClienteLabel,
} from '@/lib/display-labels'
import { formatFechaBogota } from '@/lib/format-date'
import { usePermission } from '@/hooks/usePermission';

import { mensajeDeError } from '@/lib/mensaje-de-error'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { logger } from '@/lib/logger'
import {
  DollarSign, Percent, Clock,
  CheckCircle,
  PlusCircle,
  ChevronRight, Search, Filter
} from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { formatCurrency, cn, formatMilesCOP, parseCOPInputToNumber } from '@/lib/utils';
import { montoEnPalabras } from '@/lib/dinero';
import { calcularPrestamoPreview, CUOTAS_POR_MES } from '@/lib/creditos/preview-credito';
import { useNotification } from '@/components/providers/NotificationProvider';
import NuevoClienteModal from '@/components/clientes/NuevoClienteModal';
import { clientesService, Cliente } from '@/services/clientes-service';
import { obtenerPerfil } from '@/services/autenticacion-service';
import { prestamosService } from '@/services/prestamos-service';
import { resolveCurrentUserId } from '@/lib/creditos/crear-prestamo-payload';
import { FrecuenciaPago, NivelRiesgo, TipoAmortizacion } from '@/types/enums';
import { OPCIONES_TIPO_INTERES } from '@/lib/creditos/tipos-interes';
import { Selector } from '@/components/ui/Selector'
import { CampoFecha } from '@/components/ui/CampoFecha'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'

// Interfaces alineadas con Prisma (Simuladas para Frontend)

interface FormularioPrestamo {
  clienteId: string;
  montoTotal: number; // monto
  proposito: string; // tipoPrestamo (mapeado o libre)
  tasaInteres: number; // tasaInteres
  duracionMeses: number; // plazoMeses
  cantidadCuotas: number; // cantidad de pagos
  frecuenciaPago: FrecuenciaPago; // frecuenciaPago
  tipoInteres: TipoAmortizacion;
  fechaInicio: string; // fechaInicio
  tasaInteresMora: number; // tasaInteresMora

  // Campos adicionales de negocio (no necesariamente en Prestamo model directo, o calculados)
  cuotaInicial: number; // Puede ser un pago inicial
  esCarteraPrevia: boolean;
  observaciones: string;
}

interface CuotaCalculada {
  numero: number;
  fecha: string;
  capital: number;
  interes: number;
  total: number;
  saldo: number;
}

const calcularCuotasYResumen = (form: FormularioPrestamo) => {
  if (!form.clienteId || form.montoTotal <= 0 || (form.duracionMeses <= 0 && form.cantidadCuotas <= 0)) {
    return {
      cuotas: [] as CuotaCalculada[],
      resumenPrestamo: {
        totalFinanciado: 0,
        totalInteres: 0,
        totalPagar: 0,
        valorCuota: 0,
        tea: 0,
        tae: 0
      }
    };
  }

  // La creación de créditos en efectivo no añade cargos al capital.
  const montoFinanciado = form.montoTotal;

  const tasaMensual = form.tasaInteres / 100;
  const cuotasCalculadas: CuotaCalculada[] = [];
  let saldo = montoFinanciado;

  const factorFrecuencia = CUOTAS_POR_MES;

  // Priorizar cantidadCuotas si el usuario la ingresó, si no calcular desde duracionMeses
  const cuotasTotales = form.cantidadCuotas > 0 
    ? form.cantidadCuotas 
    : Math.ceil(form.duracionMeses * factorFrecuencia[form.frecuenciaPago]);
  
  // Para el cálculo de tasa de periodo, seguimos usando duracionMeses si es posible
  const mesesCalculo = form.duracionMeses > 0 ? form.duracionMeses : (cuotasTotales / factorFrecuencia[form.frecuenciaPago]);
  const tasaPeriodo = tasaMensual / (cuotasTotales / mesesCalculo);

  const preview = calcularPrestamoPreview({
    monto: montoFinanciado, tasa: form.tasaInteres, meses: mesesCalculo,
    cuotas: cuotasTotales, tipoInteres: form.tipoInteres,
  });
  const cuotaFija = preview?.valorCuota ?? 0;
  const totalInteres = preview?.intereses ?? 0;
  const interesBase = Math.floor(totalInteres / cuotasTotales);

  const [year, month, day] = form.fechaInicio.split('-').map(Number);
  const fechaPago = new Date(year, month - 1, day, 12);
  for (let i = 1; i <= cuotasTotales; i++) {
    const esUltima = i === cuotasTotales;
    const interes = esUltima ? totalInteres - interesBase * (cuotasTotales - 1) : interesBase;
    const capitalFinal = esUltima ? saldo : cuotaFija - interes;
    saldo -= capitalFinal;
    if (form.frecuenciaPago === 'DIARIO') {
      do { fechaPago.setDate(fechaPago.getDate() + 1); } while (fechaPago.getDay() === 0);
    } else if (form.frecuenciaPago === 'SEMANAL' || form.frecuenciaPago === 'QUINCENAL') {
      fechaPago.setDate(fechaPago.getDate() + (form.frecuenciaPago === 'SEMANAL' ? 7 : 14));
    } else {
      const ultimoDia = new Date(year, month + i, 0).getDate();
      fechaPago.setFullYear(year, month - 1 + i, Math.min(day, ultimoDia));
    }

    cuotasCalculadas.push({
      numero: i,
      fecha: formatFechaBogota(fechaPago, {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      }),
      capital: Math.trunc(capitalFinal),
      interes: Math.trunc(interes),
      total: Math.trunc(capitalFinal + interes),
      saldo: Math.trunc(Math.max(0, saldo))
    });
  }

  const totalPagar = montoFinanciado + totalInteres;
  const tea = Math.pow(1 + tasaMensual, 12) - 1;
  const tae = Math.pow(1 + tasaPeriodo, cuotasTotales) - 1;

  return {
    cuotas: cuotasCalculadas.slice(0, 6),
    resumenPrestamo: {
      totalFinanciado: montoFinanciado,
      totalInteres: Math.trunc(totalInteres),
      totalPagar: Math.trunc(totalPagar),
      valorCuota: Math.trunc(cuotaFija),
      tea: Number((tea * 100).toFixed(2)),
      tae: Number((tae * 100).toFixed(2))
    }
  };
};

const CreacionPrestamoElegante = ({ initialClienteId, isModal }: { initialClienteId?: string, isModal?: boolean }) => {
  const { showNotification } = useNotification();
  const router = useRouter();
  const pathname = usePathname();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [mostrarNuevoCliente, setMostrarNuevoCliente] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [creandoPrestamo, setCreandoPrestamo] = useState(false);
  const [documentosRespaldo, setDocumentosRespaldo] = useState({
    fotoPerfil: null as File | null,
    documentoFrente: null as File | null,
    documentoReverso: null as File | null,
    comprobanteDomicilio: null as File | null,
  })

  // Evita el aviso de variable sin usar y conserva el estado para una implementación futura
  if (creandoPrestamo && !documentosRespaldo) logger.log(setDocumentosRespaldo);
  
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [filtroRiesgo, setFiltroRiesgo] = useState<NivelRiesgo | 'TODOS'>('TODOS');
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clientesBase, setClientesBase] = useState<Cliente[]>([]);
  /*
   * `clientesRemotos` distingue la lista que trajo el backend (ya buscada
   * por nombre, cédula, teléfono o correo) de la página inicial: solo en
   * la primera se aplica el filtro local de texto, porque volver a filtrar
   * los resultados remotos escondería coincidencias válidas.
   */
  const [clientesRemotos, setClientesRemotos] = useState(false);
  /*
   * El cliente elegido puede no estar en la página inicial ni en los
   * resultados de una búsqueda: se guarda aparte para reinyectarlo en la
   * lista visible y que la selección nunca se pierda al buscar.
   */
  const clienteElegidoRef = useRef<Cliente | null>(null);
  const busquedaClienteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [cargandoClientes, setCargandoClientes] = useState(true);

  const conClienteElegido = (lista: Cliente[]) => {
    // `clienteElegidoRef` y no `form.clienteId`: al elegir, el estado aún
    // no se actualizó en este render y la comparación fallaría.
    const elegio = clienteElegidoRef.current
    return elegio && !lista.some((c) => c.id === elegio.id) ? [...lista, elegio] : lista
  }

  // Cargar clientes desde API
  useEffect(() => {
    const cargarClientes = async () => {
      try {
        const data = await clientesService.obtenerTodos();
        if (Array.isArray(data)) {
          setClientes(data);
          setClientesBase(data);
          // El cliente inicial puede estar fuera de la primera página:
          // se trae aparte para que la tabla pueda mostrar su nombre.
          if (initialClienteId && !data.some((c) => c.id === initialClienteId)) {
            try {
              const elegido = await clientesService.obtenerPorId(initialClienteId)
              clienteElegidoRef.current = elegido
              setClientes((prev) => (prev.some((c) => c.id === elegido.id) ? prev : [...prev, elegido]))
              setClientesBase((prev) => (prev.some((c) => c.id === elegido.id) ? prev : [...prev, elegido]))
            } catch { /* el id sigue viajando en el formulario */ }
          }
        }
      } catch (error) {
        console.error('Error cargando clientes:', error);
      } finally {
        setCargandoClientes(false);
      }
    };
    cargarClientes();
  }, []);

  /**
   * Búsqueda remota de clientes.
   *
   * Con >100 clientes autorizados, la carga inicial solo trae la primera
   * página y el filtro local no encuentra a los clientes de páginas
   * posteriores. Al escribir, se busca en el backend sobre el conjunto
   * completo; al vaciar o elegir, se restaura la lista inicial.
   */
  useEffect(() => {
    if (busquedaClienteTimer.current) clearTimeout(busquedaClienteTimer.current)
    if (!busquedaCliente.trim()) {
      setClientes(conClienteElegido(clientesBase))
      setClientesRemotos(false)
      return
    }
    const consulta = busquedaCliente
    busquedaClienteTimer.current = setTimeout(async () => {
      try {
        const resultados = await clientesService.buscarClientes(consulta, {
          forCredit: true,
          limit: 50,
        })
        setClientes(conClienteElegido(resultados))
        setClientesRemotos(true)
      } catch { /* silencioso: lista anterior */ }
    }, 300)
    return () => {
      if (busquedaClienteTimer.current) clearTimeout(busquedaClienteTimer.current)
    }
  }, [busquedaCliente, clientesBase]);

  const { rol } = usePermission();
  const esAdmin = rol === 'ADMIN' || rol === 'SUPER_ADMINISTRADOR';

  const [form, setForm] = useState<FormularioPrestamo>({
    clienteId: initialClienteId || '',
    montoTotal: 0,
    proposito: 'PERSONAL',
    tasaInteres: 5.0,
    duracionMeses: 1,
    cantidadCuotas: 0,
    frecuenciaPago: FrecuenciaPago.DIARIO,
    tipoInteres: TipoAmortizacion.INTERES_SIMPLE,
    fechaInicio: formatFechaBogota(new Date(), undefined, 'en-CA'),
    tasaInteresMora: 2.0,
    cuotaInicial: 0,
    esCarteraPrevia: false,
    observaciones: ''
  });

  const hoyBogota = formatFechaBogota(new Date(), undefined, 'en-CA');
  const esFechaAnteriorHoy = Boolean(form.fechaInicio) && form.fechaInicio < hoyBogota;

  // Efecto para sugerir cantidad de cuotas según plazo y frecuencia
  // Declarados aquí y no más abajo: el efecto de sugerencia de cuotas usa
  // setCuotasCantidadInput, y tenerlos después dejaba una lectura anterior a
  // la declaración.
  const [montoTotalInput, setMontoTotalInput] = useState('')
  const [plazoMesesInput, setPlazoMesesInput] = useState('1')
  const [cuotasCantidadInput, setCuotasCantidadInput] = useState('')

  useEffect(() => {
    const factorFrecuencia = CUOTAS_POR_MES;
    
    // Solo sugerimos si el usuario no ha puesto una cantidad manual o si cambia el plazo/frecuencia
    // Para simplificar, siempre sugerimos al cambiar plazo o frecuencia, pero el usuario puede sobreescribir
    const sugerencia = Math.ceil(form.duracionMeses * factorFrecuencia[form.frecuenciaPago]);
    setForm(prev => ({ ...prev, cantidadCuotas: sugerencia }));
    setCuotasCantidadInput(sugerencia.toString());
  }, [form.duracionMeses, form.frecuenciaPago]);

  // Si llega initialClienteId, saltar automáticamente al paso 2 cuando se está en el paso 1
  useEffect(() => {
    if (initialClienteId && step === 1) {
      setStep(2);
    }
  }, [initialClienteId]);

  const { resumenPrestamo } = useMemo(() => calcularCuotasYResumen(form), [form]);

  const clienteSeleccionado = conClienteElegido(clientes).find(c => String(c.id) === String(form.clienteId));

  const clientesFiltrados = conClienteElegido(clientes).filter(cliente => {
    /*
     * Con resultados remotos el backend ya buscó por nombre, cédula,
     * teléfono y correo: volver a filtrar por texto escondería las
     * coincidencias que solo aparecen en campos no visibles.
     */
    const cumpleBusqueda = clientesRemotos || coincideConBusqueda(
      [cliente.nombres, cliente.apellidos, cliente.dni],
      busquedaCliente,
    );

    const cumpleFiltro = filtroRiesgo === 'TODOS' || cliente.nivelRiesgo === filtroRiesgo;
    return cumpleBusqueda && cumpleFiltro;
  });

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setForm(prev => ({
      ...prev,
      [name]: name.includes('tasa')
        ? parseFloat(value) || 0
        : name === 'montoTotal' || name === 'cuotaInicial'
          ? parseFloat(value) || 0
          : name === 'duracionMeses'
            ? parseInt(value) || 0
            : value
    }));
  };

  const handleCrearPrestamo = async () => {
    if (!clienteSeleccionado) {
      showNotification('warning', 'Por favor, seleccione un cliente.');
      return;
    }

    setCreandoPrestamo(true);

    try {
      // Intentar obtener el perfil del usuario actual para el creadorId
      let creadorId = resolveCurrentUserId();
      try {
        const userData = localStorage.getItem('user');
        if (!creadorId && userData) {
          creadorId = JSON.parse(userData).id;
        } else if (!creadorId) {
          const perfil = await obtenerPerfil();
          creadorId = perfil.id;
        }
      } catch (err) {
        console.error('Error al obtener usuario creador:', err);
      }

      const payload = {
        clienteId: form.clienteId,
        tipoPrestamo: 'EFECTIVO',
        monto: form.montoTotal,
        tasaInteres: form.tasaInteres,
        tasaInteresMora: form.tasaInteresMora,
        plazoMeses: form.duracionMeses,
        cantidadCuotas: form.cantidadCuotas,
        frecuenciaPago: form.frecuenciaPago,
        fechaInicio: form.fechaInicio,
        creadoPorId: creadorId,
        cuotaInicial: form.cuotaInicial,
        ...(esAdmin && esFechaAnteriorHoy && form.esCarteraPrevia
          ? { esCarteraPrevia: true }
          : {}),
        notas: form.observaciones,
        tipoAmortizacion: form.tipoInteres
      };

      const creado = await prestamosService.crearPrestamo(payload);

      const aprobadoDirecto =
        creado?.estadoAprobacion === 'APROBADO' || creado?.estado === 'ACTIVO';
      showNotification(
        'success',
        aprobadoDirecto
          ? 'El préstamo ha sido creado y aprobado exitosamente.'
          : 'El préstamo ha sido creado exitosamente y está pendiente de aprobación si aplica.',
        'Préstamo Creado',
      );

      let destino = '/admin/prestamos';
      if (pathname?.startsWith('/supervisor')) destino = '/supervisor';
      if (pathname?.startsWith('/coordinador')) destino = '/coordinador/creditos';
      router.push(destino);

    } catch (error) {
      console.error('Error al crear el préstamo:', error);
      showNotification('error', mensajeDeError(error, 'Ocurrió un error al intentar crear el préstamo', { operacionFinanciera: true }), 'Error');
    } finally {
      setCreandoPrestamo(false);
    }
  };

  const handleClienteCreado = (nuevoCliente: Cliente) => {
    setClientes(prev => [nuevoCliente, ...prev]);
    setClientesBase(prev => [nuevoCliente, ...prev]);
    clienteElegidoRef.current = nuevoCliente;
    setForm(prev => ({ ...prev, clienteId: nuevoCliente.id }));
    setMostrarNuevoCliente(false);
  };

  const siguienteStep = () => {
    if (step < 4 && form.clienteId) {
      setAnimating(true);
      setTimeout(() => {
        setStep((step + 1) as 1 | 2 | 3 | 4);
        setAnimating(false);
      }, 200);
    }
  };

  const anteriorStep = () => {
    if (step > 1) {
      setAnimating(true);
      setTimeout(() => {
        setStep((step - 1) as 1 | 2 | 3 | 4);
        setAnimating(false);
      }, 200);
    }
  };

  const getAvatarColor = (id: string) => {
    const colors = ['bg-slate-100', 'bg-slate-200', 'bg-slate-50'];
    const numId = parseInt(String(id).match(/\d+/)?.[0] || '0');
    return colors[numId % 3];
  };

  const handleMontoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    const digits = raw.replace(/\D/g, '')
    if (!digits) {
      setMontoTotalInput('')
      setForm(prev => ({ ...prev, montoTotal: 0 }))
      return
    }

    const value = Number(digits)
    const formatted = formatMilesCOP(value)
    setMontoTotalInput(formatted)
    setForm(prev => ({ ...prev, montoTotal: value }))
  };

  const handlePlazoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    const digits = raw.replace(/\D/g, '')
    if (!digits) {
      setPlazoMesesInput('')
      setForm(prev => ({ ...prev, duracionMeses: 0 }))
      return
    }

    setPlazoMesesInput(digits)
    setForm(prev => ({ ...prev, duracionMeses: Number(digits) }))
  }

  const handleCantidadCuotasChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    const digits = raw.replace(/\D/g, '')
    if (!digits) {
      setCuotasCantidadInput('')
      setForm(prev => ({ ...prev, cantidadCuotas: 0 }))
      return
    }

    setCuotasCantidadInput(digits)
    setForm(prev => ({ ...prev, cantidadCuotas: Number(digits) }))
  }

  return (
    <div className={cn("relative", !isModal && "min-h-screen bg-slate-50 pb-12")}>
      {!isModal && (
        <div className="fixed inset-0 pointer-events-none z-0">
          <div className="fixed inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
          <div className="fixed left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-indigo-500 opacity-20 blur-[100px]"></div>
        </div>
      )}

      <div className={cn("relative z-10 px-0 pt-0", !isModal && "p-8")}>
        <div className="mb-8 flex items-center justify-between">
           <div className="flex items-center gap-6">
            <div className="hidden md:flex items-center gap-4">
              {[1, 2, 3].map((num) => (
                <div key={num} className="flex items-center gap-2">
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold transition-all duration-300 ${step >= num
                      ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30'
                      : 'border border-slate-300 text-slate-400'
                    }`}>
                    {step > num ? '✓' : num}
                  </div>
                  {num < 3 && (
                    <div className={`w-8 h-px transition-colors duration-300 ${step > num ? 'bg-blue-600' : 'bg-slate-200'
                      }`} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="w-full">
          <div className={`space-y-8 transition-opacity duration-300 ${animating ? 'opacity-70' : 'opacity-100'}`}>
              {step === 1 && (
                <div className="space-y-8">
                  <div className="flex items-center justify-between mb-8">
                    <div className="space-y-1">
                      <h2 className="text-xl font-bold text-slate-900">Seleccionar Cliente</h2>
                      <p className="text-slate-500 text-sm font-medium">Elija un cliente existente o cree uno nuevo</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => setMostrarNuevoCliente(true)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-white border border-blue-200 text-primary rounded-lg hover:bg-blue-50 transition-all duration-200 group shadow-sm font-black text-sm active:scale-95"
                      >
                        <PlusCircle className="w-4 h-4" />
                        <span>Nuevo Cliente</span>
                      </button>
                    </div>
                  </div>

                  {mostrarNuevoCliente && (
                    <NuevoClienteModal 
                        onClose={() => setMostrarNuevoCliente(false)}
                        onClienteCreado={handleClienteCreado}
                    />
                  )}

                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                    <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex flex-col md:flex-row gap-4 justify-between items-center">
                      <div className="relative w-full md:w-96">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input 
                          type="text"
                          placeholder="Buscar por nombre o identificación..."
                          value={busquedaCliente}
                          onChange={(e) => setBusquedaCliente(e.target.value)}
                          className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                        />
                      </div>
                      
                      <div className="flex items-center gap-2 w-full md:w-auto">
                        <div className="flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-slate-200">
                          <Filter className="w-4 h-4 text-slate-400" />
                          <Selector
                            value={filtroRiesgo}
                            onChange={(v) => setFiltroRiesgo(v as NivelRiesgo | 'TODOS')}
                            etiqueta="Filtrar por riesgo"
                            className="border-0 bg-transparent px-0 py-0 text-sm font-medium text-slate-700"
                            opciones={[
                              { value: 'TODOS', label: 'Todos los riesgos' },
                              { value: 'VERDE', label: 'Riesgo Bajo (Verde)' },
                              { value: 'AMARILLO', label: 'Riesgo Medio (Amarillo)' },
                              { value: 'ROJO', label: 'Riesgo Alto (Rojo)' },
                            ]}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-100">
                          <tr>
                            <th className="px-6 py-4 font-bold text-slate-700">Cliente</th>
                            <th className="px-6 py-4 font-bold text-slate-700">Identificación</th>
                            <th className="px-6 py-4 font-bold text-slate-700">Teléfono</th>
                            <th className="px-6 py-4 font-bold text-slate-700">Riesgo</th>
                            <th className="px-6 py-4 font-bold text-slate-700 text-right">Acción</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {clientesFiltrados.length > 0 ? (
                            clientesFiltrados.map((cliente) => (
                              <tr 
                                key={cliente.id}
                                onClick={() => {
                                  clienteElegidoRef.current = cliente
                                  setForm(prev => ({ ...prev, clienteId: cliente.id }))
                                }}
                                className={`group cursor-pointer transition-colors hover:bg-slate-50 ${
                                  String(form.clienteId) === String(cliente.id) ? 'bg-blue-50/50' : ''
                                }`}
                              >
                                <td className="px-6 py-4">
                                  <div className="flex items-center gap-3">
                                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-slate-600 text-xs font-bold ${getAvatarColor(cliente.id)}`}>
                                      {(cliente.nombres || ' ')[0]}{(cliente.apellidos || ' ')[0]}
                                    </div>
                                    <div>
                                      <p className="font-bold text-slate-900">{cliente.nombres} {cliente.apellidos}</p>
                                      <p className="text-xs text-slate-500">{cliente.correo}</p>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-6 py-4 font-medium text-slate-600">
                                  {cliente.dni}
                                </td>
                                <td className="px-6 py-4 font-medium text-slate-600">
                                  {cliente.telefono}
                                </td>
                                <td className="px-6 py-4">
                                  {/*
                                    Aqui el distintivo tenia tres ramas para
                                    cuatro valores: `ROJO` y `LISTA_NEGRA`
                                    caian las dos en el mismo rosa, asi que al
                                    elegir a quien prestarle no se distinguia
                                    un atraso grave de una persona a la que se
                                    decidio no prestarle. Y el texto era el
                                    enum tal cual: «LISTA_NEGRA».
                                  */}
                                  <span
                                    className={`inline-flex px-2 py-1 rounded-full text-xs font-bold border ${riesgoClienteBadgeClasses(
                                      cliente.nivelRiesgo,
                                    )}`}
                                  >
                                    {riesgoClienteLabel(cliente.nivelRiesgo)}
                                  </span>
                                </td>
                                <td className="px-6 py-4 text-right">
                                  <div className={`inline-flex items-center justify-center w-6 h-6 rounded-full transition-all ${
                                    String(form.clienteId) === String(cliente.id) 
                                      ? 'bg-blue-600 text-white scale-100 shadow-lg shadow-blue-600/30' 
                                      : 'border-2 border-slate-200 text-transparent scale-90 group-hover:border-slate-300'
                                  }`}>
                                    <CheckCircle className="w-4 h-4" />
                                  </div>
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan={5} className="px-6 py-12 text-center text-slate-500">
                                <div className="flex flex-col items-center gap-3">
                                  <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center">
                                    <Search className="w-6 h-6 text-slate-400" />
                                  </div>
                                  <p className="font-medium">No se encontraron clientes</p>
                                </div>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-8 animate-in slide-in-from-right-4 duration-300">
                  <div className="flex items-center justify-between">
                     <div className="space-y-1">
                      <h2 className="text-xl font-bold text-slate-900">Configuración del Crédito</h2>
                      <p className="text-slate-500 text-sm font-medium">Defina los términos y condiciones</p>
                    </div>
                  </div>

                  <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      <div className="space-y-3">
                        <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                          <DollarSign className="w-4 h-4 text-slate-400" />
                          Monto a Solicitar<AyudaContextual ayuda="montoPrestado" de="el monto a solicitar" tamano="pequeno" />
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            inputMode="numeric"
                            name="montoTotal"
                            value={montoTotalInput}
                            onChange={handleMontoChange}
                            className="w-full pl-4 pr-12 py-3 rounded-xl border-slate-200 bg-slate-50 text-xl font-bold text-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-all"
                            placeholder="1.000.000"
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 font-medium">COP</span>
                        </div>
                        {/*
                          * El importe escrito, debajo del campo.
                          *
                          * Entre los puntos de miles, 1.000.000 y 10.000.000 se
                          * parecen demasiado, y aquí no había NINGÚN tope ni
                          * aviso: un cero de más pasaba al paso 3, al 4, y el
                          * crédito se creaba por diez veces lo previsto.
                          *
                          * Se escribe en palabras en vez de avisar por encima
                          * de una cifra porque para elegir esa cifra haría
                          * falta saber qué es un monto normal, y los datos de
                          * prueba están sembrados con valores uniformes. Esto
                          * no necesita umbral: quien quiso poner un millón lee
                          * «diez millones de pesos» y lo ve.
                          */}
                        {montoEnPalabras(parseCOPInputToNumber(montoTotalInput)) ? (
                          <p className="text-xs font-medium text-slate-500 first-letter:uppercase">
                            {montoEnPalabras(parseCOPInputToNumber(montoTotalInput))}
                          </p>
                        ) : null}
                      </div>

                      <div className="space-y-3">
                        <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                          <Clock className="w-4 h-4 text-slate-400" />
                          Plazo (en Meses)
                        </label>
                        <div className="relative">
                           <input
                            type="text"
                            inputMode="numeric"
                            name="duracionMeses"
                            value={plazoMesesInput}
                            onChange={handlePlazoChange}
                            className="w-full pl-4 pr-16 py-3 rounded-xl border-slate-200 bg-slate-50 text-xl font-bold text-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-all"
                            placeholder="1"
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 font-medium">Meses</span>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
                          <CheckCircle className="w-4 h-4 text-slate-400" />
                          Número de Cuotas
                        </label>
                        <div className="relative">
                           <input
                            type="text"
                            inputMode="numeric"
                            name="cantidadCuotas"
                            value={cuotasCantidadInput}
                            onChange={handleCantidadCuotasChange}
                            className="w-full pl-4 pr-16 py-3 rounded-xl border-slate-200 bg-slate-50 text-xl font-bold text-slate-900 focus:ring-2 focus:ring-blue-500/20 transition-all border-blue-100"
                            placeholder="30"
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 font-medium">Pagos</span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                      <div className="space-y-2">
                        <label className="text-sm font-bold text-slate-700">Tipo de Interés<AyudaContextual ayuda="tipoDeInteres" de="el tipo de interés" tamano="pequeno" /></label>
                        <div className="relative">
                          <Selector
                            name="tipoInteres"
                            value={form.tipoInteres}
                            onChange={(v) =>
                              handleInputChange({
                                target: { name: 'tipoInteres', value: v },
                              } as React.ChangeEvent<HTMLInputElement>)
                            }
                            etiqueta="Tipo de interés"
                            className="font-medium text-slate-900"
                            opciones={OPCIONES_TIPO_INTERES}
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-sm font-bold text-slate-700">Frecuencia de Pago<AyudaContextual ayuda="frecuenciaDePago" de="la frecuencia de pago" tamano="pequeno" /></label>
                        <div className="relative">
                          <Selector
                            name="frecuenciaPago"
                            value={form.frecuenciaPago}
                            onChange={(v) =>
                              handleInputChange({
                                target: { name: 'frecuenciaPago', value: v },
                              } as React.ChangeEvent<HTMLInputElement>)
                            }
                            etiqueta="Frecuencia de pago"
                            className="font-medium text-slate-900"
                            opciones={[
                              { value: FrecuenciaPago.DIARIO, label: 'Diario' },
                              { value: FrecuenciaPago.SEMANAL, label: 'Semanal' },
                              { value: FrecuenciaPago.QUINCENAL, label: 'Quincenal' },
                              { value: FrecuenciaPago.MENSUAL, label: 'Mensual' },
                            ]}
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-sm font-bold text-slate-700">Tasa Interés Mensual</label>
                        <div className="relative">
                          <input
                            type="number"
                            name="tasaInteres"
                            value={form.tasaInteres}
                            onChange={handleInputChange}
                            step="0.1"
                            className="w-full pl-4 pr-8 py-2.5 rounded-xl border-slate-200 bg-white font-medium text-slate-900 focus:ring-2 focus:ring-slate-900/10"
                          />
                          <Percent className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-sm font-bold text-slate-700">Fecha del Crédito</label>
                        <CampoFecha
                          value={form.fechaInicio}
                          onChange={(v) =>
                            handleInputChange({
                              target: { name: 'fechaInicio', value: v },
                            } as React.ChangeEvent<HTMLInputElement>)
                          }
                          name="fechaInicio"
                          className="w-full px-4 py-2.5 rounded-xl border-slate-200 bg-white font-medium text-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        />
                        {esAdmin && esFechaAnteriorHoy && (
                          <label className="mt-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={form.esCarteraPrevia}
                              onChange={(e) =>
                                setForm((prev) => ({
                                  ...prev,
                                  esCarteraPrevia: e.target.checked,
                                }))
                              }
                              className="mt-0.5 rounded border-amber-400 text-amber-700 focus:ring-amber-500"
                            />
                            <span>
                              <span className="font-bold block">
                                Crédito anterior al sistema (cartera previa)
                              </span>
                              No descuenta caja ni inventario actual y no se suma como colocación de hoy.
                            </span>
                          </label>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-8 animate-in slide-in-from-right-4 duration-300">
                  <div className="space-y-1">
                    <h2 className="text-xl font-bold text-slate-900">Documentación y Resumen</h2>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                     <div className="space-y-6">
                        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                           <h3 className="font-bold text-slate-900 mb-4">Resumen Financiero</h3>
                           <div className="space-y-3">
                              <div className="flex justify-between">
                                 <span className="text-slate-500">Monto Financiado</span>
                                 <span className="font-bold">{formatCurrency(resumenPrestamo.totalFinanciado)}</span>
                              </div>
                              <div className="flex justify-between">
                                 <span className="text-slate-500">Total Intereses</span>
                                 <span className="font-bold text-emerald-600">+{formatCurrency(resumenPrestamo.totalInteres)}</span>
                              </div>
                              <div className="h-px bg-slate-100" />
                              <div className="flex justify-between text-lg">
                                 <span className="font-bold">Total a Pagar</span>
                                 <span className="font-bold text-blue-600">{formatCurrency(resumenPrestamo.totalPagar)}</span>
                              </div>
                              <div className="bg-blue-50 p-4 rounded-xl mt-4">
                                 <div className="flex justify-between items-center">
                                    <span className="text-blue-700 font-bold">Cuota {form.frecuenciaPago.toLowerCase()}</span>
                                    <Cifra
                                      valor={resumenPrestamo.valorCuota}
                                      tamano="grande"
                                      classNameCaja="flex-1 text-right"
                                      className="font-black text-blue-900"
                                    />
                                 </div>
                              </div>
                           </div>
                        </div>
                     </div>

                     <div className="space-y-6">
                        <label className="text-sm font-bold text-slate-700">Observaciones</label>
                        <textarea
                          name="observaciones"
                          value={form.observaciones}
                          onChange={handleInputChange}
                          rows={4}
                          className="w-full p-4 rounded-xl border-slate-200 bg-white font-medium text-slate-900 focus:ring-2 focus:ring-slate-900/10 resize-none"
                          placeholder="Detalles adicionales..."
                        />
                     </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-6 border-t border-slate-200">
                <button
                  onClick={anteriorStep}
                  disabled={step === 1}
                  className={`px-6 py-2.5 rounded-xl font-black transition-all border bg-white ${step === 1
                      ? 'text-slate-300 border-slate-100 cursor-not-allowed'
                      : 'text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                >
                  Anterior
                </button>
                
                {step < 3 ? (
                  <button
                    onClick={siguienteStep}
                    disabled={!form.clienteId}
                    className="flex items-center gap-2 px-8 py-2.5 bg-white border border-slate-200 text-slate-800 rounded-xl font-black hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm"
                  >
                    Siguiente
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    onClick={handleCrearPrestamo}
                    disabled={creandoPrestamo}
                    className="flex items-center gap-2 px-8 py-2.5 bg-white border border-blue-200 text-primary rounded-xl font-black hover:bg-blue-50 disabled:opacity-50 transition-all shadow-sm shadow-blue-100"
                  >
                    {creandoPrestamo ? 'Procesando...' : 'Crear Préstamo'}
                    {!creandoPrestamo && <CheckCircle className="w-4 h-4" />}
                  </button>
                )}
              </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CreacionPrestamoElegante;
