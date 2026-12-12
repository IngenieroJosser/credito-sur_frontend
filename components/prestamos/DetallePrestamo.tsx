'use client';

import React, { useId, useState, useMemo, useEffect } from 'react';
import { Calendar, User, FileText, TrendingUp, Package, Image as ImageIcon, ChevronRight, Clock, BarChart3, AlertTriangle, History, Pencil } from 'lucide-react';
import { formatCurrency, cn, resolveMediaUrl } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useNotification } from '@/components/providers/NotificationProvider';
import { prestamosService } from '@/services/prestamos-service';
import { mensajeDeError } from '@/lib/mensaje-de-error';
import ClientePortalModal from '@/components/cliente/ClientePortalModal';
import { getBogotaDateKey, normalizeDateKey } from '@/lib/rutas-core'
import Cifra from '@/components/ui/Cifra'
import CampoFecha from '@/components/ui/CampoFecha'
import AyudaContextual from '@/components/ui/AyudaContextual'
import { estadoVisitaClasses } from '@/lib/display-labels'
import {
  describirArticuloDelCredito,
  tituloDelCredito,
  type ArticuloHistoricoDelCredito,
} from '@/lib/prestamos/articulo-del-credito'
// imports de permiso/servicios de mora removidos: la asignación se hace en Cuentas en Mora

const formatDate = (dateStr: string | undefined | null): string => {
  if (!dateStr) return '—';
  try {
    const key = normalizeDateKey(dateStr)
    if (!key) return String(dateStr)
    const d = new Date(`${key}T12:00:00-05:00`)
    if (isNaN(d.getTime())) return key;
    const day = String(d.getDate()).padStart(2, '0');
    const monthNames = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const month = monthNames[d.getMonth()];
    const year = d.getFullYear();
    return `${day} ${month} ${year}`;
  } catch { return dateStr; }
};

const formatFechaPagoBogota = (dateStr: string | undefined | null): string => {
  if (!dateStr) return '—'
  try {
    const d = new Date(dateStr)
    if (!isNaN(d.getTime())) {
      const key = getBogotaDateKey(d)
      if (key) return formatDate(key)
    }
  } catch {
    // ignore
  }
  return formatDate(dateStr)
}

export interface PrestamoDetalle {
  id: string;
  clienteId: string;
  clienteNombre: string;
  clienteDni: string;
  clienteTelefono?: string;
  clienteDireccion?: string;
  /**
   * Cuando se cargo este credito desde cartera vieja, si fue asi.
   * Null o ausente = credito nacido en el sistema.
   */
  cargaHistoricaEn?: string | null;
  montoPrestamo: number;
  montoTotal: number;
  saldoPendiente: number;
  totalPagado?: number;
  precioVentaArticulo?: number | string | null;
  tasaInteres: number;
  interesTotal?: number;
  /** Interés pactado que ya no se cobrará (abonos extraordinarios, ajustes). */
  interesCondonado?: number;
  capitalPagado?: number;
  interesPagado?: number;
  duracion: string;
  frecuencia: string;
  fechaInicio: string;
  fechaPrimerCobro?: string;
  fechaProximoPago?: string;
  fechaVencimiento: string;
  estado: 'ACTIVO' | 'PAGADO' | 'EN_MORA' | 'PENDIENTE' | 'PENDIENTE_APROBACION' | string;
  tipoAmortizacion?: 'FRANCESA' | 'INTERES_SIMPLE' | 'INTERES_PLANO';
  tipoPrestamo?: 'EFECTIVO' | 'ARTICULO' | string;
  cuotaInicial?: number;
  producto?: string;
  /** Codigo comercial del articulo, cuando la pantalla lo recibio. */
  productoCodigo?: string | null;
  articuloHistorico?: ArticuloHistoricoDelCredito | null;
  soloPruebaHistorica?: boolean;
  productoInfo?: {
    marca?: string;
    modelo?: string;
    categoria?: string;
  };
  garantia?: string;
  notas?: string;
  fotos?: string[];
  pagos?: {
    id?: string;
    numeroPago?: string;
    fechaPago?: string;
    detalles?: {
      montoCapital?: number;
      montoInteres?: number;
      montoInteresMora?: number;
    }[];
  }[];
  cuotas: {
    id?: string;
    numero: number;
    fecha: string;
    /** Vencimiento de la prórroga cuando la cuota está PRORROGADA: es la
     *  fecha que manda para exigibilidad y mora. */
    fechaVencimientoProrroga?: string | null;
    extensionId?: string | null;
    cargoProrroga?: number;
    fechaEfectiva?: string | null;
    monto: number;
    montoPagado?: number;
    montoCapital?: number;
    montoInteres?: number;
    estado: string; // Permitir cualquier string para manejar variaciones de enum
    fechaPago?: string;
    estadoVisita?: string | null;
    notasVisita?: string | null;
    fechaVisita?: string | null;
    rutaVisita?: {
      id: string;
      nombre: string;
      codigo?: string | null;
    } | null;
    cobradorVisita?: string | null;
    /** Quien registro la gestion de ruta; puede ser oficina/supervisor. */
    registradoPorVisita?: string | null;
  }[];
}

interface DetallePrestamoProps {
  prestamo: PrestamoDetalle;
  onCorregirCuota?: () => void;
}

export default function DetallePrestamo({ prestamo, onCorregirCuota }: DetallePrestamoProps) {
  const [activeTab, setActiveTab] = useState<'info' | 'cuotas' | 'documentos'>('cuotas');
  const [showClienteModal, setShowClienteModal] = useState(false);
  const [cuotaPage] = useState(1);
  const CUOTAS_PER_PAGE = Number.MAX_SAFE_INTEGER;
  // Estados de asignación de mora removidos: acción se realiza desde Cuentas en Mora
  const { user } = useAuth();
  const { showNotification } = useNotification();
  const esAdminCuotas = (user?.rol === 'ADMIN' || user?.rol === 'SUPER_ADMINISTRADOR') &&
    Boolean(onCorregirCuota) && prestamo.estado !== 'PERDIDA';
  const [editandoCuota, setEditandoCuota] = useState<{
    id: string; numero: number;
    fecha: string; fechaOriginal: string;
    fechaAbono: string; fechaAbonoOriginal: string; tieneAbono: boolean;
    motivo: string;
  } | null>(null);
  const [guardandoCuota, setGuardandoCuota] = useState(false);

  // La corrección de fecha aplica a cualquier cuota del crédito: las que ya
  // tienen pagos, abonos parciales o prórroga conservan su estado (el backend
  // lo garantiza), así que no hay razón para esconder el botón en el front.
  const cuotaCorregible = (c: (typeof prestamo.cuotas)[number]) =>
    esAdminCuotas && Boolean(c.id);

  const [cargo, setCargo] = useState<{ id: string; motivo: string } | null>(null);
  const cargos = esAdminCuotas && ['ACTIVO', 'EN_MORA'].includes(prestamo.estado)
    ? prestamo.cuotas.filter(c => c.extensionId && Number(c.cargoProrroga) > 0) : [];

  async function reversarCargo() {
    if (!cargo || guardandoCuota || cargo.motivo.trim().length < 10) return;
    setGuardandoCuota(true);
    try {
      const resultado = await prestamosService.reversarCargoProrroga(prestamo.id, cargo.id, cargo.motivo.trim());
      showNotification('success', formatCurrency(resultado.montoReversado), 'Cargo de prórroga revertido');
      setCargo(null);
      onCorregirCuota?.();
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo reversar este cargo.'), 'Prórroga');
    } finally {
      setGuardandoCuota(false);
    }
  }

  async function guardarCorreccionCuota() {
    if (!editandoCuota || guardandoCuota) return;
    if (editandoCuota.motivo.trim().length < 10) {
      showNotification('warning', 'El motivo debe tener al menos 10 caracteres.', 'Corrección de cuota');
      return;
    }
    const cambioVencimiento =
      editandoCuota.fecha !== editandoCuota.fechaOriginal ? editandoCuota.fecha : undefined;
    const cambioAbono =
      editandoCuota.tieneAbono && editandoCuota.fechaAbono !== editandoCuota.fechaAbonoOriginal
        ? editandoCuota.fechaAbono
        : undefined;
    if (!cambioVencimiento && !cambioAbono) {
      showNotification('warning', 'No hay cambios que guardar.', 'Corrección de cuota');
      return;
    }
    setGuardandoCuota(true);
    try {
      await prestamosService.corregirFechaCuota(prestamo.id, editandoCuota.id, {
        ...(cambioVencimiento ? { nuevaFechaVencimiento: cambioVencimiento } : {}),
        ...(cambioAbono ? { nuevaFechaPago: cambioAbono } : {}),
        motivo: editandoCuota.motivo.trim(),
      });
      showNotification('success', `La fecha de la cuota ${editandoCuota.numero} fue corregida.`, 'Cuota actualizada');
      setEditandoCuota(null);
      onCorregirCuota?.();
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo corregir la cuota.'), 'Error');
    } finally {
      setGuardandoCuota(false);
    }
  }

  const isArticle = prestamo.tipoPrestamo?.toUpperCase() === 'ARTICULO';
  const tituloResumen = useId();
  const precioRegistrado = Number(prestamo.precioVentaArticulo);
  const valorArticulo = Number.isFinite(precioRegistrado) && precioRegistrado > 0 ? precioRegistrado : null;
  const inicial = prestamo.cuotaInicial;
  const aFinanciar = valorArticulo !== null && inicial != null && inicial >= 0 && inicial <= valorArticulo
    ? (Math.round(valorArticulo * 100) - Math.round(inicial * 100)) / 100
    : null;
  const capitalNoCoincide = aFinanciar !== null &&
    Math.round(aFinanciar * 100) !== Math.round(prestamo.montoPrestamo * 100);
  const obligacionFinanciada = aFinanciar !== null && prestamo.interesTotal != null
    ? (Math.round(aFinanciar * 100) + Math.round(prestamo.interesTotal * 100)) / 100
    : null;

  // La cabecera nombra el articulo financiado; sin el, el expediente de un
  // televisor y el de una nevera se leen igual.
  const articuloDelCredito = describirArticuloDelCredito({
    producto: prestamo.producto,
    productoCodigo: prestamo.productoCodigo,
    articuloHistorico: prestamo.articuloHistorico,
  });

  const getEstadoColor = (estado: string) => {
    switch (estado) {
      case 'ACTIVO': return 'text-emerald-700 bg-emerald-50 border border-emerald-100';
      case 'PAGADO': case 'PAGADA': return 'text-blue-700 bg-blue-50 border border-blue-100';
      case 'EN_MORA': return 'text-rose-700 bg-rose-50 border border-rose-100';
      case 'PENDIENTE': 
      case 'PENDIENTE_APROBACION':
        return 'text-amber-900 bg-amber-100 border-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.2)] animate-pulse';
      default: return 'text-slate-600 bg-slate-50 border border-slate-100';
    }
  };

  const getCuotaEstadoColor = (estado: string) => {
    switch (estado) {
      case 'PAGADO': case 'PAGADA': return 'text-emerald-700 bg-emerald-50 border border-emerald-100';
      case 'PENDIENTE': return 'text-slate-600 bg-slate-50 border border-slate-100';
      case 'PARCIAL': return 'text-amber-700 bg-amber-50 border border-amber-100';
      case 'VENCIDO': case 'VENCIDA': return 'text-rose-700 bg-rose-50 border border-rose-100';
      default: return 'text-slate-600 bg-slate-50 border border-slate-100';
    }
  };

  const baseFinanciada = Number(prestamo.montoTotal || 0);
  const montoAbonado = baseFinanciada - Number(prestamo.saldoPendiente || 0);

  const progresoPorcentaje = baseFinanciada > 0
    ? Math.round((montoAbonado / baseFinanciada) * 100)
    : 0;

  // Calcular saldo restante acumulado por cuota y detectar cuota actual
  const cuotasConSaldo = useMemo(() => {
    // El acumulador es la cuota mas el saldo que se le calcula: el tipo se DERIVA de la
    // lista que se recorre en vez de declararse aparte.
    type CuotaConSaldo = (typeof prestamo.cuotas)[number] & { saldoRestante: number }
    return prestamo.cuotas.reduce((acc: CuotaConSaldo[], c) => {
      const prevSaldo: number = acc.length === 0 ? prestamo.montoPrestamo : acc[acc.length - 1].saldoRestante;
      const capital = Number(c.montoCapital ?? 0);
      // El saldo siempre decrece cuota a cuota (tanto pagadas como pendientes),
      // para mostrar el saldo proyectado correcto en la tabla de amortización.
      const newSaldo = Math.max(0, prevSaldo - capital);
      acc.push({ ...c, saldoRestante: Math.round(newSaldo * 100) / 100 });
      return acc;
    }, []);
  }, [prestamo.cuotas, prestamo.montoPrestamo]);

  const cuotaActual = useMemo(() => {
    /*
     * La "próxima cuota" es la pendiente con vencimiento efectivo más
     * temprano, no la primera del arreglo: tras una corrección administrativa
     * el número de cuota puede no coincidir con el orden cronológico (una
     * cuota 3 corregida al 15 puede vencer antes que la cuota 2 del 26).
     * El vencimiento efectivo es el de la prórroga cuando existe —la misma
     * regla que usa el backend para mora y exigibilidad.
     */
    const pendientes = cuotasConSaldo.filter((c) => {
      const s = c.estado;
      return s === 'PENDIENTE' || s === 'PARCIAL' || s === 'VENCIDO' || s === 'VENCIDA';
    });
    if (pendientes.length === 0) return cuotasConSaldo[cuotasConSaldo.length - 1];
    const claveEfectiva = (c: (typeof pendientes)[number]) =>
      normalizeDateKey(c.fechaVencimientoProrroga || c.fecha) || '9999-99-99';
    return pendientes.reduce((masTemprana, c) =>
      claveEfectiva(c) < claveEfectiva(masTemprana) ? c : masTemprana,
    );
  }, [cuotasConSaldo]);

  const cuotasPagadas = prestamo.cuotas.filter((c) => c.estado === 'PAGADO' || c.estado === 'PAGADA').length;
  const totalCuotas = prestamo.cuotas.length;
  const progresoCuotas = totalCuotas > 0 ? Math.round((cuotasPagadas / totalCuotas) * 100) : 0;

  const totalesDesdePagos = useMemo(() => {
    const pagos = Array.isArray((prestamo)?.pagos) ? ((prestamo).pagos) : []
    let capital = 0
    let interes = 0
    let interesMora = 0
    for (const p of pagos) {
      const detalles = Array.isArray(p?.detalles) ? p.detalles : []
      for (const d of detalles) {
        capital += Number(d?.montoCapital || 0)
        interes += Number(d?.montoInteres || 0)
        interesMora += Number(d?.montoInteresMora || 0)
      }
    }
    return {
      capitalPagado: capital,
      interesPagado: interes,
      interesMoraPagado: interesMora,
    }
  }, [prestamo])

  const capitalPagadoUI = (() => {
    const v = Number((prestamo)?.capitalPagado ?? 0)
    if (v > 0) return v
    return totalesDesdePagos.capitalPagado
  })()

  const interesPagadoUI = (() => {
    const v = Number((prestamo)?.interesPagado ?? 0)
    if (v > 0) return v
    return totalesDesdePagos.interesPagado
  })()
  const [nowTs, setNowTs] = useState<number>(0);
  useEffect(() => {
    setNowTs(Date.now());
  }, []);

  const hoyBogotaKey = getBogotaDateKey(new Date())

  const { cuotaVencidaDesdeKey, proximoPagoProgramadoKey } = useMemo(() => {
    const cuotas = Array.isArray(prestamo?.cuotas) ? prestamo.cuotas : []
    const unpaid = cuotas.filter((c) => {
      const st = String(c?.estado || '').toUpperCase()
      if (st === 'PAGADA' || st === 'PAGADO' || st === 'ANULADA' || st === 'ANULADO') return false
      return true
    })

    const keys = unpaid
      .map(c => normalizeDateKey(c.fechaVencimientoProrroga || c.fecha))
      .filter(Boolean) as string[]

    const vencidas = keys.filter((k) => !!hoyBogotaKey && k < hoyBogotaKey)
    const futuras = keys.filter((k) => !!hoyBogotaKey && k >= hoyBogotaKey)

    const cuotaVencidaDesdeKey = vencidas.length
      ? vencidas.reduce((min, k) => (k < min ? k : min), vencidas[0])
      : ''

    const proximoPagoProgramadoKey = futuras.length
      ? futuras.reduce((min, k) => (k < min ? k : min), futuras[0])
      : ''

    return { cuotaVencidaDesdeKey, proximoPagoProgramadoKey }
  }, [prestamo.cuotas, hoyBogotaKey])

  const diasMora = (() => {
    const oldestKey = cuotaVencidaDesdeKey
    if (!nowTs || !oldestKey) return 0
    const isDiario = String((prestamo)?.frecuencia || '').toUpperCase() === 'DIARIO'
    if (!isDiario) {
      const parseKeyToBogotaMidday = (key: string) => new Date(`${key}T12:00:00-05:00`)
      const start = parseKeyToBogotaMidday(oldestKey)
      const end = parseKeyToBogotaMidday(hoyBogotaKey)
      if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0
      const diff = Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
      return diff > 0 ? diff : 0
    }

    const parseKeyToBogotaMidday = (key: string) => new Date(`${key}T12:00:00-05:00`)
    const start = parseKeyToBogotaMidday(oldestKey)
    const end = parseKeyToBogotaMidday(hoyBogotaKey)
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0

    // Regla: contar días de mora como los días transcurridos DESPUÉS del vencimiento
    // hasta hoy inclusive, excluyendo domingos (no se cobra).
    let count = 0
    const cur = new Date(start)
    cur.setDate(cur.getDate() + 1)
    while (cur.getTime() <= end.getTime()) {
      if (cur.getDay() !== 0) count++
      cur.setDate(cur.getDate() + 1)
    }
    return count
  })();

  const estadoPrestamoUI = useMemo(() => {
    const st = String(prestamo.estado || '').toUpperCase()
    const dm = Number(diasMora || 0)

    // No deducir el cierre administrativo solo a partir de la cifra mostrada.
    if (
      Number(prestamo?.saldoPendiente || 0) <= 0 &&
      st !== 'ACTIVO' &&
      st !== 'EN_MORA'
    ) {
      return 'PAGADO'
    }

    // Regla UI: si hay días en mora calculados por cuotas vencidas, forzamos EN_MORA
    // aunque el backend todavía marque el préstamo como ACTIVO.
    if (dm > 0) return 'EN_MORA'

    // Si el backend marca EN_MORA pero no hay días calculados (caso borde), bajamos a ACTIVO.
    if (st === 'EN_MORA' && dm <= 0) return 'ACTIVO'
    return st || 'ACTIVO'
  }, [prestamo.estado, diasMora])

  const cuotasConSaldoUI = useMemo(() => {
    return (cuotasConSaldo || []).map((c) => {
      const st = String(c?.estado || '').toUpperCase()
      const vtoKey = normalizeDateKey(c.fechaVencimientoProrroga || c.fecha)
      const esNoPagada = st !== 'PAGADA' && st !== 'PAGADO' && st !== 'ANULADA' && st !== 'ANULADO'
      const esVencidaHoyBackend = (st === 'VENCIDA' || st === 'VENCIDO') && vtoKey && hoyBogotaKey && vtoKey === hoyBogotaKey
      const esVencidaPorFecha = esNoPagada && vtoKey && hoyBogotaKey && vtoKey < hoyBogotaKey

      const estadoUI = esVencidaHoyBackend
        ? 'PENDIENTE'
        : esVencidaPorFecha
          ? 'VENCIDA'
          : c.estado
      return {
        ...c,
        estadoUI,
      }
    })
  }, [cuotasConSaldo, hoyBogotaKey]);

  const cuotaActualUI = useMemo(() => {
    if (!cuotaActual) return cuotaActual
    const st = String((cuotaActual)?.estado || '').toUpperCase()
    const vtoKey = normalizeDateKey((cuotaActual)?.fecha)
    const esNoPagada = st !== 'PAGADA' && st !== 'PAGADO' && st !== 'ANULADA' && st !== 'ANULADO'
    const esVencidaHoyBackend = (st === 'VENCIDA' || st === 'VENCIDO') && vtoKey && hoyBogotaKey && vtoKey === hoyBogotaKey
    const esVencidaPorFecha = esNoPagada && vtoKey && hoyBogotaKey && vtoKey < hoyBogotaKey
    const estadoUI = esVencidaHoyBackend
      ? 'PENDIENTE'
      : esVencidaPorFecha
        ? 'VENCIDA'
        : (cuotaActual).estado
    return {
      ...(cuotaActual),
      estadoUI,
    }
  }, [cuotaActual, hoyBogotaKey])
  // No mostrar monto sugerido de mora aquí; se asigna desde Cuentas en Mora

  return (
    <div className="w-full p-6 md:p-8 space-y-8">
      {/* 1. Header: Datos del Cliente (Full Width) */}
      <div className="bg-white rounded-[2rem] p-6 shadow-sm border border-slate-100 relative overflow-hidden">
        <div className="absolute top-0 right-0 p-4 opacity-10 pointer-events-none">
          <User className="w-32 h-32 text-slate-900" />
        </div>
        <div className="relative z-10">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
             <div className="flex items-center gap-4">
                <div className={cn(
                  "p-3 rounded-2xl shadow-sm border",
                  isArticle ? "bg-orange-50 border-orange-100 text-orange-600" : "bg-blue-50 border-blue-100 text-blue-600"
                )}>
                  {isArticle ? <Package className="w-6 h-6" /> : <TrendingUp className="w-6 h-6" />}
                </div>
                <div>
                   <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">
                     {tituloDelCredito(isArticle, articuloDelCredito)}
                     {isArticle && articuloDelCredito.codigo && (
                       <span className="ml-2 font-bold text-slate-400 normal-case tracking-normal">
                         Código {articuloDelCredito.codigo}
                       </span>
                     )}
                   </h3>
                   <button onClick={() => setShowClienteModal(true)} className="group flex items-center gap-2 text-left">
                     <h2 className="text-2xl md:text-3xl font-black text-slate-900 group-hover:text-blue-600 transition-colors">
                       {prestamo.clienteNombre}
                     </h2>
                     <ChevronRight className="w-5 h-5 text-slate-300 group-hover:text-blue-600 transition-colors" />
                   </button>
                </div>
             </div>
             <span className={cn("px-4 py-1.5 rounded-full text-xs font-black tracking-widest uppercase border", getEstadoColor(estadoPrestamoUI))}>
                {estadoPrestamoUI === 'PENDIENTE_APROBACION' ? 'Pendiente de Aprobación' : (String(estadoPrestamoUI || '')).replace(/_/g, ' ')}
             </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
             <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
               <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Documento ID</span>
               <span className="text-sm font-bold text-slate-700 block">{prestamo.clienteDni}</span>
             </div>
             <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
               <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Teléfono</span>
               <span className="text-sm font-bold text-slate-700 block break-all">{prestamo.clienteTelefono || 'No registrado'}</span>
             </div>
             <div className="md:col-span-2 p-4 bg-slate-50 rounded-2xl border border-slate-100">
               <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Dirección</span>
               <span className="text-sm font-bold text-slate-700 block">{prestamo.clienteDireccion || 'No registrada'}</span>
             </div>
          </div>
        </div>
      </div>

      <section aria-labelledby={tituloResumen}>
        <h3 id={tituloResumen} className="text-sm font-black text-slate-900 flex items-center gap-2 mb-4">
          <Package className="w-5 h-5 text-blue-600" />
          Resumen de la Cuenta
        </h3>
        {isArticle && (
          <>
            {/* Las mismas tarjetas que el resto del resumen: misma caja,
                misma etiqueta y misma cifra. Antes eran una lista <dl> con
                otro radio, otro tamaño de letra y otro alto, y se veian
                como de otro componente. */}
            <dl className="grid grid-cols-2 gap-4 xl:grid-cols-3">
              {([
                ['Valor del artículo', valorArticulo, 'text-slate-900'],
                ['Cuota inicial', inicial, 'text-slate-900'],
                ['A financiar', aFinanciar, 'text-slate-900'],
                ['Interés total', prestamo.interesTotal, 'text-amber-700'],
                ['Total de la obligación financiada', obligacionFinanciada, 'text-slate-900'],
                ['Abonado a la fecha', prestamo.totalPagado, 'text-emerald-700'],
                ['Saldo pendiente', prestamo.saldoPendiente, 'text-rose-600'],
              ] as const).map(([etiqueta, valor, color]) => (
                <div key={etiqueta} className="flex min-w-0 flex-col justify-between h-28 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">{etiqueta}</dt>
                  <dd><Cifra valor={valor} tamano="grande" className={cn('font-bold', color)} /></dd>
                </div>
              ))}
            </dl>
            {valorArticulo === null ? (
              <p role="status" className="mt-3 text-sm text-slate-600">No hay un precio de venta pactado registrado.</p>
            ) : capitalNoCoincide ? (
              <p role="status" className="mt-3 text-sm text-amber-800">
                El precio menos la inicial no coincide con el capital registrado. Verifique el acuerdo y el plan de cuotas antes de corregirlos.
              </p>
            ) : null}
          </>
        )}
        <div className={cn('grid grid-cols-2 gap-4 xl:grid-cols-3', isArticle && 'mt-4')}>
          {!isArticle && <>
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28">
             <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Monto Prestado</span>
             <Cifra
               valor={prestamo.montoPrestamo}
               tamano="grande"
               className="font-bold text-slate-900 tracking-tight"
             />
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28">
             <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest inline-flex items-center gap-1">
               Tipo de Interés
               <AyudaContextual ayuda="tipoDeInteres" de="el tipo de interés" tamano="pequeno" />
             </span>
             <p className="text-lg font-bold text-slate-900 tracking-tight">
               {prestamo.tipoAmortizacion === 'FRANCESA'
                 ? 'Amortización'
                 : prestamo.tipoAmortizacion === 'INTERES_PLANO'
                   ? 'Amortización'
                   : 'Interés Simple'}
             </p>
          </div>

          {/* Abonado */}
          <div className="bg-emerald-50/50 p-5 rounded-2xl border border-emerald-100 shadow-sm flex flex-col justify-between h-28">
             <div className="flex justify-between items-start">
               <span className="text-[10px] font-black text-emerald-600/70 uppercase tracking-widest inline-flex items-center gap-1">
                 Abonado a la Fecha
                 <AyudaContextual ayuda="abonadoALaFecha" de="lo abonado a la fecha" tamano="pequeno" />
               </span>
               <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">{progresoPorcentaje}%</span>
             </div>
             <Cifra
               valor={montoAbonado}
               tamano="grande"
               className="font-bold text-emerald-700 tracking-tight"
             />
          </div>

          {/* Saldo Pendiente */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28">
             <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest inline-flex items-center gap-1">
               Saldo Pendiente
               <AyudaContextual ayuda="saldoPendiente" de="el saldo pendiente" tamano="pequeno" />
             </span>
             <Cifra
               valor={prestamo.saldoPendiente}
               tamano="grande"
               className="font-bold text-rose-600 tracking-tight"
             />
          </div>

          {/* Interés Total */}
          <div className="bg-amber-50/50 p-5 rounded-2xl border border-amber-100 shadow-sm flex flex-col justify-between h-28">
             <span className="text-[10px] font-black text-amber-600/70 uppercase tracking-widest inline-flex items-center gap-1">
               Interés Total
               <AyudaContextual ayuda="interesTotal" de="el interés total" tamano="pequeno" />
             </span>
             <Cifra
               valor={prestamo.interesTotal || 0}
               tamano="grande"
               className="font-bold text-amber-700 tracking-tight"
             />
             {(prestamo.interesCondonado ?? 0) > 0 && prestamo.interesTotal != null && (
               <p className="mt-1 text-[10px] font-semibold text-amber-700/80">
                 Vigente {formatCurrency(Math.max(0, prestamo.interesTotal - (prestamo.interesCondonado ?? 0)))}
                 {' '}· {formatCurrency(prestamo.interesCondonado ?? 0)} condonado
               </p>
             )}
          </div>

          {/* Capital Pagado */}
          <div className="bg-blue-50/50 p-5 rounded-2xl border border-blue-100 shadow-sm flex flex-col justify-between h-28">
             <span className="text-[10px] font-black text-blue-600/70 uppercase tracking-widest inline-flex items-center gap-1">
               Capital Pagado
               <AyudaContextual ayuda="capitalPagado" de="el capital pagado" tamano="pequeno" />
             </span>
             <Cifra
               valor={capitalPagadoUI || 0}
               tamano="grande"
               className="font-bold text-blue-700 tracking-tight"
             />
          </div>

          {/* Interés Pagado */}
          <div className="bg-violet-50/50 p-5 rounded-2xl border border-violet-100 shadow-sm flex flex-col justify-between h-28">
             <span className="text-[10px] font-black text-violet-600/70 uppercase tracking-widest inline-flex items-center gap-1">
               Interés Pagado
               <AyudaContextual ayuda="interesPagado" de="el interés pagado" tamano="pequeno" />
             </span>
             <Cifra
               valor={interesPagadoUI || 0}
               tamano="grande"
               className="font-bold text-violet-700 tracking-tight"
             />
          </div>

          </>}
          {/* Frecuencia (now Row 2) */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28">
             <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-blue-50 flex items-center justify-center text-blue-600 shrink-0">
                   <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                   <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Frecuencia Pago<AyudaContextual ayuda="frecuenciaDePago" de="la frecuencia de pago" tamano="pequeno" /></span>
                   <span className="text-lg font-bold text-slate-900 capitalize block leading-none mt-1">{prestamo.frecuencia}</span>
                </div>
             </div>
          </div>

          {/* Fecha Inicio */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28">
             <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-purple-50 flex items-center justify-center text-purple-600 shrink-0">
                   <Calendar className="w-4 h-4" />
                </div>
                <div>
                   <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Fecha Inicio<AyudaContextual ayuda="fechaInicio" de="la fecha de inicio" tamano="pequeno" /></span>
                   <span className="text-lg font-bold text-slate-900 block leading-none mt-1">{formatDate(prestamo.fechaInicio)}</span>
                </div>
             </div>
          </div>

          {/* Cuota vencida / Próximo pago programado */}
          {cuotaVencidaDesdeKey ? (
            <div className="bg-rose-50/60 p-5 rounded-2xl border border-rose-200 shadow-sm flex flex-col justify-between h-28">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600 shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-black text-rose-700/80 uppercase tracking-widest block">
                    Cuota vencida desde<AyudaContextual ayuda="cuotaVencidaDesde" de="la cuota vencida" tamano="pequeno" />
                  </span>
                  <span className="text-lg font-bold text-rose-900 block leading-none mt-1">
                    {formatDate(cuotaVencidaDesdeKey)}
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {proximoPagoProgramadoKey ? (
            <div className="bg-blue-50/50 p-5 rounded-2xl border border-blue-100 shadow-sm flex flex-col justify-between h-28">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-black text-blue-600/70 uppercase tracking-widest block">
                    Próximo pago programado
                  </span>
                  <span className="text-lg font-bold text-blue-900 block leading-none mt-1">
                    {formatDate(proximoPagoProgramadoKey)}
                  </span>
                </div>
              </div>
            </div>
          ) : (prestamo.fechaPrimerCobro ? (
            <div className="bg-blue-50/50 p-5 rounded-2xl border border-blue-100 shadow-sm flex flex-col justify-between h-28">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-black text-blue-600/70 uppercase tracking-widest block">
                    Primer cobro<AyudaContextual ayuda="primerCobro" de="el primer cobro" tamano="pequeno" />
                  </span>
                  <span className="text-lg font-bold text-blue-900 block leading-none mt-1">
                    {formatDate(prestamo.fechaPrimerCobro)}
                  </span>
                </div>
              </div>
            </div>
          ) : null)}

          {/* Fecha Vencimiento */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28">
             <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-orange-50 flex items-center justify-center text-orange-600 shrink-0">
                   <Calendar className="w-4 h-4" />
                </div>
                <div>
                   <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Vencimiento</span>
                   <span className="text-lg font-bold text-slate-900 block leading-none mt-1">{formatDate(prestamo.fechaVencimiento)}</span>
                </div>
             </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28 min-w-0">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest inline-flex items-center gap-1 min-w-0 leading-tight">
                {/* El texto va en su propio span con min-w-0: como item flex
                    su min-width:auto le impedía encogerse y «Interés por Mora»
                    se salía de la tarjeta en vez de partirse en dos líneas. */}
                <span className="min-w-0 break-words">Interés por Mora</span>
                <AyudaContextual ayuda="interesPorMora" de="el interés por mora" tamano="pequeno" />
              </span>
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            </div>
            <p className="text-2xl font-black text-rose-600 tracking-tight">—</p>
            <div className="min-w-0">
              <span className="text-[10px] font-bold text-slate-500 block">Días en mora: {diasMora}</span>
              <span className="text-[10px] font-medium text-slate-400 break-words">Gestionar en Cuentas en Mora</span>
            </div>
          </div>
        </div>
      </section>

      {/* Tabs de Navegación */}
      <div className="border-b border-slate-200">
        <nav className="flex space-x-8">
          <button
            onClick={() => setActiveTab('cuotas')}
            className={cn(
              "py-4 px-1 inline-flex items-center gap-2 border-b-2 font-bold text-sm transition-colors",
              activeTab === 'cuotas'
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
            )}
          >
            <Calendar className="h-4 w-4" />
            Plan de Pagos
          </button>
          <button
            onClick={() => setActiveTab('info')}
            className={cn(
              "py-4 px-1 inline-flex items-center gap-2 border-b-2 font-bold text-sm transition-colors",
              activeTab === 'info'
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
            )}
          >
            <FileText className="h-4 w-4" />
            Detalles y Garantía
          </button>
          <button
            onClick={() => setActiveTab('documentos')}
            className={cn(
              "py-4 px-1 inline-flex items-center gap-2 border-b-2 font-bold text-sm transition-colors",
              activeTab === 'documentos'
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
            )}
          >
            <ImageIcon className="h-4 w-4" />
            Documentos ({prestamo.fotos?.length || 0})
          </button>
        </nav>
      </div>

      {/* Contenido de Tabs */}
      <div className="min-h-[300px]">
        {activeTab === 'cuotas' && (
          <div className="space-y-4">
            {/*
              Sin esto, un credito traido de cartera vieja se ve exactamente
              igual que uno normal: cuotas en PAGADA y ni un recibo detras.
              Quien lo mire va a pensar que se perdieron pagos.
            */}
            {prestamo.cargaHistoricaEn ? (
              <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <History className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 text-sm text-amber-900">
                  <p className="font-bold">Crédito cargado desde el histórico</p>
                  <p className="mt-1 leading-relaxed">
                    Se importó el{' '}
                    {formatDate(prestamo.cargaHistoricaEn)} como cartera que ya se venía
                    cobrando. Las cuotas marcadas como pagadas vienen de esa carga:{' '}
                    <strong>no tienen pagos ni recibos en el sistema</strong>, porque se
                    cobraron antes de que existiera. Tampoco aparecen en el recaudo de
                    días anteriores ni en los movimientos de caja.
                  </p>
                  <p className="mt-1 leading-relaxed">
                    El saldo, las cuotas pendientes y el estado del crédito sí son
                    correctos: es a partir de aquí que se cobra.
                  </p>
                </div>
              </div>
            ) : null}

            {/* Tarjeta de Amortización - Cuota Actual */}
            {cuotaActual && (
              <div className="bg-white border-2 border-blue-100 rounded-2xl p-5 relative overflow-hidden shadow-sm">
                <div className="absolute top-0 right-0 opacity-[0.03] pointer-events-none">
                  <BarChart3 className="w-40 h-40 -mt-4 -mr-4 text-blue-600" />
                </div>
                <div className="relative z-10">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-full bg-blue-50 flex items-center justify-center">
                        <BarChart3 className="w-4 h-4 text-blue-600" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-500 uppercase tracking-widest">
                          {prestamo.tipoAmortizacion === 'FRANCESA' ? 'Amortización' : 'Plan de Pagos'}
                        </h4>
                        <p className="text-sm font-bold text-slate-900">Cuota #{cuotaActualUI?.numero} de {totalCuotas}</p>
                      </div>
                    </div>
                    <span className={cn(
                      "px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wide",
                      (cuotaActualUI?.estadoUI === 'VENCIDO' || cuotaActualUI?.estadoUI === 'VENCIDA') ? 'bg-rose-100 text-rose-700 border border-rose-200' :
                      cuotaActualUI?.estadoUI === 'PARCIAL' ? 'bg-amber-100 text-amber-700 border border-amber-200' :
                      (cuotaActualUI?.estadoUI === 'PAGADO' || cuotaActualUI?.estadoUI === 'PAGADA') ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' :
                      'bg-blue-100 text-blue-700 border border-blue-200'
                    )}>
                      {(cuotaActualUI?.estadoUI === 'PAGADO' || cuotaActualUI?.estadoUI === 'PAGADA') ? 'Completado' : (cuotaActualUI?.estadoUI === 'VENCIDO' || cuotaActualUI?.estadoUI === 'VENCIDA') ? 'Vencida' : 'Próxima cuota'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                    <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                        {(cuotaActualUI?.estadoUI === 'VENCIDO' || cuotaActualUI?.estadoUI === 'VENCIDA')
                          ? 'Cuota Vencida'
                          : 'Próxima Cuota'}
                      </span>
                      <span className="text-sm font-bold text-slate-900">{formatDate(cuotaActual.fecha)}</span>
                    </div>
                    <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Cuota</span>
                      {/* Sin `montoNominal`: ese campo solo lo arma la respuesta de RUTAS
                          para la cuota objetivo (routes.service.ts:823), no viene en las
                          cuotas del credito que pinta esta tabla. */}
                      <span className="text-lg font-bold text-slate-900">{formatCurrency(
                        Number(cuotaActual?.monto ?? (Number(cuotaActual?.montoCapital || 0) + Number(cuotaActual?.montoInteres || 0)))
                      )}</span>
                    </div>
                    <div className="bg-blue-50 rounded-2xl p-3 border border-blue-100">
                      <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider block">Capital</span>
                      <span className="text-lg font-bold text-blue-700">{cuotaActual.montoCapital != null ? formatCurrency(cuotaActual.montoCapital) : '-'}</span>
                    </div>
                    <div className="bg-violet-50 rounded-2xl p-3 border border-violet-100">
                      <span className="text-[10px] font-bold text-violet-600 uppercase tracking-wider block">Interés</span>
                      <span className="text-lg font-bold text-violet-700">{cuotaActual.montoInteres != null ? formatCurrency(cuotaActual.montoInteres) : '-'}</span>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Progreso</span>
                      <span className="text-xs font-bold text-slate-700">{cuotasPagadas}/{totalCuotas} cuotas — {progresoCuotas}%</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                      <div
                        className="h-full bg-gradient-to-r from-blue-500 to-emerald-500 rounded-full transition-all duration-500"
                        style={{ width: `${progresoCuotas}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/*
              * El plan de pagos tiene ONCE columnas. En un teléfono de
              * 390 px eso es una tabla que se arrastra en horizontal para
              * leer una cuota, y la cuota es justo el dato por el que se
              * entra aquí.
              *
              * Así que con el dedo va en tarjetas, una por cuota, con lo
              * que de verdad se consulta —el número, el vencimiento, lo
              * que toca pagar y en qué estado está— y el reparto de
              * capital e interés debajo. En escritorio sigue la tabla,
              * que ahí sí cabe y se compara de un vistazo.
              */}
            <div className="divide-y divide-slate-100 md:hidden">
              {cuotasConSaldoUI.map((cuota) => {
                const esCuotaActual =
                  cuotaActual && cuota.numero === cuotaActual.numero
                const abonoConocido = cuota?.montoPagado != null ? Number(cuota.montoPagado) : null;
                const montoCuota = Number(
                  cuota?.monto ??
                    Number(cuota?.montoCapital || 0) +
                      Number(cuota?.montoInteres || 0),
                )
                const esCuotaPagada = ['PAGADA', 'PAGADO'].includes(String(cuota?.estado || '').toUpperCase());
                const pendienteCuota = abonoConocido == null ? null
                  : esCuotaPagada ? 0
                  : Math.max(0, montoCuota - abonoConocido);

                return (
                  <div
                    key={cuota.numero}
                    className={cn(
                      'px-4 py-4',
                      esCuotaActual &&
                        'bg-blue-50/60 ring-1 ring-inset ring-blue-200',
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">
                          {esCuotaActual ? (
                            <span
                              className="h-1.5 w-1.5 rounded-full bg-blue-500"
                              aria-hidden
                            />
                          ) : null}
                          Cuota {cuota.numero}
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-700">
                          {formatDate(cuota.fechaVencimientoProrroga || cuota.fecha)}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide',
                          getCuotaEstadoColor(cuota.estadoUI),
                        )}
                      >
                        {cuota.estadoUI}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                          Cuota
                        </p>
                        <Cifra
                          valor={montoCuota}
                          tamano="normal"
                          className="font-bold text-slate-900"
                        />
                      </div>
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                          Pendiente
                        </p>
                        {/* Abono desconocido (copia offline) se distingue del
                            cero real: solo el desconocido pinta '—'. */}
                        {pendienteCuota != null ? (
                          <Cifra
                            valor={pendienteCuota}
                            tamano="normal"
                            className="font-bold text-slate-700"
                          />
                        ) : (
                          <p className="text-sm font-bold text-slate-400">—</p>
                        )}
                      </div>
                      {abonoConocido != null ? (
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                            Abonado
                          </p>
                          <Cifra
                            valor={abonoConocido}
                            tamano="normal"
                            className="font-bold text-amber-700"
                          />
                        </div>
                      ) : null}
                      {cuota.fechaPago ? (
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                            Fecha de pago
                          </p>
                          <p className="text-sm font-bold text-slate-600">
                            {formatFechaPagoBogota(cuota.fechaPago)}
                          </p>
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 pt-2 text-[11px] font-semibold">
                      <span className="text-blue-700">
                        Capital{' '}
                        {cuota.montoCapital != null
                          ? formatCurrency(cuota.montoCapital)
                          : '—'}
                      </span>
                      <span className="text-violet-700">
                        Interés{' '}
                        {cuota.montoInteres != null
                          ? formatCurrency(cuota.montoInteres)
                          : '—'}
                      </span>
                      <span className="text-slate-500">
                        Saldo {formatCurrency(cuota.saldoRestante)}
                      </span>
                    </div>

                    {String(cuota.estadoVisita || '').trim() ? (
                      <div className={cn(
                        "mt-3 rounded-2xl border px-3 py-2",
                        String(cuota.estadoVisita).toLowerCase() === 'ausente'
                          ? 'border-rose-100 bg-rose-50'
                          : 'border-slate-100 bg-slate-50'
                      )}>
                        <p className={cn(
                          "text-[10px] font-black uppercase tracking-wide",
                          String(cuota.estadoVisita).toLowerCase() === 'ausente' ? 'text-rose-700' : 'text-slate-600'
                        )}>
                          Gestión ruta: {String(cuota.estadoVisita).replace(/_/g, ' ').toLowerCase()}
                        </p>
                        {cuota.notasVisita ? (
                          <p className="mt-0.5 text-[11px] font-semibold text-slate-600">
                            {cuota.notasVisita}
                          </p>
                        ) : null}
                        {cuota.cobradorVisita ? (
                          <p className="text-[10px] text-slate-400">
                            {cuota.cobradorVisita}
                          </p>
                        ) : null}
                        {cuota.registradoPorVisita && cuota.registradoPorVisita !== cuota.cobradorVisita ? (
                          <p className="text-[10px] font-semibold text-indigo-500">
                            Registró: {cuota.registradoPorVisita}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>

            {/* Tabla de Amortización: de tableta hacia arriba. */}
            <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50/50">
                <tr>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">#</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Vencimiento</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Cuota</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Abono</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Pendiente</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Capital</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Interés</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Saldo Capital</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Estado</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Gestión ruta</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Fecha Pago</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-100">
                {cuotasConSaldoUI.map((cuota) => {
                    const esCuotaActual = cuotaActual && cuota.numero === cuotaActual.numero;
                    // `montoPagado` desconocido (copia offline, dato no
                    // informado) se distingue del cero real: null/undefined
                    // pinta '—'; un 0 conocido pinta $0.
                    const abonoConocido = cuota?.montoPagado != null ? Number(cuota.montoPagado) : null;
                    const montoCuota = Number(
                      cuota?.monto ?? (Number(cuota?.montoCapital || 0) + Number(cuota?.montoInteres || 0))
                    )
                    const esCuotaPagada = ['PAGADA', 'PAGADO'].includes(String(cuota?.estado || '').toUpperCase());
                    const pendienteCuota = abonoConocido == null ? null
                      : esCuotaPagada ? 0
                      : Math.max(0, montoCuota - abonoConocido);
                    return (
                  <tr key={cuota.numero} className={cn(
                    "transition-colors group",
                    esCuotaActual ? "bg-blue-50/60 ring-1 ring-inset ring-blue-200" : "hover:bg-slate-50"
                  )}>
                    <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-500">
                      {esCuotaActual ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                          {cuota.numero}
                        </span>
                      ) : cuota.numero}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-700 font-medium">
                      <span className="inline-flex items-center gap-1.5">
                        {formatDate(cuota.fechaVencimientoProrroga || cuota.fecha)}
                        {cuotaCorregible(cuota) && (
                          <button type="button"
                            aria-label={`Corregir fecha de la cuota ${cuota.numero}`}
                            onClick={() => {
                              const claveVenc = normalizeDateKey(cuota.fecha);
                              // En cartera histórica el abono vive en la cuota
                              // (no hay Pago real detrás), así que su fecha se
                              // corrige aquí; en créditos normales la fecha del
                              // pago se corrige desde el historial de pagos.
                              const tieneAbono = Boolean(prestamo.cargaHistoricaEn && cuota.fechaPago);
                              const claveAbono = tieneAbono && cuota.fechaPago
                                ? getBogotaDateKey(cuota.fechaPago)
                                : '';
                              setEditandoCuota({
                                id: cuota.id as string, numero: cuota.numero,
                                fecha: claveVenc, fechaOriginal: claveVenc,
                                fechaAbono: claveAbono, fechaAbonoOriginal: claveAbono,
                                tieneAbono, motivo: '',
                              });
                            }}
                            className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700">
                            <Pencil size={13} aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-900">
                      {formatCurrency(montoCuota)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-amber-700">
                      {abonoConocido != null ? formatCurrency(abonoConocido) : '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-700">
                      {pendienteCuota != null ? formatCurrency(pendienteCuota) : '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs text-blue-700 font-medium">
                      {cuota.montoCapital != null ? formatCurrency(cuota.montoCapital) : '-'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs text-violet-700 font-medium">
                      {cuota.montoInteres != null ? formatCurrency(cuota.montoInteres) : '-'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-600">
                      {formatCurrency(cuota.saldoRestante)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={cn("px-2.5 py-1 rounded-full text-[10px] font-black tracking-wide uppercase border", getCuotaEstadoColor(cuota.estadoUI))}>
                        {cuota.estadoUI}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {(() => {
                        const estadoVisita = String(cuota.estadoVisita || '').toLowerCase()
                        if (!estadoVisita) {
                          return <span className="text-xs font-bold text-slate-400">—</span>
                        }
                        return (
                          <div className="flex flex-col gap-1">
                            <span className={cn(
                              "w-fit px-2 py-0.5 rounded-full text-[10px] font-black tracking-wide uppercase border",
                              estadoVisitaClasses(estadoVisita)
                            )}>
                              {estadoVisita.replace(/_/g, ' ')}
                            </span>
                            {estadoVisita === 'ausente' && cuota.notasVisita ? (
                              <span className="text-[10px] font-semibold text-slate-500 max-w-[160px] truncate">
                                {cuota.notasVisita}
                              </span>
                            ) : null}
                            {cuota.cobradorVisita ? (
                              <span className="text-[10px] text-slate-400">
                                {cuota.cobradorVisita}
                              </span>
                            ) : null}
                            {cuota.registradoPorVisita && cuota.registradoPorVisita !== cuota.cobradorVisita ? (
                              <span className="text-[10px] font-semibold text-indigo-500">
                                Registró: {cuota.registradoPorVisita}
                              </span>
                            ) : null}
                          </div>
                        )
                      })()}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-500">
                      {cuota.fechaPago ? formatFechaPagoBogota(cuota.fechaPago) : '—'}
                    </td>
                  </tr>
                    );
                  })}
              </tbody>
            </table>

            {/* Paginador de cuotas removido: se muestran todas las cuotas */}
            </div>

        {!editandoCuota && cargos.map(c => (
          <div key={c.id} className="mt-3 space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>Prórroga · Cuota {c.numero} · {formatCurrency(Number(c.cargoProrroga))}</strong>
              <button type="button" disabled={guardandoCuota} className="min-h-10 font-semibold underline"
                onClick={() => setCargo({ id: c.extensionId!, motivo: '' })}>Reversar cargo</button>
            </div>
            {cargo && cargo.id === c.extensionId && (
              <>
                <p>Se retirará solo el cargo autorizado sin cobrar. Se conserva el vencimiento de la prórroga.</p>
                <label className="block font-semibold">Motivo de la reversión (mínimo 10 caracteres)
                  <textarea value={cargo.motivo} maxLength={500} disabled={guardandoCuota}
                    className="mt-1 block w-full rounded-lg border border-slate-200 bg-white p-2 font-normal"
                    onChange={e => setCargo({ ...cargo, motivo: e.target.value })} />
                </label>
                <div className="flex flex-wrap justify-end gap-3">
                  <button type="button" disabled={guardandoCuota} onClick={() => setCargo(null)}>Cancelar</button>
                  <button type="button" className="min-h-11 rounded-lg bg-rose-700 px-3 font-semibold text-white disabled:opacity-50"
                    disabled={guardandoCuota || cargo.motivo.trim().length < 10}
                    onClick={() => void reversarCargo()}>Confirmar reversión</button>
                </div>
              </>
            )}
          </div>
        ))}

        {editandoCuota && (
          <div className="mt-4 rounded-2xl border border-blue-200 bg-blue-50/60 p-4">
            <h4 className="text-sm font-bold text-slate-900">Corregir fechas de la cuota {editandoCuota.numero}</h4>
            <p className="mt-1 text-xs text-slate-600">
              La corrección aplica aunque la cuota tenga pagos, prórrogas o cargos: conserva su
              estado y sus movimientos. En cartera histórica también puede corregirse la fecha del
              abono (el pago real se corrige desde el historial de pagos). El cambio queda auditado.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="block text-xs font-semibold text-slate-700">
                Nueva fecha de vencimiento (opcional)
                <CampoFecha value={editandoCuota.fecha}
                  onChange={(valor) => setEditandoCuota({ ...editandoCuota, fecha: valor })} />
              </div>
              {editandoCuota.tieneAbono && (
                <div className="block text-xs font-semibold text-slate-700">
                  Nueva fecha del abono (opcional)
                  <CampoFecha value={editandoCuota.fechaAbono}
                    onChange={(valor) => setEditandoCuota({ ...editandoCuota, fechaAbono: valor })} />
                </div>
              )}
              <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                Motivo (mínimo 10 caracteres)
                <input type="text" value={editandoCuota.motivo} maxLength={300}
                  onChange={(e) => setEditandoCuota({ ...editandoCuota, motivo: e.target.value })}
                  placeholder="Ej.: la cuota quedó con la fecha del plan anterior"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </label>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" disabled={guardandoCuota}
                onClick={() => setEditandoCuota(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-white disabled:opacity-50">
                Cancelar
              </button>
              <button type="button" disabled={guardandoCuota || !editandoCuota.motivo.trim()}
                onClick={() => void guardarCorreccionCuota()}
                className="rounded-xl bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                {guardandoCuota ? 'Guardando…' : 'Guardar corrección'}
              </button>
            </div>
          </div>
        )}
          </div>
        )}

        {activeTab === 'info' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl p-6 border border-slate-100">
              <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest mb-6 flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-slate-400" />
                Resumen de la Cuenta
              </h3>
              <dl className="space-y-4">
                <div className="flex justify-between border-b border-slate-50 pb-2">
                  <dt className="text-xs font-bold text-slate-400">Tipo de interés<AyudaContextual ayuda="tipoDeInteres" de="el tipo de interés" tamano="pequeno" /></dt>
                  <dd className="text-sm font-bold text-slate-700">
                    {prestamo.tipoAmortizacion === 'FRANCESA'
                      ? 'Amortización (cuota fija)'
                      : prestamo.tipoAmortizacion === 'INTERES_PLANO'
                        ? 'Amortización'
                        : 'Interés Simple'}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-slate-50 pb-2">
                  <dt className="text-xs font-bold text-slate-400">Monto Prestado<AyudaContextual ayuda="montoPrestado" de="el monto prestado" tamano="pequeno" /></dt>
                  <dd className="text-sm font-bold text-slate-700">{formatCurrency(prestamo.montoPrestamo)}</dd>
                </div>
                {prestamo.soloPruebaHistorica && (
                  <div className="rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-950">
                    <dt className="font-semibold">Crédito histórico de prueba</dt>
                    <dd>Cobranza no habilitada</dd>
                  </div>
                )}
                {prestamo.articuloHistorico && (
                  <div className="flex flex-wrap justify-between gap-2 border-b border-slate-50 pb-2">
                    <dt className="text-xs font-bold text-slate-500">Artículo histórico</dt>
                    <dd className="min-w-0 break-words text-sm font-bold text-slate-700">
                      {prestamo.articuloHistorico.descripcion || prestamo.articuloHistorico.codigoOrigen || 'Artículo sin identificar'}
                      <span className="block text-xs font-medium">{prestamo.articuloHistorico.referencia}</span>
                    </dd>
                  </div>
                )}
                {prestamo.productoInfo && (
                  <>
                    <div className="flex justify-between border-b border-slate-50 pb-2">
                      <dt className="text-xs font-bold text-slate-400">Marca</dt>
                      <dd className="text-sm font-bold text-slate-700">{prestamo.productoInfo.marca || '—'}</dd>
                    </div>
                    <div className="flex justify-between border-b border-slate-50 pb-2">
                      <dt className="text-xs font-bold text-slate-400">Modelo</dt>
                      <dd className="text-sm font-bold text-slate-700">{prestamo.productoInfo.modelo || '—'}</dd>
                    </div>
                    <div className="flex justify-between border-b border-slate-50 pb-2">
                      <dt className="text-xs font-bold text-slate-400">Categoría</dt>
                      <dd className="text-sm font-bold text-slate-700">{prestamo.productoInfo.categoria || '—'}</dd>
                    </div>
                  </>
                )}
              </dl>
            </div>

            <div className="bg-white rounded-2xl p-6 border border-slate-100">
              <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest mb-6 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-slate-400" />
                Indicadores
              </h3>
              <dl className="space-y-4">
                <div className="flex justify-between border-b border-slate-50 pb-2">
                  <dt className="text-xs font-bold text-slate-400">Tipo de interés<AyudaContextual ayuda="tipoDeInteres" de="el tipo de interés" tamano="pequeno" /></dt>
                  <dd className="text-sm font-bold text-slate-700">
                    {prestamo.tipoAmortizacion === 'FRANCESA'
                      ? 'Amortización (cuota fija)'
                      : prestamo.tipoAmortizacion === 'INTERES_PLANO'
                        ? 'Amortización'
                        : 'Interés Simple'}
                  </dd>
                </div>
                {!isArticle && (
                  <div className="flex justify-between border-b border-slate-50 pb-2">
                    <dt className="text-xs font-bold text-slate-400">Tasa de Interés</dt>
                    <dd className="text-sm font-bold text-slate-700">{prestamo.tasaInteres}%</dd>
                  </div>
                )}
                <div className="flex justify-between border-b border-slate-50 pb-2">
                  <dt className="text-xs font-bold text-slate-400">{isArticle ? 'Precio de Venta' : 'Monto Total a Pagar'}</dt>
                  <dd className="text-sm font-bold text-slate-700">{isArticle
                    ? (valorArticulo === null ? '—' : formatCurrency(valorArticulo))
                    : formatCurrency(prestamo.montoTotal)}</dd>
                </div>
                {prestamo.garantia && (
                  <div className="flex justify-between border-b border-slate-50 pb-2">
                    <dt className="text-xs font-bold text-slate-400">Garantía</dt>
                    <dd className="text-sm font-bold text-slate-700">{prestamo.garantia}</dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Notas del crédito */}
            {prestamo.notas && (
              <div className="md:col-span-2 bg-amber-50/60 rounded-2xl p-6 border border-amber-100">
                <h3 className="text-xs font-black text-amber-800 uppercase tracking-widest mb-3 flex items-center gap-2">
                  <FileText className="h-4 w-4" />
                  Notas / Observaciones
                </h3>
                <p className="text-sm font-medium text-slate-700 whitespace-pre-wrap leading-relaxed">{prestamo.notas}</p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'documentos' && (
          <div className="bg-white rounded-2xl p-6 border border-slate-100">
             {prestamo.fotos && prestamo.fotos.length > 0 ? (
               <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                 {prestamo.fotos.map((foto, index) => {
                   const src = resolveMediaUrl(foto);
                   const ext = (String(src).split('.').pop() || '').toLowerCase();
                   const isVideo = /(mp4|webm|ogg|mov)$/i.test(ext);
                   const isImage = /(jpg|jpeg|png|gif|webp|bmp|svg)$/i.test(ext);
                   const isPdf = /pdf$/i.test(ext);

                   return (
                     <a
                       key={index}
                       href={src || undefined}
                       target="_blank"
                       rel="noreferrer"
                       className="aspect-square bg-slate-100 rounded-2xl overflow-hidden relative group block"
                     >
                       {isImage && (
                         <img src={src} alt={`Documento ${index + 1}`} className="w-full h-full object-cover" />
                       )}
                       {isVideo && (
                         <video src={src} controls className="w-full h-full object-cover" />
                       )}
                       {!isImage && !isVideo && (
                         <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 gap-2 p-3 text-center">
                           <FileText className="h-8 w-8 text-slate-400" />
                           <span className="text-xs font-bold">{isPdf ? 'Abrir PDF' : 'Abrir archivo'}</span>
                         </div>
                       )}
                       <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                         <span className="text-white text-xs font-bold bg-white/20 px-3 py-1.5 rounded-full backdrop-blur-sm hover:bg-white/30 transition-colors">
                           Ver
                         </span>
                       </div>
                     </a>
                   );
                 })}
               </div>
             ) : (
               <div className="text-center py-12">
                 <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4 text-slate-400">
                   <ImageIcon className="h-8 w-8" />
                 </div>
                 <h3 className="text-sm font-bold text-slate-900">Sin documentos</h3>
                 <p className="text-xs text-slate-500 mt-1">No hay fotos o documentos adjuntos a este préstamo</p>
               </div>
             )}
          </div>
        )}
      </div>

      {showClienteModal && (
        <ClientePortalModal
          clientId={prestamo.clienteId}
          onClose={() => setShowClienteModal(false)}
        />
      )}
      
      
    </div>
  );
}
