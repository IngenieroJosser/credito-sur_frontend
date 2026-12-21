'use client';
import { formatFechaBogota } from '@/lib/format-date'

import { mensajeDeError } from '@/lib/mensaje-de-error'
import { coincideConBusqueda } from '@/lib/busqueda-por-palabras';
import React, { useState, useMemo } from 'react';
import { logger } from '@/lib/logger'
import { useRouter, usePathname } from 'next/navigation';
import {
  ArrowLeft, Package, CheckCircle2, Search,
  Plus, Trash2, Calendar, DollarSign, ShoppingBag
} from 'lucide-react';
import { useNotification } from '@/components/providers/NotificationProvider';
import { formatCOPInputValue, formatCurrency, parseCOPInputToNumber, cn } from '@/lib/utils';

import { clientesService, Cliente } from '@/services/clientes-service';
import NuevoClienteModal from '@/components/clientes/NuevoClienteModal';

// --- Tipos y Servicios ---
import { articulosService, Articulo } from '@/services/articulos-service';
import { prestamosService } from '@/services/prestamos-service';
import { resolveCurrentUserId } from '@/lib/creditos/crear-prestamo-payload';
import { obtenerPerfil } from '@/services/autenticacion-service';
import { TipoAmortizacion } from '@/types/enums';
import { repartoConInteresConocido } from '@/lib/creditos/preview-credito';
import { exportService } from '@/services/export-service';
import FieldLabel from '@/components/ui/FieldLabel';
import { idDelPrestamoCreado } from '@/lib/creditos/prestamo-creado';
import { FrecuenciaPago } from '@/types/enums'

import { SkeletonFormulario } from '@/components/ui/Skeleton'
import { Selector } from '@/components/ui/Selector'
import { CampoFecha } from '@/components/ui/CampoFecha'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'
// Esta pantalla declaraba su propia copia de este tipo (la tercera del proyecto: hay
// otra en `lib/types/cobranza.ts`, ensanchada con `| string`). Los valores son los del
// enum, y `crearPrestamo` pide el enum, asi que el literal no le valia y habia que
// castear el cuerpo entero. Ahora se usa `FrecuenciaPago` de `types/enums`.

interface ArticuloSeleccionado extends Articulo {
    cantidad: number;
    precioUnitarioCredito: number;
}

/** El cuerpo que se manda a crear el credito: se DERIVA del propio servicio. */
type CuerpoDelCreditoDeArticulo = Parameters<typeof prestamosService.crearPrestamo>[0]

interface CreacionCreditoArticuloProps {
  isModal?: boolean;
  initialClienteId?: string;
  onClose?: () => void;
  /**
   * Que hacer cuando el credito queda creado. Recibe el cuerpo que se envio, que es lo
   * unico que esta pantalla le pasa (linea 365); el tipo se DERIVA de ahi para que no
   * haya una segunda declaracion.
   */
  onSuccess?: (data?: CuerpoDelCreditoDeArticulo) => void;
}

export default function CreacionCreditoArticulo({ 
  isModal = false, 
  initialClienteId,
  onClose, 
  onSuccess 
}: CreacionCreditoArticuloProps) {
  const { showNotification } = useNotification();
  const router = useRouter();
  const pathname = usePathname();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [animating, setAnimating] = useState(false);

  // Estados del Formulario
  const [clienteId, setClienteId] = useState<string>(initialClienteId || '');
  const [showNuevoClienteModal, setShowNuevoClienteModal] = useState(false);
  const [articulosSeleccionados, setArticulosSeleccionados] = useState<ArticuloSeleccionado[]>([]);
  
  // Configuración del Crédito (Basado en número de pagos según Mock)
  const [mesesPlan, setMesesPlan] = useState<number>(12);

  // Si llega initialClienteId, saltar automáticamente al paso 2 cuando se está en el paso 1
  React.useEffect(() => {
     if (initialClienteId && step === 1) {
       setStep(2);
     }
  }, [initialClienteId]);

  const [frecuenciaPago, setFrecuenciaPago] = useState<FrecuenciaPago>(FrecuenciaPago.DIARIO);
  const [cuotaInicial, setCuotaInicial] = useState<number>(0);
  const [fechaInicio, setFechaInicio] = useState<string>(formatFechaBogota(new Date(), undefined, 'en-CA'));
  
  // Estados UI Auxiliares
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [filtroRiesgo] = useState('TODOS');
  const [busquedaProducto, setBusquedaProducto] = useState('');
  const [filtroCategoria, setFiltroCategoria] = useState('TODAS');
  const [ordenPrecio, setOrdenPrecio] = useState<'asc' | 'desc' | 'none'>('none');
  const [listaClientes, setListaClientes] = useState<Cliente[]>([]);
  const [listaArticulos, setListaArticulos] = useState<Articulo[]>([]);
  const [loadingDatos, setLoadingDatos] = useState(true);
  /**
   * Indica que se está buscando clientes por texto en el backend.
   * Separado de loadingDatos para no mostrar el esqueleto completo.
   */
  const [buscandoClientes, setBuscandoClientes] = useState(false);

  /**
   * El guardado tiene su PROPIO estado, separado de `loadingDatos`.
   *
   * `confirmarCredito` ponia `setLoadingDatos(true)`, y ese es el estado que
   * decide si la pantalla muestra el esqueleto de carga inicial. Resultado: al
   * pulsar «Confirmar y Crear», el formulario entero desaparecia y lo
   * sustituia un esqueleto, como si estuviera cargando de cero.
   *
   * Y el boton seguia activo, asi que dos toques creaban dos creditos.
   */
  const [guardando, setGuardando] = useState(false);
  const [esContado, setEsContado] = useState(false);
  const [notasInput, setNotasInput] = useState('');

  // Cargar datos iniciales
  React.useEffect(() => {
    const cargar = async () => {
      try {
        const [clientes, articulos] = await Promise.all([
          clientesService.obtenerTodos(),
          articulosService.obtenerArticulos()
        ]);
        setListaClientes(clientes);
        setListaArticulos(articulos);
      } catch (error) {
        console.error("Error cargando datos", error);
        showNotification('error', mensajeDeError(error, 'Error al cargar clientes o artículos'));
      } finally {
        setLoadingDatos(false);
      }
    };
    cargar();
  }, []);

  /**
   * Búsqueda remota de clientes cuando hay texto.
   *
   * `obtenerTodos()` sin parámetros solo trae la primera página (100 registros).
   * Con >100 clientes, un cliente de la página 2 no aparece en el selector si
   * la búsqueda filtra localmente sobre esa lista de 100.
   *
   * Cuando el usuario escribe, se busca en el backend con `search=` para que
   * opere sobre el conjunto completo autorizado.
   */
  React.useEffect(() => {
    if (!busquedaCliente.trim()) return
    const timer = setTimeout(async () => {
      setBuscandoClientes(true)
      try {
        const resultados = await clientesService.buscarClientes(busquedaCliente, { limit: 50 })
        setListaClientes(resultados)
      } catch {
        // Silencioso: si falla, el usuario sigue viendo la lista anterior
      } finally {
        setBuscandoClientes(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [busquedaCliente]);

  // --- Lógica Derivada ---

  const clientesFiltrados = useMemo(() => 
    listaClientes.filter(c => {
      const matchNombre = coincideConBusqueda([c.nombres, c.apellidos, c.dni], busquedaCliente);
      const matchRiesgo = filtroRiesgo === 'TODOS' || (c.nivelRiesgo === filtroRiesgo);
      return matchNombre && matchRiesgo;
    }), 
  [busquedaCliente, filtroRiesgo, listaClientes]);

  const clienteSeleccionado = useMemo(() => 
    listaClientes.find(c => String(c.id) === String(clienteId)), 
  [clienteId, listaClientes]);

  const categorias = useMemo(() => {
    const cats = new Set(listaArticulos.map(p => p.categoria));
    return ['TODAS', ...Array.from(cats)];
  }, [listaArticulos]);

  const productosFiltrados = useMemo(() => {
    const filtrados = listaArticulos.filter(p => {
      const matchNombre = coincideConBusqueda([p.nombre, p.codigo, p.categoria], busquedaProducto);
      const matchCategoria = filtroCategoria === 'TODAS' || p.categoria === filtroCategoria;
      return matchNombre && matchCategoria;
    });

    if (ordenPrecio !== 'none') {
      filtrados.sort((a, b) => {
        return ordenPrecio === 'asc' ? a.precioBase - b.precioBase : b.precioBase - a.precioBase;
      });
    }

    return filtrados;
  }, [busquedaProducto, filtroCategoria, ordenPrecio, listaArticulos]);

  // Opciones de plazos (meses) disponibles
  const opcionesMesesDisponibles = useMemo(() => {
    if (esContado) return [];
    if (articulosSeleccionados.length === 0) return [];
    let comunes = articulosSeleccionados[0].opcionesCuotas.map(o => o.numeroCuotas);
    for (let i = 1; i < articulosSeleccionados.length; i++) {
        const opcionesArticulo = articulosSeleccionados[i].opcionesCuotas.map(o => o.numeroCuotas);
        comunes = comunes.filter(c => opcionesArticulo.includes(c));
    }
    return comunes
      .filter(c => typeof c === 'number' && !isNaN(c) && c >= 1)
      .sort((a, b) => a - b);
  }, [articulosSeleccionados, esContado]);

  // Efecto para ajustar meses cuando cambian las opciones disponibles
  React.useEffect(() => {
    if (esContado) return;
    if (opcionesMesesDisponibles.length > 0) {
      if (!opcionesMesesDisponibles.includes(mesesPlan)) {
        setMesesPlan(opcionesMesesDisponibles[0]);
      }
    }
  }, [opcionesMesesDisponibles, mesesPlan, esContado]);

  const resumenFinanciero = useMemo(() => {
    const totalBase = articulosSeleccionados.reduce((sum, item) => sum + (item.precioBase * item.cantidad), 0);
    
    if (esContado) {
      const totalContado = articulosSeleccionados.reduce((sum, item) => {
        const precio = Number(item.precioContado || item.precioBase || 0);
        return sum + (precio * item.cantidad);
      }, 0);
      return {
        totalBase,
        totalFinanciadoBruto: totalContado,
        saldoAFinanciar: Math.max(0, totalContado - cuotaInicial),
        valorCuota: Math.max(0, totalContado - cuotaInicial),
        numeroCuotas: 1,
        meses: 0
      };
    }

    const totalFinanciadoBruto = articulosSeleccionados.reduce((sum, item) => {
      if (!item.opcionesCuotas || item.opcionesCuotas.length === 0) return sum + (item.precioBase * item.cantidad);
      const opcion = item.opcionesCuotas.find(o => o.numeroCuotas === mesesPlan);
      const precioItemTotal = opcion ? opcion.precioTotal : (item.opcionesCuotas[0]?.precioTotal || item.precioBase); 
      return sum + (precioItemTotal * item.cantidad);
    }, 0);

    const saldoAFinanciar = totalFinanciadoBruto - cuotaInicial;
    
    let factorFrecuencia = 1;
    if (frecuenciaPago === FrecuenciaPago.DIARIO) factorFrecuencia = 30;
    else if (frecuenciaPago === FrecuenciaPago.SEMANAL) factorFrecuencia = 4;
    else if (frecuenciaPago === FrecuenciaPago.QUINCENAL) factorFrecuencia = 2;

    const cuotasTotales = Math.ceil(mesesPlan * factorFrecuencia);
    // Mismo reparto que hace el backend: interes 0 (el recargo ya esta en el
    // precio del plan), cuota base truncada y la ultima absorbe el residuo. Antes
    // era `Math.ceil`, un peso mas que lo que se cobra en la mitad de los casos.
    const { valorCuota, valorUltimaCuota } = repartoConInteresConocido(
      TipoAmortizacion.INTERES_SIMPLE,
      saldoAFinanciar,
      0,
      cuotasTotales,
    );

    return {
      totalBase,
      totalFinanciadoBruto,
      saldoAFinanciar,
      valorCuota,
      valorUltimaCuota,
      numeroCuotas: cuotasTotales,
      meses: mesesPlan
    };
  }, [articulosSeleccionados, mesesPlan, cuotaInicial, frecuenciaPago, esContado]);

  const margenEstimado = useMemo(() => {
    const costoTotal = articulosSeleccionados.reduce((sum, item) => {
      const costoUnit = Number((item).costo || 0)
      return sum + (costoUnit * item.cantidad)
    }, 0)

    return Number(resumenFinanciero.totalFinanciadoBruto || 0) - Number(costoTotal || 0)
  }, [articulosSeleccionados, resumenFinanciero.totalFinanciadoBruto])

  /** El articulo del credito, si ya se eligio uno. */
  const articuloElegido = articulosSeleccionados[0]

  // --- Handlers ---

  /**
   * Un credito cubre UN articulo, con su cantidad.
   *
   * ── Por que se cierra aqui ─────────────────────────────────────────────
   *
   * Esta pantalla dejaba elegir varios articulos distintos, y el negocio ya no
   * vende asi (antes se hacian creditos de dos o tres articulos a la vez; hoy
   * no). El problema es que el sistema tampoco puede representarlo: el precio
   * es por producto y plazo —`PrecioProducto(productoId, meses)`— y el
   * prestamo guarda UN `precioProductoId`. De los articulos siguientes no
   * quedaba precio, ni costo, ni descuento de inventario: solo una linea de
   * texto en las notas.
   *
   * Habia un aviso en el paso 4 contandolo. Un aviso que explica un descuadre
   * es peor que no poder provocarlo, sobre todo cuando ya nadie lo necesita.
   *
   * La CANTIDAD si se queda, y ahora funciona de punta a punta: el prestamo
   * lleva `cantidadProducto`, el precio del plan se multiplica por las
   * unidades y el stock se descuenta —y se devuelve al rechazar— por esas
   * mismas unidades.
   */
  const handleAgregarArticulo = (articulo: Articulo) => {
    if (articuloElegido && articuloElegido.id !== articulo.id) {
      return showNotification(
        'warning',
        `Un crédito cubre un solo artículo. Quita ${articuloElegido.nombre} si quieres cambiarlo, o sube la cantidad si son varias unidades del mismo.`,
      )
    }

    setArticulosSeleccionados((prev) => {
      if (!prev.length) {
        return [
          {
            ...articulo,
            cantidad: 1,
            precioUnitarioCredito: articulo.precioBase,
          },
        ]
      }

      // El mismo otra vez: sube la cantidad, sin pasarse del stock.
      return prev.map((p) =>
        p.id === articulo.id
          ? { ...p, cantidad: Math.min(p.cantidad + 1, Math.max(1, p.stock)) }
          : p,
      )
    })
  }

  const handleRemoverArticulo = (id: string) => {
    setArticulosSeleccionados(prev => prev.filter(p => p.id !== id));
  };

  /**
   * Sube o baja la cantidad, sin pasarse de lo que hay en bodega.
   *
   * El tope importa desde que la cantidad se cobra y se descuenta de verdad:
   * sin el, se llegaba al paso 4, se confirmaba y el backend respondia «stock
   * insuficiente» con el formulario ya lleno.
   */
  const handleCambiarCantidad = (id: string, delta: number) => {
    setArticulosSeleccionados(prev => prev.map(p => {
      if (p.id === id) {
        const tope = Math.max(1, Number(p.stock) || 1);
        const nuevaCantidad = Math.min(tope, Math.max(1, p.cantidad + delta));
        return { ...p, cantidad: nuevaCantidad };
      }
      return p;
    }));
  };

  const siguientePaso = () => {
    if (step === 1 && !clienteId)
      return showNotification('warning', 'Seleccione un cliente');
    if (step === 2 && articulosSeleccionados.length === 0)
      return showNotification('warning', 'Elige el artículo del crédito');
    
    setAnimating(true);
    setTimeout(() => {
      setStep(prev => (prev + 1) as 1 | 2 | 3 | 4);
      setAnimating(false);
    }, 200);
  };

  const anteriorPaso = () => {
    if (step > 1) {
      setAnimating(true);
      setTimeout(() => {
        setStep(prev => (prev - 1) as 1 | 2 | 3 | 4);
        setAnimating(false);
      }, 200);
    }
  };

  const confirmarCredito = async () => {
    if (!clienteSeleccionado)
      return showNotification('warning', 'Seleccione un cliente');
    if (articulosSeleccionados.length === 0)
      return showNotification('warning', 'Elige el artículo del crédito');
    if (!esContado && !(cuotaInicial > 0)) {
      return showNotification(
        'warning',
        'Escriba la cuota inicial: en un crédito de artículo es obligatoria.',
      );
    }

    try {
      setGuardando(true);
      
      // Intentar obtener el perfil del usuario actual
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

      /*
       * El backend acepta UN producto por prestamo, con su cantidad.
       *
       * `cantidadProducto` es lo que arregla el fallo de dinero: sin el, el
       * backend recalculaba el monto con el precio de UNA unidad del plan, asi
       * que esta pantalla prometia el total de tres telefonos y se cobraba uno.
       *
       * Varios articulos distintos siguen sin poder representarse; el aviso del
       * paso 4 los nombra.
       */
      const articulo = articulosSeleccionados[0];
      const opcionPlan = esContado ? null : articulo.opcionesCuotas.find(o => o.numeroCuotas === mesesPlan);
      
      const payload = {
        clienteId: clienteId,
        tipoPrestamo: 'ARTICULO',
        productoId: articulo.id,
        cantidadProducto: articulo.cantidad,
        precioProductoId: opcionPlan ? opcionPlan.id : undefined,
        monto: resumenFinanciero.totalFinanciadoBruto,
        tasaInteres: esContado ? 0 : 0,
        tasaInteresMora: 2.0,
        plazoMeses: esContado ? 1 : mesesPlan,
        cantidadCuotas: esContado ? 1 : resumenFinanciero.numeroCuotas,
        frecuenciaPago: esContado ? FrecuenciaPago.MENSUAL : frecuenciaPago,
        fechaInicio: fechaInicio,
        creadoPorId: creadorId,
        cuotaInicial: cuotaInicial,
        notas: `${esContado ? 'Venta de contado' : 'Crédito de artículo'}: ${articulosSeleccionados.map(a => `${a.nombre} (x${a.cantidad})`).join(', ')}${notasInput ? `. ${notasInput}` : ''}`,
        tipoAmortizacion: TipoAmortizacion.INTERES_SIMPLE,
        esContado
      };

      const creado = await prestamosService.crearPrestamo(payload);

      try {
        // `idDelPrestamoCreado` ya descarta el id temporal de la cola, que era
        // lo que estas seis alternativas intentaban cubrir a mano.
        const loanId = idDelPrestamoCreado(creado);

        logger.log('ID rescatado para el PDF: ', loanId);
        if (loanId && !esContado) {
          await exportService.exportContrato(loanId);
        } else if (!creado?.esOffline && !esContado) {
          console.warn('No se encontró el id del prestamo para imprimir contrato.', { creado });
        }
      } catch (err) {
        console.error('Error exportando contrato automáticamente:', err);
      }

      showNotification('success', 'El crédito de artículo ha sido registrado exitosamente.', 'Solicitud Exitosa');
      
      if (onSuccess) {
        onSuccess(payload);
        return;
      }

      router.push('/prestamos');
    } catch (error) {
      console.error('Error al crear crédito de artículo:', error);
      showNotification('error', mensajeDeError(error, 'No se pudo crear el crédito. Verifique los datos.', { operacionFinanciera: true }));
    } finally {
      setGuardando(false);
    }
  };

  const handleClienteCreado = (nuevoCliente: Cliente) => {
    setListaClientes(prev => [nuevoCliente, ...prev]);
    setClienteId(nuevoCliente.id);
    setShowNuevoClienteModal(false);
  };

  const getAvatarColor = (id: string) => {
    const colors = ['bg-blue-100 text-blue-700', 'bg-emerald-100 text-emerald-700', 'bg-amber-100 text-amber-700'];
    const numId = parseInt(String(id).match(/\d+/)?.[0] || '0');
    return colors[numId % 3];
  };

  // Mientras llegan los datos, la pantalla ya tiene la forma que va a tener:
  // sin esto se quedaba en blanco y al cargar pegaba un salto.
  if (loadingDatos) {
    return (
      <div className="p-4 sm:p-6">
        <SkeletonFormulario />
      </div>
    )
  }

  return (
    <div className="bg-slate-50 relative pb-12">
      <div className={cn("relative z-10", isModal ? "pt-0" : "px-8 pt-8")}>
        {/* Header */}
        <div className={cn("mb-8 flex items-center justify-between", isModal && "hidden")}>
          <button
            onClick={() => onClose ? onClose() : router.back()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <ArrowLeft className="w-5 h-5" />
            <span>Volver</span>
          </button>

          {/* Stepper */}
          <div className="flex items-center gap-6">
            <div className="hidden md:flex items-center gap-4">
              {[1, 2, 3, 4].map((num) => (
                <div key={num} className="flex items-center gap-2">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-all duration-300 ${
                    step >= num ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30' : 'border border-slate-300 text-slate-400'
                  }`}>
                    {step > num ? '✓' : num}
                  </div>
                  {num < 4 && (
                    <div className={`w-8 h-px transition-colors duration-300 ${step > num ? 'bg-blue-600' : 'bg-slate-200'}`} />
                  )}
                </div>
              ))}
            </div>
            <div className="text-xs font-bold text-slate-500 px-3 py-1.5 border border-slate-200 rounded-full bg-white">
              Paso {step} de 4
            </div>
          </div>
        </div>

        {!isModal && (
          <div className="mb-8">
            <div className="flex items-center gap-3 mb-1">
              <div className="w-8 h-8 rounded-lg bg-orange-500 flex items-center justify-center shadow-lg shadow-orange-500/30">
                <Package className="w-4 h-4 text-white" />
              </div>
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight">
                <span className="text-blue-600">Nuevo</span> <span className="text-orange-500">Crédito Artículo</span>
              </h1>
            </div>
            <p className="text-slate-500 text-sm pl-11 font-medium">Gestión de financiamiento para electrodomésticos y muebles</p>
          </div>
        )}
      </div>

      <div className={cn("w-full", !isModal && "px-8")}>
          <div className={`transition-opacity duration-300 ${animating ? 'opacity-70' : 'opacity-100'}`}>
            
            {step === 1 && (
              <div className="space-y-6 animate-in slide-in-from-right-4 duration-300">
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                  <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex flex-col md:flex-row gap-4 justify-between items-center">
                    <div className="relative w-full md:w-96">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input 
                        type="text"
                        placeholder="Buscar cliente..."
                        defaultValue={busquedaCliente}
                        onChange={(e) => setBusquedaCliente(e.target.value)}
                        className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium focus:ring-2 focus:ring-blue-500/20"
                      />
                    </div>

                    <button
                        onClick={() => setShowNuevoClienteModal(true)}
                        className="flex items-center gap-2 px-4 py-2 bg-white border border-blue-200 text-primary rounded-xl shadow-sm hover:bg-blue-50 transition-all text-sm font-bold active:scale-95"
                    >
                        <Plus className="w-4 h-4" />
                        Nuevo Cliente
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-100">
                        <tr>
                          <th className="px-6 py-4 font-bold text-slate-700">Cliente</th>
                          <th className="px-6 py-4 font-bold text-slate-700">Identificación</th>
                          {/*
                            * Aquí había una columna «Saldo Disp.» que pintaba
                            * `formatCurrency(10000000)`: diez millones fijos,
                            * iguales para todos los clientes. No es un dato que
                            * el sistema tenga —no existe cupo por cliente en
                            * ninguna parte— sino un número escrito a mano en
                            * una pantalla donde se decide cuánto prestar.
                            *
                            * Se quita, no se pone en cero: un cero ahí diría
                            * «este cliente no tiene cupo», que es otra mentira.
                            */}
                          <th className="px-6 py-4 font-bold text-slate-700 text-right">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {clientesFiltrados.map((cliente) => (
                          <tr 
                            key={cliente.id}
                            onClick={() => setClienteId(cliente.id)}
                            className={`cursor-pointer transition-colors hover:bg-slate-50 ${String(clienteId) === String(cliente.id) ? 'bg-blue-50/50' : ''}`}
                          >
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${getAvatarColor(cliente.id)}`}>
                                  {(cliente.nombres || ' ')[0]}{(cliente.apellidos || ' ')[0]}
                                </div>
                                <div>
                                  <p className="font-bold text-slate-900">{cliente.nombres} {cliente.apellidos}</p>
                                  <p className="text-xs text-slate-500">{cliente.correo}</p>
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-4 text-slate-600 font-medium">{cliente.dni}</td>
                            <td className="px-6 py-4 text-right">
                              <div className={`inline-flex items-center justify-center w-6 h-6 rounded-full transition-all ${
                                String(clienteId) === String(cliente.id) ? 'bg-blue-600 text-white scale-100' : 'border-2 border-slate-200 text-transparent scale-90'
                              }`}>
                                <CheckCircle2 className="w-4 h-4" />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-6 animate-in slide-in-from-right-4 duration-300">
                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-8">
                  <div className="lg:col-span-2 space-y-4">
                    <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
                      <div className="flex flex-col gap-4 mb-4">
                        <div className="buscador-3d">
                          <Search className="icon w-4 h-4" />
                          <input
                            type="text"
                            placeholder="Buscar artículos por nombre, categoría o SKU..."
                            value={busquedaProducto}
                            onChange={(e) => setBusquedaProducto(e.target.value)}
                            className="buscador-3d-input"
                          />
                        </div>
                        
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                          <div className="flex flex-wrap items-center gap-2 w-full">
                            <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide max-w-[calc(100%-120px)]">
                              {categorias.map(cat => (
                                <button
                                  key={cat}
                                  onClick={() => setFiltroCategoria(cat)}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-black whitespace-nowrap transition-all border ${
                                    filtroCategoria === cat
                                      ? 'bg-white text-primary border-primary shadow-sm'
                                      : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  {cat === 'TODAS' ? 'Todas' : cat}
                                </button>
                              ))}
                            </div>
                          </div>
                          
                          <Selector
                            value={ordenPrecio}
                            onChange={(v) => setOrdenPrecio(v as 'asc' | 'desc' | 'none')}
                            etiqueta="Ordenar por precio"
                            className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-600"
                            opciones={[
                              { value: 'none', label: 'Orden: Por Defecto' },
                              { value: 'asc', label: 'Precio: Menor a Mayor' },
                              { value: 'desc', label: 'Precio: Mayor a Menor' },
                            ]}
                          />
                        </div>
                      </div>
                      
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-h-[500px] overflow-y-auto pr-2">
                        {productosFiltrados.map((prod) => (
                          <div key={prod.id} className="p-4 border border-slate-200 rounded-xl hover:border-blue-300 hover:shadow-md transition-all group bg-white">
                            <div className="flex justify-between items-start mb-2">
                              <div className="shrink-0 p-2 bg-slate-100 rounded-lg text-slate-500 group-hover:bg-blue-50 group-hover:text-blue-600 transition-colors">
                                <Package className="w-5 h-5" />
                              </div>
                              <span className="text-[10px] font-bold px-2 py-1 bg-slate-100 rounded-full text-slate-500">{prod.categoria}</span>
                            </div>
                            <h4 className="font-bold text-slate-900 mb-1">{prod.nombre}</h4>
                            {prod.codigo && (
                              <p className="text-[11px] font-mono text-slate-400 mb-1">SKU: {prod.codigo}</p>
                            )}
                            <p className="text-slate-500 text-xs mb-3">Precio Contado: {formatCurrency(prod.precioBase)}</p>
                            <button 
                              onClick={() => handleAgregarArticulo(prod)}
                              className="w-full py-2 bg-white text-primary border border-blue-200 rounded-lg text-xs font-black hover:bg-blue-50 transition-all flex items-center justify-center gap-2 active:scale-95"
                            >
                              <Plus className="w-3 h-3" /> Agregar
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
   
                  <div className="lg:col-span-1">
                    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden sticky top-8">
                      <div className="p-4 bg-slate-50 border-b border-slate-200">
                        <h3 className="font-bold text-slate-900 mb-6 flex items-center gap-2">
                          <ShoppingBag className="w-4 h-4 text-blue-600" />
                          Artículo del crédito
                        </h3>
                      </div>
                      <div className="p-4 space-y-4 max-h-[400px] overflow-y-auto">
                        {articulosSeleccionados.length === 0 ? (
                          <div className="text-center py-8 text-slate-400">
                            <Package className="w-8 h-8 mx-auto mb-2 opacity-50" />
                            <p className="text-sm">Sin artículo elegido</p>
                            <p className="mt-1 text-xs">
                              Un crédito cubre un artículo, con su cantidad.
                            </p>
                          </div>
                        ) : (
                          articulosSeleccionados.map((item) => (
                            <div key={item.id} className="flex gap-3 items-center bg-slate-50 p-3 rounded-xl border border-slate-100">
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold text-slate-900 truncate">{item.nombre}</p>
                                <p className="text-xs text-slate-500">{formatCurrency(item.precioBase)} c/u</p>
                                {/*
                                  * El stock se ensena aqui desde que la
                                  * cantidad se cobra y se descuenta de
                                  * verdad: es el tope, y saberlo antes
                                  * evita llegar al paso 4 y que el backend
                                  * conteste «stock insuficiente».
                                  */}
                                <p className="text-xs font-semibold text-slate-400">
                                  {item.stock} en bodega
                                </p>
                              </div>
                              <div className="flex items-center gap-2 bg-white rounded-lg border border-slate-200 px-1 py-0.5">
                                <button
                                  type="button"
                                  aria-label="Quitar una unidad"
                                  disabled={item.cantidad <= 1}
                                  onClick={() => handleCambiarCantidad(item.id, -1)}
                                  className="w-5 h-5 flex items-center justify-center text-slate-500 transition-colors hover:text-slate-900 disabled:cursor-not-allowed disabled:text-slate-300"
                                >
                                  -
                                </button>
                                <span className="text-xs font-bold w-4 text-center tabular-nums">{item.cantidad}</span>
                                <button
                                  type="button"
                                  aria-label="Añadir una unidad"
                                  disabled={item.cantidad >= Math.max(1, Number(item.stock) || 1)}
                                  onClick={() => handleCambiarCantidad(item.id, 1)}
                                  className="w-5 h-5 flex items-center justify-center text-slate-500 transition-colors hover:text-slate-900 disabled:cursor-not-allowed disabled:text-slate-300"
                                >
                                  +
                                </button>
                              </div>
                              <button aria-label="Eliminar" onClick={() => handleRemoverArticulo(item.id)} className="text-rose-400 hover:text-rose-600 p-1">
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                      <div className="p-4 bg-slate-50 border-t border-slate-200">
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-sm text-slate-500 font-medium">Total Base</span>
                          <span className="text-lg font-bold text-slate-900">{formatCurrency(resumenFinanciero.totalBase)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
   
            {step === 3 && (
              <div className="space-y-8 animate-in slide-in-from-right-4 duration-300">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="space-y-6">
                    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                      <h3 className="font-bold text-slate-900 mb-6 flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-blue-600" />
                        Condiciones
                      </h3>
                      
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <label className="text-xs font-bold text-slate-700 uppercase">Modalidad de Venta</label>
                          <div className="flex gap-4">
                             <button
                               onClick={() => setEsContado(false)}
                               className={`flex-1 py-3 px-4 rounded-xl border-2 font-bold transition-all ${!esContado ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'}`}
                             >
                               Crédito a Cuotas
                             </button>
                             <button
                               onClick={() => setEsContado(true)}
                               className={`flex-1 py-3 px-4 rounded-xl border-2 font-bold transition-all ${esContado ? 'border-emerald-600 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'}`}
                             >
                               Venta de Contado
                             </button>
                          </div>
                        </div>

                        {!esContado && (
                          <>
                            <div className="space-y-2">
                              <label className="text-xs font-bold text-slate-700 uppercase">Plazo (Meses)</label>
                              <Selector
                                value={String(mesesPlan)}
                                onChange={(v) => setMesesPlan(Number(v))}
                                etiqueta="Número de cuotas"
                                disabled={opcionesMesesDisponibles.length === 0}
                                placeholder="Seleccione artículos primero"
                                className="bg-slate-50 font-medium text-slate-900"
                                opciones={opcionesMesesDisponibles.map((m) => ({
                                  value: String(m),
                                  label: m + (m === 1 ? ' Mes' : ' Meses'),
                                }))}
                              />
                        </div>
   
                        <div className="space-y-2">
                          <label className="text-xs font-bold text-slate-700 uppercase">Frecuencia de Pago<AyudaContextual ayuda="frecuenciaDePago" de="la frecuencia de pago" tamano="pequeno" /></label>
                          <Selector
                            value={frecuenciaPago}
                            onChange={(v) => setFrecuenciaPago(v as FrecuenciaPago)}
                            etiqueta="Frecuencia de Pago"
                            className="bg-slate-50 font-medium text-slate-900"
                            opciones={[
                              { value: FrecuenciaPago.DIARIO, label: 'Diario' },
                              { value: FrecuenciaPago.SEMANAL, label: 'Semanal' },
                              { value: FrecuenciaPago.QUINCENAL, label: 'Quincenal' },
                              { value: FrecuenciaPago.MENSUAL, label: 'Mensual' },
                            ]}
                          />
                        </div>
   
                        <div className="space-y-2">
                          <FieldLabel htmlFor="creacioncreditoarticulo-cuota-inicial" required className="text-xs font-bold text-slate-700 uppercase mb-0" ayuda="cuotaInicialDeArticulo" deAyuda="la cuota inicial">Cuota Inicial</FieldLabel>
                          <div className="relative">
                            <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                            <input
                              id="creacioncreditoarticulo-cuota-inicial"
                              type="text"
                              inputMode="numeric"
                              value={cuotaInicial ? formatCOPInputValue(String(cuotaInicial)) : ''}
                              onChange={(e) => setCuotaInicial(parseCOPInputToNumber(e.target.value))}
                              className={`w-full pl-10 pr-4 py-2.5 rounded-xl font-medium text-slate-900 focus:ring-2 focus:ring-blue-500/20 ${
                                cuotaInicial > 0
                                  ? 'border-slate-200 bg-slate-50'
                                  : 'border-red-300 bg-red-50'
                              }`}
                            />
                          </div>
                          {!(cuotaInicial > 0) && (
                            <p className="text-xs font-semibold text-red-600">
                              Escriba lo que el cliente entrega al llevarse el artículo.
                            </p>
                          )}
                        </div>
                      </>
                    )}
   
                        <div className="space-y-2">
                          <label className="text-xs font-bold text-slate-700 uppercase">Fecha del Crédito</label>
                                                    <CampoFecha
                            value={fechaInicio}
                            onChange={(valorFecha) => setFechaInicio(valorFecha)}
                            className="w-full px-4 py-2.5 rounded-xl border-slate-200 bg-slate-50 font-medium text-slate-900 focus:ring-2 focus:ring-blue-500/20"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
   
                  <div className="bg-white p-8 rounded-3xl shadow-[0_20px_50px_rgb(8_112_184_/_7%)] flex flex-col justify-between relative overflow-hidden ring-1 ring-slate-900/5">
                     <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-blue-600 via-blue-500 to-indigo-600"></div>
                     
                     <div>
                       <h4 className="text-slate-500 font-bold uppercase tracking-wider text-xs mb-6">Resumen de Financiación</h4>
                       <div className="space-y-4 mb-8">
                         <div className="flex justify-between items-center text-sm">
                           <span className="text-slate-500">Valor Artículos (Base)</span>
                           <span className="font-medium text-slate-900">{formatCurrency(resumenFinanciero.totalBase)}</span>
                         </div>
                         <div className="flex justify-between items-center text-sm text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-100">
                           <span className="font-medium">Intereses por Cuotas ({resumenFinanciero.numeroCuotas} pagos)</span>
                           <span className="font-bold">+{formatCurrency(resumenFinanciero.totalFinanciadoBruto - resumenFinanciero.totalBase)}</span>
                         </div>
                         <div className="flex justify-between items-center text-lg font-bold border-t border-slate-100 pt-3 text-slate-900">
                           <span>Total Crédito</span>
                           <span>{formatCurrency(resumenFinanciero.totalFinanciadoBruto)}</span>
                         </div>
                         <div className="flex justify-between items-center text-sm text-slate-500">
                           <span>(-) Cuota Inicial</span>
                           <span>{formatCurrency(cuotaInicial)}</span>
                         </div>
                         <div className="flex justify-between items-center text-xl font-black text-blue-600 pt-2">
                           <span>Saldo a Financiar</span>
                           <span>{formatCurrency(resumenFinanciero.saldoAFinanciar)}</span>
                         </div>
                       </div>
                     </div>
   
                     <div className="bg-slate-50 rounded-2xl p-6 border border-slate-100">
                       <p className="text-xs font-bold text-slate-400 uppercase mb-1">Valor Estimado de Cuota</p>
                       <div className="flex items-baseline gap-2">
                         <Cifra
                           valor={resumenFinanciero.valorCuota}
                           tamano="enorme"
                           className="font-black text-slate-900"
                         />
                         <span className="text-sm text-slate-500 font-medium capitalize">/ {frecuenciaPago.toLowerCase()}</span>
                       </div>
                     </div>
                  </div>
                </div>
              </div>
            )}
   
            {step === 4 && (
              <div className="max-w-3xl mx-auto animate-in zoom-in-95 duration-300">
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
                  <div className="p-8 border-b border-slate-100 text-center bg-slate-50/50">
                    <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4">
                      <CheckCircle2 className="w-8 h-8" />
                    </div>
                    <h2 className="text-2xl font-bold text-slate-900 mb-2">Confirmar Crédito</h2>
                  </div>
   
                  <div className="p-8 space-y-8">
                    {/*
                      * Aqui habia un aviso de que el inventario no se ajustaba
                      * solo.
                      *
                      * Contaba que de una venta de varios articulos el sistema
                      * cobraba todo y descontaba una unidad del primero. Las
                      * dos mitades se arreglaron: la cantidad va de punta a
                      * punta (`cantidadProducto`), y elegir varios articulos
                      * distintos ya no se puede —ver `handleAgregarArticulo`—,
                      * porque el negocio no vende asi y el modelo no sabe
                      * representarlo.
                      *
                      * Un aviso que explica un descuadre vale menos que no
                      * poder provocarlo.
                      */}
                    {margenEstimado < 0 && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                        <div className="text-xs font-black uppercase tracking-widest text-amber-800 mb-1">
                          Advertencia
                        </div>
                        <div className="text-sm font-bold text-amber-900">
                          El margen estimado de este crédito es negativo.
                        </div>
                        <div className="mt-2 text-xs font-bold text-amber-800">
                          Margen estimado: {formatCurrency(margenEstimado)}
                        </div>
                      </div>
                    )}

                    {/* Resumen Principal */}
                    <div className="flex flex-col md:flex-row gap-8 pb-8 border-b border-slate-100">
                      <div className="flex-1 space-y-4">
                        <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Cliente</h4>
                        <div className="flex items-center gap-4">
                          <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center font-bold text-slate-600 text-xl border border-slate-200">
                            {(clienteSeleccionado?.nombres || ' ')[0]}
                          </div>
                          <div>
                            <p className="text-lg font-bold text-slate-900">{clienteSeleccionado?.nombres} {clienteSeleccionado?.apellidos}</p>
                            <p className="text-sm text-slate-500 font-medium">{clienteSeleccionado?.dni}</p>
                          </div>
                        </div>
                      </div>
                      
                      <div className="flex-1 space-y-4">
                        <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Plan Seleccionado</h4>
                        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                           <div className="flex items-baseline gap-2 mb-1">
                              <Cifra
                                valor={resumenFinanciero.valorCuota}
                                tamano="grande"
                                className="font-black text-slate-900"
                              />
                              <span className="text-sm font-bold text-slate-500 lowercase">/ {frecuenciaPago.toLowerCase()}</span>
                           </div>
                           <p className="text-xs font-bold text-blue-600 uppercase">{resumenFinanciero.numeroCuotas} Cuotas en Total</p>
                        </div>
                      </div>
                    </div>

                    {/* Detalles Financieros y Artículos */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                       <div className="space-y-4">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-4">Artículos ({articulosSeleccionados.length})</h4>
                          <div className="space-y-3">
                             {articulosSeleccionados.map((item, idx) => (
                                <div key={idx} className="flex justify-between items-start text-sm">
                                   <span className="text-slate-700 font-medium">{item.nombre}</span>
                                   <span className="text-slate-900 font-bold">{formatCurrency(item.precioBase)}</span>
                                </div>
                             ))}
                             <div className="pt-3 border-t border-slate-100 flex justify-between items-center font-bold text-slate-900">
                                <span>Total Base</span>
                                <span>{formatCurrency(resumenFinanciero.totalBase)}</span>
                             </div>
                          </div>
                       </div>

                        <div className="space-y-4">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-4">Detalle del Crédito</h4>
                          <div className="space-y-3 text-sm">
                             <div className="flex justify-between items-center">
                                <span className="text-slate-500">Fecha del Crédito</span>
                                <span className="font-bold text-slate-900">{fechaInicio}</span>
                             </div>
                             <div className="flex justify-between items-center">
                                <span className="text-slate-500">Monto Financiado</span>
                                <span className="font-bold text-slate-900">{formatCurrency(resumenFinanciero.saldoAFinanciar)}</span>
                             </div>
                             <div className="flex justify-between items-center">
                                <span className="text-slate-500">Total a Pagar</span>
                                <span className="font-bold text-emerald-600">{formatCurrency(resumenFinanciero.totalFinanciadoBruto)}</span>
                             </div>
                             
                             <div className="pt-3 border-t border-slate-100 flex flex-col gap-2">
                                <label className="text-xs font-bold text-slate-500 uppercase">Observaciones adicionales</label>
                                <textarea 
                                  value={notasInput}
                                  onChange={(e) => setNotasInput(e.target.value)}
                                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 resize-none"
                                  rows={3}
                                  placeholder="Ej: Entrega inmediata, cliente preferencial..."
                                />
                             </div>

                             <div className="pt-3 border-t border-slate-100 mt-2">
                                <p className="text-xs text-slate-400 leading-relaxed">
                                   Al confirmar, se generará el plan de pagos y se notificará al cliente.
                                </p>
                             </div>
                          </div>
                       </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
   
            <div className="mt-8 flex justify-between items-center pt-8 border-t border-slate-200">
              <button
                onClick={anteriorPaso}
                disabled={step === 1}
                className={`px-6 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold hover:bg-slate-50 transition-colors ${step === 1 ? 'opacity-0 pointer-events-none' : ''}`}
              >
                Anterior
              </button>
              
              <button
                onClick={step < 4 ? siguientePaso : confirmarCredito}
                disabled={guardando}
                className={`px-8 py-2.5 rounded-xl font-black transition-all shadow-sm flex items-center gap-2 border bg-white ${
                  step < 4 ? 'border-slate-200 text-slate-800 hover:bg-slate-50' : 'border-blue-200 text-primary hover:bg-blue-50 shadow-blue-100'
                }`}
              >
                {step < 4 ? 'Siguiente' : guardando ? 'Creando…' : 'Confirmar y Crear'}
                {step < 4 ? <ArrowLeft className="w-4 h-4 rotate-180" /> : <CheckCircle2 className="w-4 h-4" />}
              </button>
            </div>
   
          </div>
        </div>

      {showNuevoClienteModal && (
        <NuevoClienteModal 
            onClose={() => setShowNuevoClienteModal(false)}
            onClienteCreado={handleClienteCreado}
        />
      )}
    </div>
  );
}
