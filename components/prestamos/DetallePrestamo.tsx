'use client';

import React, { useId, useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import { Calendar, User, FileText, TrendingUp, Package, Image as ImageIcon, ChevronRight, Clock, BarChart3, AlertTriangle, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { formatCurrency, cn, resolveMediaUrl, formatMilesCOP, formatCOPInputValue, parseCOPInputToNumber } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useNotification } from '@/components/providers/NotificationProvider';
import { prestamosService, type CambiosPlanAdministrativo, type CorreccionCuotaObligacion,
  type SimulacionEdicionPrestamo, type TratamientoExcedente } from '@/services/prestamos-service';
import { Selector } from '@/components/ui/Selector'
import { mensajeDeError } from '@/lib/mensaje-de-error';
import ClientePortalModal from '@/components/cliente/ClientePortalModal';
import { getBogotaDateKey, normalizeDateKey } from '@/lib/rutas-core'
import Cifra from '@/components/ui/Cifra'
import CampoFecha from '@/components/ui/CampoFecha'
import { Modal } from '@/components/ui/Modal'
import AyudaContextual from '@/components/ui/AyudaContextual'
import Paginador from '@/components/ui/Paginador'
import { estadoVisitaClasses, humanizeEnumLabel } from '@/lib/display-labels'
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

function pendienteDeCuota(abonoConocido: number | null, esCuotaPagada: boolean, montoCuota: number): number | null {
  if (abonoConocido == null) return null
  if (esCuotaPagada) return 0
  return Math.max(0, montoCuota - abonoConocido)
}

function textoMontoTotal(isArticle: boolean, valorArticulo: number | null, montoTotal: number): string {
  if (!isArticle) return formatCurrency(montoTotal)
  return valorArticulo === null ? '—' : formatCurrency(valorArticulo)
}

function AvisoPrecioArticulo({ valorArticulo }: Readonly<{ valorArticulo: number | null }>) {
  if (valorArticulo === null) {
    return <output className="mt-3 block text-sm text-slate-600">No hay un precio de venta pactado registrado.</output>
  }
  return null
}

export interface PrestamoDetalle {
  id: string;
  /** Versión optimista del crédito: la exige la edición administrativa del plan. */
  version?: number;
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
  /** Mora ya cobrada: el backend la descuenta del saldo del artículo. */
  interesMoraPagado?: number;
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
    montoInteresMora?: number;
    /** Desglose de lo pagado (real + supuesto de importados), por cuota. */
    capitalPagado?: number;
    interesPagado?: number;
    interesMoraPagado?: number;
    excedenteEnviado?: number;
    excedentesEnviados?: Array<{
      numeroCuotaDestino: number | null;
      monto: number;
      tratamiento: string;
    }>;
    excedenteRecibido?: number;
    excedentesRecibidos?: Array<{
      numeroCuotaOrigen: number | null;
      monto: number;
      tratamiento: string;
    }>;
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
    /** La cuota tiene DetallePago real detrás: su fecha de pago se corrige
     *  desde el historial de pagos, no desde «Corregir cuota». */
    tienePagoReal?: boolean;
  }[];
}

interface DetallePrestamoProps {
  prestamo: PrestamoDetalle;
  onCorregirCuota?: () => void;
  /**
   * Presente solo para roles de oficina (admin/superadmin/coordinador):
   * habilita «Reprogramar» por cuota sin necesidad de entrar a la ruta.
   * El backend aplica el cambio y deja la solicitud registrada para revisión.
   */
  onReprogramarCuota?: (cuota: { id: string; numero: number }) => void;
}

type CuotaConSaldoUI = PrestamoDetalle['cuotas'][number] & { saldoRestante: number };
type CuotaUI = CuotaConSaldoUI & { estadoUI: string };

interface EdicionCuota {
  id: string; numero: number;
  fecha: string; fechaOriginal: string;
  fechaAbono: string; fechaAbonoOriginal: string; tieneAbono: boolean;
  tienePagoReal: boolean;
  motivo: string;
  /** Borrador de la corrección de la obligación, en pesos con miles. */
  valores: { capital: string; pagado: string };
  /** Lo registrado: para saber si el borrador cambió algo y qué enviar intacto. */
  registrado: { capital: number; interes: number; mora: number; pagado: number };
  /** Reparto de lo ya abonado (capital/interés/mora), si el backend lo trajo. */
  desglose?: { capital: number; interes: number; mora: number };
}

const getCuotaEstadoColor = (estado: string) => {
  switch (estado) {
    case 'PAGADO': case 'PAGADA': return 'text-emerald-700 bg-emerald-50 border border-emerald-100';
    case 'PENDIENTE': return 'text-slate-600 bg-slate-50 border border-slate-100';
    case 'PARCIAL': return 'text-amber-700 bg-amber-50 border border-amber-100';
    case 'VENCIDO': case 'VENCIDA': return 'text-rose-700 bg-rose-50 border border-rose-100';
    default: return 'text-slate-600 bg-slate-50 border border-slate-100';
  }
};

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

function estadoEfectivoCuota(estado: string, fechaKey: string, hoyKey: string): string {
  const st = String(estado || '').toUpperCase();
  const esNoPagada = st !== 'PAGADA' && st !== 'PAGADO' && st !== 'ANULADA' && st !== 'ANULADO';
  const esVencidaHoyBackend = (st === 'VENCIDA' || st === 'VENCIDO') && fechaKey && hoyKey && fechaKey === hoyKey;
  const esVencidaPorFecha = esNoPagada && fechaKey && hoyKey && fechaKey < hoyKey;
  if (esVencidaHoyBackend) return 'PENDIENTE';
  if (esVencidaPorFecha) return 'VENCIDA';
  return estado;
}

function fechaMasTemprana(keys: string[]): string {
  if (keys.length === 0) return '';
  return keys.reduce((min, k) => (k < min ? k : min), keys[0]);
}

function datosCuota(cuota: CuotaUI) {
  const montoPagado = cuota?.montoPagado != null ? Number(cuota.montoPagado) : null;
  // El abonado real que dio el cliente en esta cuota incluye el excedente que
  // se envió a otras cuotas/saldo a favor. montoPagado queda topado a la
  // obligación, por eso sin este ajuste una cuota sobrepagada se veía como
  // "cuota exacta".
  const excedenteEnviado = Number(cuota?.excedenteEnviado ?? 0);
  const abonoConocido =
    montoPagado != null ? montoPagado + Math.max(0, excedenteEnviado) : null;
  const montoCuota = Number(
    cuota?.monto ?? (Number(cuota?.montoCapital || 0) + Number(cuota?.montoInteres || 0)),
  );
  const esCuotaPagada = ['PAGADA', 'PAGADO'].includes(String(cuota?.estado || '').toUpperCase());
  const pendienteCuota = pendienteDeCuota(montoPagado, esCuotaPagada, montoCuota);
  return { abonoConocido, montoCuota, pendienteCuota };
}

function datosEdicionCuota(cuota: CuotaUI, cargaHistoricaEn: boolean): EdicionCuota {
  // La tabla muestra la fecha efectiva (prórroga si la hay); el diálogo
  // debe editar esa misma fecha o el guardado parecería no hacer nada:
  // el backend escribe sobre `fechaVencimientoProrroga` cuando existe.
  const claveVenc = normalizeDateKey(cuota.fechaVencimientoProrroga || cuota.fecha);
  // En cartera histórica el abono vive en la cuota: el importado no tiene
  // Pago detrás (no sale en el historial) y hasta uno real posterior no
  // quita que la fecha del abono se corrige aquí — el backend lo admite.
  // En créditos normales la fecha del pago se corrige desde el historial.
  // La mayoría de los abonos importados no conservan fechaPago: con
  // `montoPagado` > 0 el campo también se habilita para ASIGNARLA por
  // primera vez.
  const tieneAbono = Boolean(cargaHistoricaEn &&
    (cuota.fechaPago || Number(cuota.montoPagado ?? 0) > 0));
  const claveAbono = tieneAbono && cuota.fechaPago
    ? getBogotaDateKey(cuota.fechaPago)
    : '';
  const capital = Number(cuota.montoCapital ?? 0);
  const interes = Number(cuota.montoInteres ?? 0);
  const mora = Number(cuota.montoInteresMora ?? 0);
  const pagado = Number(cuota.montoPagado ?? 0);
  return {
    id: cuota.id as string, numero: cuota.numero,
    fecha: claveVenc, fechaOriginal: claveVenc,
    fechaAbono: claveAbono, fechaAbonoOriginal: claveAbono,
    tieneAbono, tienePagoReal: Boolean(cuota.tienePagoReal), motivo: '',
    valores: {
      capital: formatMilesCOP(capital), pagado: formatMilesCOP(pagado),
    },
    registrado: { capital, interes, mora, pagado },
    desglose: (Number(cuota.capitalPagado ?? 0) + Number(cuota.interesPagado ?? 0) +
      Number(cuota.interesMoraPagado ?? 0)) > 0
      ? {
          capital: Number(cuota.capitalPagado ?? 0),
          interes: Number(cuota.interesPagado ?? 0),
          mora: Number(cuota.interesMoraPagado ?? 0),
        }
      : undefined,
  };
}

const pesosEditablesCuota = /^[\d.]*$/

/** Una fila del lote de corrección: la cuota a corregir y su borrador. */
interface FilaCorreccionLote {
  clave: string;
  edicion: EdicionCuota;
  /** «Aplicar este capital a las cuotas siguientes»: expande la corrección
   *  a todas las cuotas no pagadas posteriores a la de esta fila. */
  capitalSiguientes?: boolean;
}

/** Fila sin cuota elegida todavía: el selector la completa. */
function edicionCuotaVacia(): EdicionCuota {
  return {
    id: '', numero: 0,
    fecha: '', fechaOriginal: '',
    fechaAbono: '', fechaAbonoOriginal: '', tieneAbono: false, tienePagoReal: false,
    motivo: '',
    valores: { capital: '', pagado: '' },
    registrado: { capital: 0, interes: 0, mora: 0, pagado: 0 },
  };
}

/**
 * Interpreta el borrador de la corrección por cuota: aquí solo se edita el
 * CAPITAL (y el abonado en cartera histórica). El interés pactado viaja
 * intacto y la mora se omite para que el backend conserve el cargo
 * registrado — corregir esos componentes es cosa de «Editar crédito», no
 * de esta ventana rápida. Si el nuevo capital queda por debajo de lo
 * abonado, la diferencia la trata el flujo de excedente de la simulación.
 */
/**
 * La fecha del abono se corrige cuando la cuota ya tiene abonado registrado
 * (`tieneAbono`) o cuando el borrador histórico le está asignando uno en la
 * misma corrección: los valores se confirman primero y la fecha después, así
 * que al llegar al endpoint el `montoPagado` ya quedó guardado.
 */
function permiteCorregirAbonado(editando: EdicionCuota, esHistorica: boolean): boolean {
  // En cartera histórica o en cuotas sin pago real registrado, el abonado
  // y su fecha se pueden corregir/asignar administrativamente aquí.
  return esHistorica || !editando.tienePagoReal;
}

function permiteCorregirFechaAbono(editando: EdicionCuota, esHistorica: boolean): boolean {
  return permiteCorregirAbonado(editando, esHistorica);
}

/** ¿La fila tiene algún cambio de fecha pendiente de aplicar? */
function tieneCambioFechasCuota(e: EdicionCuota, esHistorica: boolean): boolean {
  return e.fecha !== e.fechaOriginal ||
    (permiteCorregirFechaAbono(e, esHistorica) && e.fechaAbono !== e.fechaAbonoOriginal);
}

function correccionDeValores(
  editando: EdicionCuota,
  esHistorica: boolean,
): { valido: boolean; cambio: boolean; correccion: CorreccionCuotaObligacion | null } {
  const { capital: tCapital, pagado: tPagado } = editando.valores;
  const editaAbono = permiteCorregirAbonado(editando, esHistorica);
  const textos = editaAbono ? [tCapital, tPagado] : [tCapital]
  const capital = parseCOPInputToNumber(tCapital)
  const pagado = parseCOPInputToNumber(tPagado)
  const valido = textos.every((v) => pesosEditablesCuota.test(v)) &&
    [capital, pagado].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    capital + editando.registrado.interes + editando.registrado.mora > 0
  const cambio = capital !== editando.registrado.capital ||
    (editaAbono && pagado !== editando.registrado.pagado)
  const correccion = cambio && valido ? {
    cuotaId: editando.id, montoCapital: capital, montoInteres: editando.registrado.interes,
    ...(editaAbono && pagado !== editando.registrado.pagado ? { montoPagado: pagado } : {}),
  } : null
  return { valido, cambio, correccion }
}

function CeldaGestionRuta({ cuota }: Readonly<{ cuota: CuotaUI }>) {
  const estadoVisita = String(cuota.estadoVisita || '').toLowerCase();
  if (!estadoVisita) {
    return <span className="text-xs font-bold text-slate-400">—</span>;
  }
  return (
    <div className="flex flex-col gap-1">
      <span className={cn(
        "w-fit px-2 py-0.5 rounded-full text-[10px] font-black tracking-wide uppercase border",
        estadoVisitaClasses(estadoVisita)
      )}>
        {humanizeEnumLabel(estadoVisita)}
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
  );
}

function CuotaCardMovil({ cuota, esCuotaActual, corregible, cargaHistoricaEn, onEditar, onReprogramar }: Readonly<{
  cuota: CuotaUI;
  esCuotaActual: boolean;
  corregible: boolean;
  cargaHistoricaEn: boolean;
  onEditar: (datos: EdicionCuota) => void;
  onReprogramar?: () => void;
}>) {
  const { abonoConocido, montoCuota, pendienteCuota } = datosCuota(cuota);
  return (
    <div
      className={cn(
        'rounded-2xl border bg-white px-4 py-4 shadow-[0_2px_10px_rgb(0,0,0,0.04)]',
        esCuotaActual
          ? 'border-blue-300 bg-blue-50/60 ring-1 ring-inset ring-blue-200'
          : 'border-slate-200',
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
          {cuota.fechaPago ? (
            <p className="mt-0.5 text-sm font-bold text-emerald-700">
              Pagó {formatFechaPagoBogota(cuota.fechaPago)}
            </p>
          ) : null}
          <p className={cn('font-bold text-slate-700', cuota.fechaPago ? 'text-xs font-semibold text-slate-500' : 'mt-0.5 text-sm')}>
            Vence {formatDate(cuota.fechaVencimientoProrroga || cuota.fecha)}
          </p>
          {corregible && onEditar ? (
            <button type="button"
              aria-label={`Corregir la cuota ${cuota.numero}`}
              onClick={() => onEditar(datosEdicionCuota(cuota, cargaHistoricaEn))}
              className="mt-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-50">
              <Pencil size={12} aria-hidden="true" /> Corregir
            </button>
          ) : null}
          {onReprogramar ? (
            <button type="button"
              aria-label={`Reprogramar la cuota ${cuota.numero}`}
              onClick={onReprogramar}
              className="mt-1 ml-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-orange-700 hover:bg-orange-50">
              <Calendar size={12} aria-hidden="true" /> Reprogramar
            </button>
          ) : null}
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide',
            getCuotaEstadoColor(cuota.estadoUI),
          )}
        >
          {humanizeEnumLabel(cuota.estadoUI)}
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
          {(cuota.montoCapital != null || cuota.montoInteres != null) && (
            <p className="text-[10px] font-semibold text-slate-400">
              cap. {cuota.montoCapital != null ? formatCurrency(cuota.montoCapital) : '—'}
              {' · '}int. {cuota.montoInteres != null ? formatCurrency(cuota.montoInteres) : '—'}
            </p>
          )}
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
            <DesgloseAbonoCuota cuota={cuota} className="mt-0.5" />
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 pt-2 text-[11px] font-semibold">
        <span className="text-slate-500">
          Saldo {formatCurrency(cuota.saldoRestante)}
        </span>
      </div>

      <ResumenVisitaCuota cuota={cuota} />
    </div>
  );
}

function ResumenVisitaCuota({ cuota }: Readonly<{ cuota: CuotaUI }>) {
  if (!String(cuota.estadoVisita || '').trim()) return null;
  const esAusente = String(cuota.estadoVisita).toLowerCase() === 'ausente';
  return (
    <div className={cn(
      "mt-3 rounded-2xl border px-3 py-2",
      esAusente
        ? 'border-rose-100 bg-rose-50'
        : 'border-slate-100 bg-slate-50'
    )}>
      <p className={cn(
        "text-[10px] font-black uppercase tracking-wide",
        esAusente ? 'text-rose-700' : 'text-slate-600'
      )}>
        Gestión ruta: {humanizeEnumLabel(cuota.estadoVisita)}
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
  );
}

/**
 * Reparto del abono de la cuota: capital / interés / mora. El backend lo
 * calcula en créditos históricos (los abonos supuestos no tienen
 * DetallePago, pero su orden interés → capital es el de la importación).
 * Sin datos no se pinta nada.
 */
function DesgloseAbonoCuota({ cuota, className }: Readonly<{ cuota: CuotaUI; className?: string }>) {
  const capital = Number(cuota.capitalPagado ?? 0);
  const interes = Number(cuota.interesPagado ?? 0);
  const mora = Number(cuota.interesMoraPagado ?? 0);
  const enviado = Number(cuota.excedenteEnviado ?? 0);
  const recibido = Number(cuota.excedenteRecibido ?? 0);
  if (capital + interes + mora <= 0 && enviado <= 0 && recibido <= 0) return null;

  const destinos = Array.from(
    new Set(
      (cuota.excedentesEnviados ?? [])
        .map((e) => (e.numeroCuotaDestino != null ? `#${e.numeroCuotaDestino}` : null))
        .filter((x): x is string => Boolean(x)),
    ),
  );
  const origenes = Array.from(
    new Set(
      (cuota.excedentesRecibidos ?? [])
        .map((e) => (e.numeroCuotaOrigen != null ? `#${e.numeroCuotaOrigen}` : null))
        .filter((x): x is string => Boolean(x)),
    ),
  );
  const totalDado = Number(cuota.montoPagado ?? 0) + enviado;

  return (
    <span className={cn('block space-y-0.5 text-[10px] font-semibold leading-tight', className)}>
      {capital + interes + mora > 0 && (
        <span className="block text-slate-400">
          Capital {formatCurrency(capital)} · Interés {formatCurrency(interes)}
          {mora > 0 ? ` · Mora ${formatCurrency(mora)}` : ''}
        </span>
      )}
      {enviado > 0 && (
        <span className="block text-emerald-700">
          Dio {formatCurrency(totalDado)} · +{formatCurrency(enviado)} exc.
          {destinos.length > 0 ? ` → ${destinos.join(', ')}` : ' a favor'}
        </span>
      )}
      {recibido > 0 && (
        <span className="block text-sky-700">
          Incluye {formatCurrency(recibido)} exc.
          {origenes.length > 0 ? ` de ${origenes.join(', ')}` : ''}
        </span>
      )}
    </span>
  );
}

/*
 * Plan de un crédito histórico: las cuotas "pagadas" no tienen recibo y el
 * valor exacto de cada visita tampoco está guardado — solo el total abonado
 * y cómo quedó repartido por cuota. Esta barra muestra esa repartición de un
 * vistazo: cada franja es una cuota (ancho proporcional a su valor) y lo
 * relleno es lo abonado. Lo que un pago no usaba en su cuota ya quedó
 * distribuido a las siguientes cuando se cargó el histórico.
 */
function DistribucionAbonoHistorico({ cuotas }: Readonly<{ cuotas: CuotaUI[] }>) {
  const ordenadas = [...cuotas].sort((a, b) => a.numero - b.numero);
  const totalAbonado = ordenadas.reduce(
    (s, c) => s + Math.max(0, Number(c.montoPagado ?? 0)),
    0,
  );
  if (totalAbonado <= 0 || ordenadas.length === 0) return null;

  const totalPlan = ordenadas.reduce(
    (s, c) => s + Math.max(0, Number(c.monto ?? 0)),
    0,
  );
  const cubiertas = ordenadas.filter(
    (c) =>
      Number(c.monto ?? 0) > 0 &&
      Number(c.montoPagado ?? 0) >= Number(c.monto ?? 0),
  ).length;
  const parcial = ordenadas.find(
    (c) =>
      Number(c.montoPagado ?? 0) > 0 &&
      Number(c.montoPagado ?? 0) < Number(c.monto ?? 0),
  );

  return (
    <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4">
      <p className="text-sm font-bold text-sky-900">
        Cómo se repartió el abonado
      </p>
      <p className="mt-0.5 text-xs text-sky-800">
        Cada franja es una cuota del plan y lo relleno es lo ya abonado. Si un
        pago superó el valor de su cuota, el excedente quedó en las
        siguientes — no hay recibo de cada visita, solo el reparto final.
      </p>
      <div
        className="mt-3 flex h-7 w-full overflow-hidden rounded-lg border border-sky-200"
        role="img"
        aria-label={`Abonado ${formatCurrency(totalAbonado)} de ${formatCurrency(totalPlan)} repartido en ${ordenadas.length} cuotas`}
      >
        {ordenadas.map((c) => {
          const monto = Math.max(0, Number(c.monto ?? 0));
          const pagado = Math.min(monto, Math.max(0, Number(c.montoPagado ?? 0)));
          const pct = monto > 0 ? Math.min(100, (pagado / monto) * 100) : 0;
          const completa = monto > 0 && pagado >= monto;
          return (
            <div
              key={c.numero}
              className="relative h-full min-w-[2px] bg-white"
              style={{ flexGrow: Math.max(monto, 1), flexBasis: 0 }}
            >
              <span className="sr-only">
                Cuota #{c.numero}: {formatCurrency(pagado)} abonados de {formatCurrency(monto)}
              </span>
              {pct > 0 && (
                <div
                  className={cn(
                    'absolute inset-y-0 left-0',
                    completa ? 'bg-emerald-500' : 'bg-amber-400',
                  )}
                  style={{ width: `${pct}%` }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-sky-900">
        <span>
          Cuotas de izquierda a derecha, de la #1 a la #{ordenadas.length}
        </span>
        <span className="shrink-0">
          {formatCurrency(totalAbonado)} abonados · {cubiertas}/
          {ordenadas.length} completas
          {parcial
            ? ` · cuota #${parcial.numero} con ${formatCurrency(
                Math.min(
                  Number(parcial.monto ?? 0),
                  Math.max(0, Number(parcial.montoPagado ?? 0)),
                ),
              )}`
            : ''}
        </span>
      </div>
    </div>
  );
}

function FilaCuotaTabla({ cuota, esCuotaActual, corregible, cargaHistoricaEn, onEditar, onReprogramar }: Readonly<{
  cuota: CuotaUI;
  esCuotaActual: boolean;
  corregible: boolean;
  cargaHistoricaEn: boolean;
  onEditar: (datos: EdicionCuota) => void;
  onReprogramar?: () => void;
}>) {
  const { abonoConocido, montoCuota, pendienteCuota } = datosCuota(cuota);
  return (
    <tr className={cn(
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
      <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-500">
        {cuota.fechaPago ? formatFechaPagoBogota(cuota.fechaPago) : '—'}
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-700 font-medium">
        <span className="inline-flex items-center gap-1.5">
          {formatDate(cuota.fechaVencimientoProrroga || cuota.fecha)}
          {corregible && (
            <button type="button"
              aria-label={`Corregir la cuota ${cuota.numero}`}
              onClick={() => onEditar(datosEdicionCuota(cuota, cargaHistoricaEn))}
              className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700">
              <Pencil size={13} aria-hidden="true" />
            </button>
          )}
          {onReprogramar && (
            <button type="button"
              aria-label={`Reprogramar la cuota ${cuota.numero}`}
              onClick={onReprogramar}
              className="rounded p-1 text-slate-400 hover:bg-orange-50 hover:text-orange-700">
              <Calendar size={13} aria-hidden="true" />
            </button>
          )}
        </span>
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-900">
        {formatCurrency(montoCuota)}
        {(cuota.montoCapital != null || cuota.montoInteres != null) && (
          <span className="block text-[10px] font-semibold text-slate-400">
            cap. {cuota.montoCapital != null ? formatCurrency(cuota.montoCapital) : '—'}
            {' · '}int. {cuota.montoInteres != null ? formatCurrency(cuota.montoInteres) : '—'}
          </span>
        )}
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-amber-700">
        {abonoConocido != null ? formatCurrency(abonoConocido) : formatCurrency(0)}
        <DesgloseAbonoCuota cuota={cuota} />
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-700">
        {pendienteCuota != null ? formatCurrency(pendienteCuota) : '—'}
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-slate-600">
        {formatCurrency(cuota.saldoRestante)}
      </td>
      <td className="px-3 py-2 whitespace-nowrap">
        <span className={cn("px-2.5 py-1 rounded-full text-[10px] font-black tracking-wide uppercase border", getCuotaEstadoColor(cuota.estadoUI))}>
          {humanizeEnumLabel(cuota.estadoUI)}
        </span>
      </td>
      <td className="px-3 py-2 whitespace-nowrap">
        <CeldaGestionRuta cuota={cuota} />
      </td>
    </tr>
  );
}

function textoTipoInteres(tipoAmortizacion: string | undefined): string {
  if (tipoAmortizacion === 'FRANCESA') return 'Amortización (cuota fija)';
  if (tipoAmortizacion === 'INTERES_PLANO') return 'Amortización';
  return 'Interés Simple';
}

function PestanaInformacion({ prestamo, isArticle, valorArticulo }: Readonly<{
  prestamo: PrestamoDetalle;
  isArticle: boolean;
  valorArticulo: number | null;
}>) {
  const tipoInteres = textoTipoInteres(prestamo.tipoAmortizacion);
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div className="bg-white rounded-2xl p-6 border border-slate-100">
        <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest mb-6 flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-slate-400" />
          Resumen de la Cuenta
        </h3>
        <dl className="space-y-4">
          <div className="flex justify-between border-b border-slate-50 pb-2">
            <dt className="text-xs font-bold text-slate-400">Tipo de interés<AyudaContextual ayuda="tipoDeInteres" de="el tipo de interés" tamano="pequeno" /></dt>
            <dd className="text-sm font-bold text-slate-700">{tipoInteres}</dd>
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
            <dd className="text-sm font-bold text-slate-700">{tipoInteres}</dd>
          </div>
          {!isArticle && (
            <div className="flex justify-between border-b border-slate-50 pb-2">
              <dt className="text-xs font-bold text-slate-400">Tasa de Interés</dt>
              <dd className="text-sm font-bold text-slate-700">{prestamo.tasaInteres}%</dd>
            </div>
          )}
          <div className="flex justify-between border-b border-slate-50 pb-2">
            <dt className="text-xs font-bold text-slate-400">{isArticle ? 'Precio de Venta' : 'Monto Total a Pagar'}</dt>
            <dd className="text-sm font-bold text-slate-700">{textoMontoTotal(isArticle, valorArticulo, prestamo.montoTotal)}</dd>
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
  );
}

function PestanaDocumentos({ fotos }: Readonly<{ fotos?: string[] }>) {
  if (!fotos || fotos.length === 0) {
    return (
      <div className="bg-white rounded-2xl p-6 border border-slate-100">
        <div className="text-center py-12">
          <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4 text-slate-400">
            <ImageIcon className="h-8 w-8" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">Sin documentos</h3>
          <p className="text-xs text-slate-500 mt-1">No hay fotos o documentos adjuntos a este préstamo</p>
        </div>
      </div>
    );
  }
  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-100">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {fotos.map((foto, index) => {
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
    </div>
  );
}

function TarjetaFechaProgramada({ etiqueta, ayuda, de, fecha }: Readonly<{
  etiqueta: string;
  ayuda?: React.ComponentProps<typeof AyudaContextual>['ayuda'];
  de?: string;
  fecha: string;
}>) {
  return (
    <div className="bg-blue-50/50 p-5 rounded-2xl border border-blue-100 shadow-sm flex flex-col justify-between h-28">
      <div className="flex items-center gap-2">
        <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 shrink-0">
          <Clock className="w-4 h-4" />
        </div>
        <div>
          <span className="text-[10px] font-black text-blue-700 uppercase tracking-widest block">
            {etiqueta}
            {ayuda && de && <AyudaContextual ayuda={ayuda} de={de} tamano="pequeno" />}
          </span>
          <span className="text-lg font-bold text-blue-900 block leading-none mt-1">
            {formatDate(fecha)}
          </span>
        </div>
      </div>
    </div>
  );
}

interface DatosResumenCuenta {
  inicial: number | undefined;
  aFinanciar: number | null;
  obligacionFinanciada: number | null;
  progresoPorcentaje: number;
  montoAbonado: number;
  capitalPagado: number;
  interesPagado: number;
  cuotaVencidaDesdeKey: string;
  proximoPagoProgramadoKey: string;
  diasMora: number;
}

function ResumenCuenta({ prestamo, isArticle, valorArticulo, datos }: Readonly<{
  prestamo: PrestamoDetalle;
  isArticle: boolean;
  valorArticulo: number | null;
  datos: DatosResumenCuenta;
}>) {
  const tituloResumen = useId();
  /*
   * En artículos el saldo que ve el cliente es el del artículo: capital e
   * interés pendientes sobre el precio del bien, más la mora pendiente. Si
   * las cuotas se corrigieron por encima de lo financiado, el saldo de
   * cartera del backend es mayor y no debe aparecer aquí como deuda del
   * bien. Para un crédito bien formado da el mismo resultado que
   * `saldoPendiente`.
   */
  const abonadoTotal = Number(prestamo.totalPagado ?? 0) + Number(datos.inicial ?? 0);
  const moraPendiente = (prestamo.cuotas ?? []).reduce(
    (s, c) => s + Math.max(0, Number(c.montoInteresMora ?? 0) - Number(c.interesMoraPagado ?? 0)),
    0,
  );
  const saldoArticulo = datos.obligacionFinanciada != null && prestamo.capitalPagado != null
    ? Math.max(0, Math.round((
        datos.obligacionFinanciada - Number(datos.inicial ?? 0)
        - (Number(prestamo.capitalPagado) + Number(prestamo.interesPagado ?? 0))
        - Number(prestamo.interesCondonado ?? 0)
        - Number(prestamo.interesMoraPagado ?? 0)
        + moraPendiente
      ) * 100) / 100)
    : prestamo.saldoPendiente;
  return (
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
                ['Cuota inicial', datos.inicial, 'text-slate-900'],
                ['A financiar', datos.aFinanciar, 'text-slate-900'],
                ['Interés total', prestamo.interesTotal, 'text-amber-700'],
                ['Total de la obligación', datos.obligacionFinanciada, 'text-slate-900'],
                ['Abonado a la fecha', abonadoTotal, 'text-emerald-700'],
                ['Saldo pendiente', saldoArticulo, 'text-rose-600'],
              ] as const).map(([etiqueta, valor, color]) => (
                <div key={etiqueta} className="flex min-w-0 flex-col justify-between h-28 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
                  <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">{etiqueta}</dt>
                  <dd><Cifra valor={valor} tamano="grande" className={cn('font-bold', color)} /></dd>
                </div>
              ))}
            </dl>
            <AvisoPrecioArticulo valorArticulo={valorArticulo} />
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
               {textoTipoInteres(prestamo.tipoAmortizacion)}
             </p>
          </div>

          {/* Abonado */}
          <div className="bg-emerald-50/50 p-5 rounded-2xl border border-emerald-100 shadow-sm flex flex-col justify-between h-28">
             <div className="flex justify-between items-start">
               <span className="text-[10px] font-black text-emerald-600 uppercase tracking-widest inline-flex items-center gap-1">
                 Abonado a la Fecha
                 <AyudaContextual ayuda="abonadoALaFecha" de="lo abonado a la fecha" tamano="pequeno" />
               </span>
               <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">{datos.progresoPorcentaje}%</span>
             </div>
             <Cifra
               valor={datos.montoAbonado}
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
             <span className="text-[10px] font-black text-amber-600 uppercase tracking-widest inline-flex items-center gap-1">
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
             <span className="text-[10px] font-black text-blue-700 uppercase tracking-widest inline-flex items-center gap-1">
               Capital Pagado
               <AyudaContextual ayuda="capitalPagado" de="el capital pagado" tamano="pequeno" />
             </span>
             <Cifra
               valor={datos.capitalPagado || 0}
               tamano="grande"
               className="font-bold text-blue-700 tracking-tight"
             />
          </div>

          {/* Interés Pagado */}
          <div className="bg-violet-50/50 p-5 rounded-2xl border border-violet-100 shadow-sm flex flex-col justify-between h-28">
             <span className="text-[10px] font-black text-violet-700 uppercase tracking-widest inline-flex items-center gap-1">
               Interés Pagado
               <AyudaContextual ayuda="interesPagado" de="el interés pagado" tamano="pequeno" />
             </span>
             <Cifra
               valor={datos.interesPagado || 0}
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
          {datos.cuotaVencidaDesdeKey ? (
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
                    {formatDate(datos.cuotaVencidaDesdeKey)}
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {datos.proximoPagoProgramadoKey && (
            <TarjetaFechaProgramada etiqueta="Próximo pago programado" fecha={datos.proximoPagoProgramadoKey} />
          )}
          {!datos.proximoPagoProgramadoKey && prestamo.fechaPrimerCobro && (
            <TarjetaFechaProgramada etiqueta="Primer cobro" ayuda="primerCobro" de="el primer cobro" fecha={prestamo.fechaPrimerCobro} />
          )}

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

          {/* Mismo patrón que las tarjetas vecinas (ícono + etiqueta + valor)
              y h-28 fijo: antes llevaba un «—» suelto y dos líneas de texto
              que la hacían más alta que el resto de la fila. */}
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between h-28">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-full bg-amber-50 flex items-center justify-center text-amber-600 shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest inline-flex items-center gap-1 min-w-0 leading-tight">
                <span className="min-w-0 break-words">Interés por Mora</span>
                <AyudaContextual ayuda="interesPorMora" de="el interés por mora" tamano="pequeno" />
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-base font-bold text-rose-600 block leading-none">
                Días en mora: {datos.diasMora}
              </span>
              <Link href="/cuentas-mora"
                className="text-[10px] font-medium text-slate-400 hover:text-accion hover:underline break-words leading-snug">
                Gestionar en Cuentas en Mora
              </Link>
            </div>
          </div>
        </div>
      </section>
  );
}

function clasesBadgeCuotaActual(estadoUI: string | undefined): string {
  if (estadoUI === 'VENCIDO' || estadoUI === 'VENCIDA') return 'bg-rose-100 text-rose-700 border border-rose-200';
  if (estadoUI === 'PARCIAL') return 'bg-amber-100 text-amber-700 border border-amber-200';
  if (estadoUI === 'PAGADO' || estadoUI === 'PAGADA') return 'bg-emerald-100 text-emerald-700 border border-emerald-200';
  return 'bg-blue-100 text-blue-700 border border-blue-200';
}

function textoBadgeCuotaActual(estadoUI: string | undefined): string {
  if (estadoUI === 'PAGADO' || estadoUI === 'PAGADA') return 'Completado';
  if (estadoUI === 'VENCIDO' || estadoUI === 'VENCIDA') return 'Vencida';
  return 'Próxima cuota';
}

function TarjetaCuotaActual({ tipoAmortizacion, cuotaActual, cuotaActualUI, cuotasPagadas, totalCuotas, progresoCuotas }: Readonly<{
  tipoAmortizacion: PrestamoDetalle['tipoAmortizacion'];
  cuotaActual: CuotaConSaldoUI;
  cuotaActualUI: CuotaConSaldoUI & { estadoUI?: string };
  cuotasPagadas: number;
  totalCuotas: number;
  progresoCuotas: number;
}>) {
  const estadoUI = cuotaActualUI?.estadoUI;
  const esVencida = estadoUI === 'VENCIDO' || estadoUI === 'VENCIDA';
  return (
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
                {tipoAmortizacion === 'FRANCESA' ? 'Amortización' : 'Plan de Pagos'}
              </h4>
              <p className="text-sm font-bold text-slate-900">Cuota #{cuotaActualUI?.numero} de {totalCuotas}</p>
            </div>
          </div>
          <span className={cn(
            "px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wide",
            clasesBadgeCuotaActual(estadoUI)
          )}>
            {textoBadgeCuotaActual(estadoUI)}
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
              {esVencida ? 'Cuota Vencida' : 'Próxima Cuota'}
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
  );
}

type CargoReversion = { id: string; motivo: string };

function PanelGestionCuotas({ cargos, cargo, onCargoChange, guardando, onReversar, editandoCuota }: Readonly<{
  cargos: PrestamoDetalle['cuotas'];
  cargo: CargoReversion | null;
  onCargoChange: React.Dispatch<React.SetStateAction<CargoReversion | null>>;
  guardando: boolean;
  onReversar: () => Promise<void>;
  editandoCuota: EdicionCuota | null;
}>) {
  return (
    <>
      {!editandoCuota && cargos.map(c => (
        <div key={c.id} className="mt-3 space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>Prórroga · Cuota {c.numero} · {formatCurrency(Number(c.cargoProrroga))}</strong>
            <button type="button" disabled={guardando} className="min-h-10 font-semibold underline"
              onClick={() => onCargoChange({ id: c.extensionId!, motivo: '' })}>Reversar cargo</button>
          </div>
          {cargo && cargo.id === c.extensionId && (
            <>
              <p>Se retirará solo el cargo autorizado sin cobrar. Se conserva el vencimiento de la prórroga.</p>
              <label className="block font-semibold">Motivo de la reversión (mínimo 10 caracteres){' '}
                <textarea value={cargo.motivo} maxLength={500} disabled={guardando}
                  className="mt-1 block w-full rounded-lg border border-slate-200 bg-white p-2 font-normal"
                  onChange={e => onCargoChange({ ...cargo, motivo: e.target.value })} />
              </label>
              <div className="flex flex-wrap justify-end gap-3">
                <button type="button" disabled={guardando} onClick={() => onCargoChange(null)}>Cancelar</button>
                <button type="button" className="min-h-11 rounded-lg bg-critica px-3 font-semibold text-white disabled:opacity-50"
                  disabled={guardando || cargo.motivo.trim().length < 10}
                  onClick={() => void onReversar()}>Confirmar reversión</button>
              </div>
            </>
          )}
        </div>
      ))}

    </>
  );
}

const tratamientosExcedenteCuota: readonly { value: TratamientoExcedente; label: string; ayuda: string }[] = [
  { value: 'VENCIDAS', label: 'Cuotas vencidas', ayuda: 'Abona primero las obligaciones vencidas, de la más antigua a la más reciente.' },
  { value: 'CAPITAL', label: 'Capital', ayuda: 'Como un abono extraordinario: cubre lo exigible y luego prepaga capital desde la siguiente cuota en adelante, condonando el interés no corrido.' },
  { value: 'SALDO_FAVOR', label: 'Saldo a favor', ayuda: 'Reconoce el dinero a favor del cliente sin aplicarlo a ninguna cuota.' },
  { value: 'DEVOLUCION', label: 'Devolución', ayuda: 'Registra la salida del dinero por caja cuando efectivamente se devuelve.' },
]

function importeEditadoCuota(valor: string) {
  return pesosEditablesCuota.test(valor) ? formatCOPInputValue(valor) : valor
}

function FilaAntesDespues({ etiqueta, antes, despues }: Readonly<{ etiqueta: string; antes: number; despues: number }>) {
  const cambio = antes !== despues
  return (
    <tr className={cambio ? 'bg-emerald-50/60 font-semibold text-emerald-950' : 'text-slate-600'}>
      <th scope="row" className="px-3 py-1.5 text-left font-medium">{etiqueta}</th>
      <td className="px-2 py-1.5 text-right tabular-nums">{formatCurrency(antes)}</td>
      <td className="px-3 py-1.5 text-right tabular-nums">
        {cambio && <span className="sr-only">Cambio: </span>}{formatCurrency(despues)}
      </td>
    </tr>
  )
}

/** Todo lo que el modo «varias cuotas» necesita del padre. */
type LoteCorreccionProps = {
  filas: FilaCorreccionLote[];
  cuotas: CuotaUI[];
  /** Plan completo del crédito: para contar las cuotas «siguientes» a las
   *  que llega la expansión del capital, más allá del tramo elegible del lote. */
  planCompleto: CuotaUI[];
  motivo: string;
  onMotivo: (v: string) => void;
  enRevision: boolean;
  revision: { correcciones: CorreccionCuotaObligacion[]; simulacion: SimulacionEdicionPrestamo; tratamiento: TratamientoExcedente } | null;
  autorizo: boolean;
  onAutorizo: (v: boolean) => void;
  onElegirCuota: (clave: string, cuotaId: string) => void;
  onActualizarFila: (clave: string, edicion: EdicionCuota) => void;
  onAlternarSiguientes: (clave: string, activo: boolean) => void;
  onQuitarFila: (clave: string) => void;
  onAgregarFila: () => void;
  onGuardar: () => void;
  onVolverRevision: () => void;
};

function DialogoCorregirCuota({ editandoCuota, onEditandoCuotaChange, guardando, onGuardarCorreccion,
  revisionCuota, onVolverRevision, tratamientoExcedente, onTratamientoExcedente,
  autorizoCuota, onAutorizoCuota, esHistorica,
  lote, onSolicitarLote, onCerrar }: Readonly<{
  editandoCuota: EdicionCuota | null;
  onEditandoCuotaChange: React.Dispatch<React.SetStateAction<EdicionCuota | null>>;
  guardando: boolean;
  onGuardarCorreccion: () => Promise<void>;
  revisionCuota: { simulacion: SimulacionEdicionPrestamo; tratamiento: TratamientoExcedente } | null;
  onVolverRevision: () => void;
  tratamientoExcedente: TratamientoExcedente;
  onTratamientoExcedente: (t: TratamientoExcedente) => void;
  autorizoCuota: boolean;
  onAutorizoCuota: (v: boolean) => void;
  esHistorica: boolean;
  lote: LoteCorreccionProps | null;
  onSolicitarLote: () => void;
  onCerrar: () => void;
}>) {
  /*
   * Un solo modal para corregir UNA cuota o VARIAS: el alcance se cambia con
   * el selector de arriba sin cerrar la ventana. `modo` recuerda la vista
   * elegida; cuando el padre abre directamente el lote (botón «Corregir
   * varias cuotas») o queda solo la corrección simple, la vista se ajusta
   * sola a lo que haya datos.
   */
  const [modo, setModo] = useState<'una' | 'varias'>('una');
  const hayLote = Boolean(lote?.filas?.length);
  useEffect(() => {
    if (!editandoCuota && hayLote) setModo('varias');
    else if (editandoCuota && !hayLote) setModo('una');
  }, [editandoCuota, hayLote]);
  const vistaLote = hayLote && (modo === 'varias' || !editandoCuota);
  if (!editandoCuota && !hayLote) return null;

  // ── Vista «una cuota» ────────────────────────────────────────────────
  const evaluacionSimple: { valido: boolean; cambio: boolean; correccion: CorreccionCuotaObligacion | null } = editandoCuota
    ? correccionDeValores(editandoCuota, esHistorica)
    : { valido: false, cambio: false, correccion: null };
  const { valido, cambio } = evaluacionSimple;
  const fechaAbonoEditable = editandoCuota ? permiteCorregirFechaAbono(editandoCuota, esHistorica) : false;
  const enRevision = vistaLote ? Boolean(lote?.enRevision) : Boolean(revisionCuota);
  const motivoListo = (editandoCuota?.motivo.trim().length ?? 0) >= 10;
  const puedeConfirmar = !vistaLote && motivoListo && valido && (!enRevision || autorizoCuota);
  const resumenCuota = editandoCuota
    ? revisionCuota?.simulacion.correccionesCuotas?.find((c) => c.cuotaId === editandoCuota.id)
    : undefined;
  const excedente = vistaLote ? lote?.revision?.simulacion.excedente : revisionCuota?.simulacion.excedente;
  const ayudaExcedente = tratamientosExcedenteCuota.find((t) => t.value === tratamientoExcedente)?.ayuda

  // Cifras en vivo para que se vea la relación obligación ↔ abonado mientras
  // se corrige: el interés y la mora viajan intactos, así que el total y el
  // pendiente se recalculan solos con lo que haya en los campos.
  const capitalBorrador = editandoCuota ? parseCOPInputToNumber(editandoCuota.valores.capital) : NaN;
  const pagadoBorrador = editandoCuota ? parseCOPInputToNumber(editandoCuota.valores.pagado) : NaN;
  const capitalVivo = editandoCuota && Number.isSafeInteger(capitalBorrador) && capitalBorrador >= 0
    ? capitalBorrador : editandoCuota?.registrado.capital ?? 0;
  const pagadoVivo = editandoCuota && Number.isSafeInteger(pagadoBorrador) && pagadoBorrador >= 0
    ? pagadoBorrador : editandoCuota?.registrado.pagado ?? 0;
  const editaAbonoSimple = editandoCuota ? permiteCorregirAbonado(editandoCuota, esHistorica) : false;
  const abonadoVivo = editaAbonoSimple ? pagadoVivo : editandoCuota?.registrado.pagado ?? 0;
  const obligacionViva = capitalVivo + (editandoCuota?.registrado.interes ?? 0) + (editandoCuota?.registrado.mora ?? 0);
  const pendienteVivo = Math.max(0, obligacionViva - abonadoVivo);
  const excedenteVivo = Math.max(0, abonadoVivo - obligacionViva);
  // El selector solo aparece cuando la corrección realmente genera excedente:
  // estimado en vivo y confirmado por la simulación si ya corrió.
  const hayExcedente = excedenteVivo > 0 || (excedente?.total ?? 0) > 0

  // Cada cambio en los valores invalida la simulación ya revisada: la
  // corrección que viajó en la huella ya no describe lo que se quiere guardar.
  const actualizarValores = (campo: keyof EdicionCuota['valores']) =>
    (evento: React.ChangeEvent<HTMLInputElement>) => {
      if (!editandoCuota) return;
      onEditandoCuotaChange({
        ...editandoCuota,
        valores: { ...editandoCuota.valores, [campo]: importeEditadoCuota(evento.target.value) },
      })
      if (enRevision) onVolverRevision()
    }

  // ── Vista «varias cuotas» ────────────────────────────────────────────
  const filasLote = lote?.filas ?? [];
  const motivoLoteListo = (lote?.motivo.trim().length ?? 0) >= 10;
  const idsLote = filasLote.map((f) => f.edicion.id).filter(Boolean);
  const hayCuotaVacia = filasLote.some((f) => !f.edicion.id);
  const hayRepetidaLote = new Set(idsLote).size !== idsLote.length;
  // Las cuotas se corrigen en orden y sin saltos: el lote solo puede cubrir
  // las primeras N cuotas pendientes (N = filas). Así no se puede tomar una
  // cuota futura dejando sin corregir la actual.
  const idsPermitidosLote = new Set(
    (lote?.cuotas ?? []).slice(0, Math.max(filasLote.length, 1)).map((c) => c.id as string));
  const haySaltoLote = filasLote.some((f) => f.edicion.id && !idsPermitidosLote.has(f.edicion.id));
  // Cuotas «siguientes» a la de la fila: las posteriores del plan que aún
  // no están pagadas ni anuladas — son las que recibirían el capital si se
  // marca «aplicar a las siguientes». Una cuota pagada no se reescribe: su
  // dinero ya está aplicado.
  const esCuotaCerrada = (c: CuotaUI) =>
    ['PAGADA', 'PAGADO', 'ANULADA', 'ANULADO'].includes(String(c.estadoUI ?? c.estado ?? '').toUpperCase());
  const cuotasSiguientesDe = (fila: FilaCorreccionLote) => {
    const numero = fila.edicion.numero;
    if (!numero) return 0;
    return (lote?.planCompleto ?? []).filter(
      (c) => c.numero > numero && !esCuotaCerrada(c),
    ).length;
  };
  const algunaInvalidaLote = filasLote.some((f) => {
    if (!f.edicion.id) return false;
    const r = correccionDeValores(f.edicion, esHistorica);
    return r.cambio && !r.valido;
  });
  // La expansión cuenta como cambio aunque la fila no toque su propio
  // capital: si las cuotas siguientes tienen otro valor, marcarlas ya es
  // una corrección real aunque esta fila quede igual.
  const hayExpansionLote = filasLote.some((f) => {
    if (!f.capitalSiguientes || !f.edicion.id) return false;
    const capital = parseCOPInputToNumber(f.edicion.valores.capital);
    if (!Number.isSafeInteger(capital) || capital < 0) return false;
    return (lote?.planCompleto ?? []).some(
      (c) => c.numero > f.edicion.numero && !esCuotaCerrada(c) &&
        Number(c.montoCapital ?? c.monto ?? 0) !== capital,
    );
  });
  const hayCambiosLote = hayExpansionLote || filasLote.some((f) => {
    const r = correccionDeValores(f.edicion, esHistorica);
    return r.cambio || tieneCambioFechasCuota(f.edicion, esHistorica);
  });
  const puedeConfirmarLote = Boolean(lote) && motivoLoteListo && !hayCuotaVacia &&
    !hayRepetidaLote && !haySaltoLote && !algunaInvalidaLote && hayCambiosLote && (!enRevision || Boolean(lote?.autorizo));
  const idsOcupados = new Set(idsLote);
  const corregidasLote = lote?.revision?.simulacion.correccionesCuotas?.filter((c) =>
    c.antes.monto !== c.despues.monto || c.antes.montoPagado !== c.despues.montoPagado ||
    c.antes.montoCapital !== c.despues.montoCapital || c.antes.montoInteres !== c.despues.montoInteres ||
    c.antes.montoInteresMora !== c.despues.montoInteresMora) ?? [];
  const excedenteLote = lote?.revision?.simulacion.excedente;
  // El selector de tratamiento solo tiene sentido cuando una corrección
  // deja abonado > obligación: se estima en vivo por fila y se confirma
  // con la simulación cuando ya corrió.
  const excedenteEstimadoLote = filasLote.some((f) => {
    if (!f.edicion.id) return false;
    const { cambio } = correccionDeValores(f.edicion, esHistorica);
    if (!cambio) return false;
    const capital = parseCOPInputToNumber(f.edicion.valores.capital);
    const pagado = parseCOPInputToNumber(f.edicion.valores.pagado);
    if (!Number.isSafeInteger(capital) || capital < 0) return false;
    const abonado = permiteCorregirAbonado(f.edicion, esHistorica)
      ? (Number.isSafeInteger(pagado) && pagado >= 0 ? pagado : f.edicion.registrado.pagado)
      : f.edicion.registrado.pagado;
    const obligacion = capital + f.edicion.registrado.interes + f.edicion.registrado.mora;
    return abonado > obligacion;
  });
  const hayExcedenteLote = excedenteEstimadoLote || (excedenteLote?.total ?? 0) > 0;

  return (
    <Modal isOpen onClose={onCerrar}
      title={vistaLote ? 'Corregir cuotas del plan' : `Corregir la cuota ${editandoCuota?.numero ?? ''}`}
      size={vistaLote ? 'xl' : 'md'}
      footer={
        <>
          <button type="button" disabled={guardando} onClick={onCerrar}
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-white disabled:opacity-50">
            Cancelar
          </button>
          {enRevision && (
            <button type="button" disabled={guardando}
              onClick={() => (vistaLote ? lote?.onVolverRevision() : onVolverRevision())}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-white disabled:opacity-50">
              Volver a editar
            </button>
          )}
          <button type="button" disabled={guardando || !(vistaLote ? puedeConfirmarLote : puedeConfirmar)}
            onClick={() => { if (vistaLote) lote?.onGuardar(); else void onGuardarCorreccion(); }}
            className="rounded-xl bg-accion px-4 py-2 text-sm font-semibold text-white hover:bg-accion-fuerte disabled:opacity-50">
            {guardando ? 'Guardando…' : enRevision ? 'Confirmar corrección' : 'Guardar corrección'}
          </button>
        </>
      }>
      {/* Alcance de la corrección: una cuota o varias, sin cerrar el modal. */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1" role="group"
        aria-label="Cuotas a corregir">
        <button type="button" aria-pressed={!vistaLote} disabled={!editandoCuota || guardando}
          onClick={() => setModo('una')}
          className={cn('rounded-lg px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-50',
            !vistaLote ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
          Una cuota
        </button>
        <button type="button" aria-pressed={vistaLote} disabled={guardando}
          onClick={() => { setModo('varias'); onSolicitarLote(); }}
          className={cn('rounded-lg px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-50',
            vistaLote ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
          Varias cuotas
        </button>
      </div>

      {vistaLote && lote ? (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-slate-600">
            Corrija las fechas y la obligación de varias cuotas del mismo crédito; el cambio queda auditado.
            Las obligaciones se revisan y confirman una sola vez para todo el lote.
            Las cuotas se eligen en orden, sin saltos: el lote cubre las primeras cuotas pendientes del plan.
          </p>
          {lote.filas.map((fila, indice) => (
            <FilaCorreccionLoteUI key={fila.clave} fila={fila} indice={indice}
              cuotas={lote.cuotas.slice(0, Math.max(filasLote.length, 1))}
              idsOcupados={idsOcupados} esHistorica={esHistorica} guardando={guardando}
              cuotasSiguientes={cuotasSiguientesDe(fila)}
              onElegirCuota={lote.onElegirCuota} onActualizar={lote.onActualizarFila}
              onAlternarSiguientes={(activo) => lote.onAlternarSiguientes(fila.clave, activo)}
              onQuitar={lote.onQuitarFila} />
          ))}
          <button type="button" disabled={guardando} onClick={lote.onAgregarFila}
            className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-300 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            <Plus size={14} aria-hidden="true" /> Agregar otra cuota
          </button>
          {hayRepetidaLote && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              Hay cuotas repetidas: cada cuota solo puede corregirse una vez en el lote.
            </p>
          )}
          {haySaltoLote && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              Las cuotas se corrigen en orden, sin saltos: el lote debe cubrir las primeras
              cuotas pendientes del plan, empezando por la actual.
            </p>
          )}
          {!hayCambiosLote && filasLote.length > 0 && (
            <p className="text-xs font-medium text-slate-500">
              Todavía no hay cambios: ajuste una fecha, un capital o un abonado en alguna fila.
            </p>
          )}

          {lote.enRevision && lote.revision && (
            <section aria-label="Revisión de la corrección en lote"
              className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-emerald-900">Revise antes de confirmar</h4>
              {corregidasLote.length > 0 && (
              <div className="mt-2 space-y-3">
                {corregidasLote.map((c) => (
                  <div key={c.cuotaId} className="rounded-lg bg-white/70 p-2">
                    <p className="text-xs font-black text-emerald-950">Cuota {c.numeroCuota}</p>
                    <table className="mt-1 w-full text-sm">
                      <tbody className="divide-y divide-emerald-100">
                        <FilaAntesDespues etiqueta="Obligación" antes={c.antes.monto} despues={c.despues.monto} />
                        <FilaAntesDespues etiqueta="Abonado" antes={c.antes.montoPagado} despues={c.despues.montoPagado} />
                        {c.antes.montoCapital !== c.despues.montoCapital &&
                          <FilaAntesDespues etiqueta="Capital" antes={c.antes.montoCapital} despues={c.despues.montoCapital} />}
                        {c.antes.montoInteres !== c.despues.montoInteres &&
                          <FilaAntesDespues etiqueta="Interés" antes={c.antes.montoInteres} despues={c.despues.montoInteres} />}
                        {c.antes.montoInteresMora !== c.despues.montoInteresMora &&
                          <FilaAntesDespues etiqueta="Mora" antes={c.antes.montoInteresMora} despues={c.despues.montoInteresMora} />}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
              )}
              {lote.revision.simulacion.saldoPendiente != null && (
                <p className="mt-2 text-xs text-emerald-950">
                  Saldo pendiente del crédito después del cambio:{' '}
                  <strong>{formatCurrency(lote.revision.simulacion.saldoPendiente)}</strong>
                </p>
              )}
              {excedenteLote && excedenteLote.total > 0 && (
                <div role="alert" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                  <p>
                    Excedente a favor del cliente: {formatCurrency(excedenteLote.total)} — con el tratamiento
                    «{tratamientosExcedenteCuota.find((t) => t.value === lote.revision?.tratamiento)?.label}» se
                    distribuye así:
                  </p>
                  <ul className="mt-1 list-disc pl-4 font-medium">
                    {excedenteLote.aplicaciones.map((a, i) => (
                      <li key={`a-${i}`}>
                        {formatCurrency(a.monto)} a la cuota {a.numeroCuota}
                        {a.tratamiento === 'CAPITAL' ? ' (prepago de capital)' : ' (cuota vencida)'}.
                      </li>
                    ))}
                    {excedenteLote.remanentes.map((r, i) => (
                      <li key={`r-${i}`}>
                        {formatCurrency(r.monto)} queda {excedenteLote.saldoAFavor > 0 ? 'a favor del cliente' : 'por devolver'}
                        {' '}desde la cuota {r.numeroCuota}.
                      </li>
                    ))}
                    {excedenteLote.interesCondonadoAdicional > 0 && (
                      <li>
                        Interés no corrido condonado: {formatCurrency(excedenteLote.interesCondonadoAdicional)}.
                      </li>
                    )}
                  </ul>
                </div>
              )}
              <label className="mt-3 flex items-start gap-2 text-xs font-medium text-emerald-950">
                <input type="checkbox" checked={lote.autorizo} disabled={guardando}
                  onChange={(e) => lote.onAutorizo(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                Confirmo que los soportes justifican corregir la obligación de estas cuotas
                {excedenteLote && excedenteLote.total > 0 ? ' y el tratamiento del excedente' : ''}.
              </label>
            </section>
          )}

          {hayExcedenteLote && (
            <div>
              <label htmlFor="correccion-lote-tratamiento" className="block text-xs font-semibold text-slate-700">
                Si alguna corrección deja dinero a favor del cliente, ¿cómo se trata?
              </label>
              <div className="mt-1">
                <Selector id="correccion-lote-tratamiento" etiqueta="Tratamiento del excedente"
                  opciones={tratamientosExcedenteCuota} value={tratamientoExcedente}
                  disabled={guardando} onChange={onTratamientoExcedente} />
              </div>
              <AyudaTratumientoExcedente valor={tratamientoExcedente} />
            </div>
          )}

          <label className="block text-xs font-semibold text-slate-700">
            Motivo del lote (mínimo 10 caracteres, aplica a todas las correcciones){' '}
            <input type="text" value={lote.motivo} maxLength={300}
              onChange={(e) => lote.onMotivo(e.target.value)}
              placeholder="Ej.: la importación asumió abonos que la tarjeta no registra"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </label>
        </div>
      ) : editandoCuota ? (
        <>
      <p className="text-xs text-slate-600">
        Corrija las fechas y la obligación de la cuota; el cambio queda auditado.
      </p>
      <div className="mt-4 space-y-5">
        <section aria-label="Fechas de la cuota">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">Fechas</h4>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-700">
              Fecha de pago / abono (opcional)
              <CampoFecha value={editandoCuota.fechaAbono}
                disabled={!fechaAbonoEditable}
                onChange={(valor) => onEditandoCuotaChange({ ...editandoCuota, fechaAbono: valor })} />
              {!fechaAbonoEditable && (
                <span className="mt-1 block text-[11px] font-medium text-slate-500">
                  {editandoCuota.tienePagoReal
                    ? 'Esta cuota tiene un pago real registrado: su fecha se corrige desde el historial de pagos.'
                    : 'Esta cuota no tiene abono registrado; la fecha del pago real se corrige desde el historial de pagos.'}
                </span>
              )}
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Fecha de vencimiento (opcional)
              <CampoFecha value={editandoCuota.fecha}
                onChange={(valor) => onEditandoCuotaChange({ ...editandoCuota, fecha: valor })} />
            </label>
          </div>
        </section>

        <section aria-label="Valor de la cuota">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">Valor de la cuota</h4>
          <p className="mt-1 text-[11px] font-medium text-slate-500">
            Corrija el capital de la obligación y, en cartera importada, el abonado real.
            <AyudaContextual ayuda="correccionDeCuota" de="cómo corregir la cuota" tamano="pequeno" />
          </p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <fieldset className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <legend className="px-1 text-[11px] font-black uppercase tracking-wider text-slate-500">
                Obligación de la cuota
              </legend>
              <div className="space-y-2">
                <div>
                  <label htmlFor={`correccion-cuota-${editandoCuota.id}-capital`}
                    className="block min-h-9 text-[11px] font-semibold leading-tight text-slate-600">
                    Capital
                  </label>
                  <input id={`correccion-cuota-${editandoCuota.id}-capital`}
                    className={cn('mt-0.5 min-h-11 w-full rounded-lg border px-3 py-2 text-sm tabular-nums',
                      cambio ? 'border-blue-400 bg-blue-50' : 'border-slate-300 bg-white')}
                    inputMode="numeric" disabled={guardando}
                    value={editandoCuota.valores.capital}
                    onChange={actualizarValores('capital')} />
                </div>
                <dl className="space-y-1 text-xs">
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-slate-500">Interés pactado</dt>
                    <dd className="tabular-nums font-semibold text-slate-600">
                      {formatCurrency(editandoCuota.registrado.interes)}
                    </dd>
                  </div>
                  {editandoCuota.registrado.mora > 0 && (
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-slate-500">Mora registrada</dt>
                      <dd className="tabular-nums font-semibold text-slate-600">
                        {formatCurrency(editandoCuota.registrado.mora)}
                      </dd>
                    </div>
                  )}
                  <div className="flex items-baseline justify-between gap-2 border-t border-slate-200 pt-1.5">
                    <dt className="font-bold text-slate-700">Total obligación</dt>
                    <dd className={cn('tabular-nums font-black',
                      obligacionViva !== editandoCuota.registrado.capital + editandoCuota.registrado.interes + editandoCuota.registrado.mora
                        ? 'text-blue-700' : 'text-slate-800')}>
                      {formatCurrency(obligacionViva)}
                    </dd>
                  </div>
                </dl>
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <legend className="px-1 text-[11px] font-black uppercase tracking-wider text-slate-500">
                Abonado
              </legend>
              <div className="space-y-2">
                {editaAbonoSimple ? (
                  <div>
                    <label htmlFor={`correccion-cuota-${editandoCuota.id}-pagado`}
                      className="block min-h-9 text-[11px] font-semibold leading-tight text-slate-600">
                      Abonado real
                    </label>
                    <input id={`correccion-cuota-${editandoCuota.id}-pagado`}
                      className={cn('mt-0.5 min-h-11 w-full rounded-lg border px-3 py-2 text-sm tabular-nums',
                        cambio ? 'border-blue-400 bg-blue-50' : 'border-slate-300 bg-white')}
                      inputMode="numeric" disabled={guardando}
                      value={editandoCuota.valores.pagado}
                      onChange={actualizarValores('pagado')} />
                    <p className="mt-1 text-[11px] font-medium text-slate-500">
                      Cuánto entregó realmente el cliente; la carga lo había asumido.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600">
                    Abonado registrado:{' '}
                    <strong className="tabular-nums text-slate-800">
                      {formatCurrency(editandoCuota.registrado.pagado)}
                    </strong>
                    <span className="mt-0.5 block text-[11px] font-medium text-slate-500">
                      Los pagos reales se corrigen desde el historial de pagos, no aquí.
                    </span>
                  </p>
                )}
                {editandoCuota.desglose && (
                  <p className="text-[11px] font-medium text-slate-500">
                    De lo abonado:{' '}
                    <span className="font-semibold text-blue-700">
                      capital {formatCurrency(editandoCuota.desglose.capital)}
                    </span>
                    {' · '}
                    <span className="font-semibold text-violet-700">
                      interés {formatCurrency(editandoCuota.desglose.interes)}
                    </span>
                    {editandoCuota.desglose.mora > 0 && (
                      <>
                        {' · '}
                        <span className="font-semibold text-amber-700">
                          mora {formatCurrency(editandoCuota.desglose.mora)}
                        </span>
                      </>
                    )}
                  </p>
                )}
                <dl className="space-y-1 border-t border-slate-200 pt-2 text-xs">
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-slate-500">Pendiente por cobrar</dt>
                    <dd className="tabular-nums font-bold text-slate-800">
                      {formatCurrency(pendienteVivo)}
                    </dd>
                  </div>
                  {excedenteVivo > 0 && (
                    <p role="alert" className="text-[11px] font-semibold text-amber-700">
                      El abonado supera la obligación por {formatCurrency(excedenteVivo)}:
                      se genera un excedente a favor del cliente.
                    </p>
                  )}
                </dl>
              </div>
            </fieldset>
          </div>
          {cambio && !valido && (
            <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
              Los importes deben ser pesos enteros no negativos y la cuota debe conservar una obligación mayor que cero.
            </p>
          )}
          {cambio && valido && hayExcedente && (
            <div className="mt-3">
              <label htmlFor="correccion-cuota-tratamiento" className="block text-xs font-semibold text-slate-700">
                Tratamiento del excedente (si la corrección deja dinero a favor del cliente)
              </label>
              <div className="mt-1">
                <Selector id="correccion-cuota-tratamiento" etiqueta="Tratamiento del excedente"
                  opciones={tratamientosExcedenteCuota} value={tratamientoExcedente}
                  disabled={guardando} onChange={onTratamientoExcedente} />
              </div>
              {ayudaExcedente && (
                <p className="mt-1 text-[11px] font-medium text-slate-500">{ayudaExcedente}</p>
              )}
            </div>
          )}
        </section>

        {enRevision && (
          <section aria-label="Revisión de la corrección"
            className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
            <h4 className="text-xs font-black uppercase tracking-wider text-emerald-900">Revise antes de confirmar</h4>
            {resumenCuota && (
            <table className="mt-2 w-full text-sm">
              <thead className="text-[11px] text-slate-500">
                <tr><th scope="col" className="px-3 py-1 text-left font-semibold">Concepto</th>
                  <th scope="col" className="px-2 py-1 text-right font-semibold">Registrado</th>
                  <th scope="col" className="px-3 py-1 text-right font-semibold">Corregido</th></tr>
              </thead>
              <tbody className="divide-y divide-emerald-100">
                <FilaAntesDespues etiqueta="Obligación de la cuota" antes={resumenCuota.antes.monto} despues={resumenCuota.despues.monto} />
                <FilaAntesDespues etiqueta="Abonado" antes={resumenCuota.antes.montoPagado} despues={resumenCuota.despues.montoPagado} />
                {resumenCuota.antes.montoCapital !== resumenCuota.despues.montoCapital &&
                  <FilaAntesDespues etiqueta="Capital" antes={resumenCuota.antes.montoCapital} despues={resumenCuota.despues.montoCapital} />}
                {resumenCuota.antes.montoInteres !== resumenCuota.despues.montoInteres &&
                  <FilaAntesDespues etiqueta="Interés" antes={resumenCuota.antes.montoInteres} despues={resumenCuota.despues.montoInteres} />}
                {resumenCuota.antes.montoInteresMora !== resumenCuota.despues.montoInteresMora &&
                  <FilaAntesDespues etiqueta="Mora" antes={resumenCuota.antes.montoInteresMora} despues={resumenCuota.despues.montoInteresMora} />}
              </tbody>
            </table>
            )}
            {revisionCuota?.simulacion.saldoPendiente != null && (
              <p className="mt-2 text-xs text-emerald-950">
                Saldo pendiente del crédito después del cambio:{' '}
                <strong>{formatCurrency(revisionCuota.simulacion.saldoPendiente)}</strong>
              </p>
            )}
            {excedente && excedente.total > 0 && (
              <p role="alert" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                Excedente a favor del cliente: {formatCurrency(excedente.total)} — se trata según
                «{tratamientosExcedenteCuota.find((t) => t.value === revisionCuota?.tratamiento)?.label}».
              </p>
            )}
            <label className="mt-3 flex items-start gap-2 text-xs font-medium text-emerald-950">
              <input type="checkbox" checked={autorizoCuota} disabled={guardando}
                onChange={(e) => onAutorizoCuota(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300" />
              Confirmo que los soportes justifican corregir la obligación de esta cuota
              {excedente && excedente.total > 0 ? ' y el tratamiento del excedente' : ''}.
            </label>
          </section>
        )}

        <label className="block text-xs font-semibold text-slate-700">
          Motivo (mínimo 10 caracteres){' '}
          <input type="text" value={editandoCuota.motivo} maxLength={300}
            onChange={(e) => onEditandoCuotaChange({ ...editandoCuota, motivo: e.target.value })}
            placeholder="Ej.: el cliente abonó 300.000 y no la cuota completa"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
        </label>
      </div>
        </>
      ) : null}
    </Modal>
  );
}

/** Explica en palabras qué hace cada tratamiento del excedente con las cuotas. */
function AyudaTratumientoExcedente({ valor }: Readonly<{ valor: TratamientoExcedente }>) {
  const explicacion: Record<TratamientoExcedente, string> = {
    VENCIDAS: 'El dinero a favor baja primero a las cuotas vencidas, de la más antigua a la más reciente: cada una queda pagada o reducida antes de tocar las que aún no vencen. Es lo que el cliente espera: «pagué de más, que se descuente de lo que debo».',
    CAPITAL: 'Como un abono extraordinario: cubre primero lo ya exigible y luego prepaga capital desde la siguiente cuota hacia adelante, reduciendo el capital de las cuotas futuras. El interés que ya no se va a causar queda condonado y se muestra aparte en la revisión.',
    SALDO_FAVOR: 'No toca ninguna cuota: el dinero queda registrado a favor del cliente y se descuenta de su próximo pago o se devuelve cuando lo pida. Las cuotas siguen debiendo lo mismo.',
    DEVOLUCION: 'No toca ninguna cuota: registra la salida del dinero por caja (se devuelve en efectivo o transferencia). Solo elegir esta opción cuando la devolución ya se hizo o se hace en el momento.',
  };
  return <p className="mt-1 text-[11px] font-medium text-slate-500">{explicacion[valor]}</p>;
}

/** Una fila del lote: la cuota, sus fechas y sus valores, todo editable. */
function FilaCorreccionLoteUI({ fila, indice, cuotas, idsOcupados, esHistorica, guardando,
  cuotasSiguientes, onElegirCuota, onActualizar, onAlternarSiguientes, onQuitar }: Readonly<{
  fila: FilaCorreccionLote;
  indice: number;
  cuotas: CuotaUI[];
  /** Cuotas ya tomadas por otras filas del lote. */
  idsOcupados: Set<string>;
  esHistorica: boolean;
  guardando: boolean;
  cuotasSiguientes: number;
  onElegirCuota: (clave: string, cuotaId: string) => void;
  onActualizar: (clave: string, edicion: EdicionCuota) => void;
  onAlternarSiguientes: (activo: boolean) => void;
  onQuitar: (clave: string) => void;
}>) {
  const e = fila.edicion;
  const { valido, cambio } = correccionDeValores(e, esHistorica);
  const fechaAbonoEditable = permiteCorregirFechaAbono(e, esHistorica);
  const opciones = cuotas.map((c) => ({
    value: c.id as string,
    label: `Cuota ${c.numero} · vence ${formatDate(c.fechaVencimientoProrroga || c.fecha)}`,
    disabled: idsOcupados.has(c.id as string) && c.id !== e.id,
  }));
  const capitalBorrador = parseCOPInputToNumber(e.valores.capital);
  const pagadoBorrador = parseCOPInputToNumber(e.valores.pagado);
  const capitalVivo = Number.isSafeInteger(capitalBorrador) && capitalBorrador >= 0 ? capitalBorrador : e.registrado.capital;
  const pagadoVivo = Number.isSafeInteger(pagadoBorrador) && pagadoBorrador >= 0 ? pagadoBorrador : e.registrado.pagado;
  const editaAbonoLote = permiteCorregirAbonado(e, esHistorica);
  const abonadoVivo = editaAbonoLote ? pagadoVivo : e.registrado.pagado;
  const obligacionViva = capitalVivo + e.registrado.interes + e.registrado.mora;
  const pendienteVivo = Math.max(0, obligacionViva - abonadoVivo);
  const excedenteVivo = Math.max(0, abonadoVivo - obligacionViva);
  const hayCambio = cambio || tieneCambioFechasCuota(e, esHistorica);

  const cambiarValor = (campo: keyof EdicionCuota['valores']) =>
    (evento: React.ChangeEvent<HTMLInputElement>) =>
      onActualizar(fila.clave, { ...e, valores: { ...e.valores, [campo]: importeEditadoCuota(evento.target.value) } });

  return (
    <fieldset className={cn('rounded-xl border p-3',
      hayCambio ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-slate-50/60')}>
      <legend className="flex w-full items-center justify-between gap-2 px-1">
        <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
          Corrección {indice + 1}{e.numero ? ` · cuota ${e.numero}` : ''}
        </span>
        <button type="button" disabled={guardando} onClick={() => onQuitar(fila.clave)}
          aria-label={`Quitar la corrección ${indice + 1}`}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40">
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
          Cuota a corregir
          <Selector value={e.id} onChange={(v) => onElegirCuota(fila.clave, v)}
            opciones={opciones} placeholder="Seleccione la cuota" etiqueta="Cuota a corregir"
            disabled={guardando} className="mt-1" />
        </label>
        <label className="block text-xs font-semibold text-slate-700">
          Fecha de pago / abono (opcional)
          <CampoFecha value={e.fechaAbono} disabled={!fechaAbonoEditable || !e.id || guardando}
            onChange={(valor) => onActualizar(fila.clave, { ...e, fechaAbono: valor })} />
        </label>
        <label className="block text-xs font-semibold text-slate-700">
          Fecha de vencimiento (opcional)
          <CampoFecha value={e.fecha} disabled={!e.id || guardando}
            onChange={(valor) => onActualizar(fila.clave, { ...e, fecha: valor })} />
        </label>
        <div>
          <label htmlFor={`${fila.clave}-capital`} className="block min-h-9 text-[11px] font-semibold leading-tight text-slate-600">
            Capital de la obligación
          </label>
          <input id={`${fila.clave}-capital`} inputMode="numeric" disabled={guardando || !e.id}
            className={cn('mt-0.5 min-h-11 w-full rounded-lg border px-3 py-2 text-sm tabular-nums',
              cambio ? 'border-blue-400 bg-white' : 'border-slate-300 bg-white')}
            value={e.valores.capital} onChange={cambiarValor('capital')} />
          {e.id && cuotasSiguientes > 0 && (
            <label className="mt-1.5 flex cursor-pointer items-start gap-2 text-[11px] font-semibold leading-snug text-slate-600">
              <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-blue-600"
                checked={Boolean(fila.capitalSiguientes)} disabled={guardando}
                onChange={(ev) => onAlternarSiguientes(ev.target.checked)} />
              <span>
                Aplicar este capital también a las {cuotasSiguientes} cuotas
                siguientes
                <span className="block font-medium text-slate-400">
                  Conserva el interés y el abonado de cada cuota.
                </span>
              </span>
            </label>
          )}
        </div>
        <div>
          {editaAbonoLote ? (
            <>
              <label htmlFor={`${fila.clave}-pagado`} className="block min-h-9 text-[11px] font-semibold leading-tight text-slate-600">
                Abonado real
              </label>
              <input id={`${fila.clave}-pagado`} inputMode="numeric" disabled={guardando || !e.id}
                className="mt-0.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums"
                value={e.valores.pagado} onChange={cambiarValor('pagado')} />
            </>
          ) : (
            <p className="text-xs text-slate-600">
              Abonado registrado:{' '}
              <strong className="tabular-nums text-slate-800">{formatCurrency(e.registrado.pagado)}</strong>
              <span className="mt-0.5 block text-[11px] font-medium text-slate-500">
                Los pagos reales se corrigen desde el historial de pagos.
              </span>
            </p>
          )}
        </div>
      </div>
      {e.id && (
        <dl className="mt-2 grid grid-cols-3 gap-2 border-t border-slate-200/80 pt-2 text-[11px]">
          <div>
            <dt className="text-slate-500">Interés pactado</dt>
            <dd className="tabular-nums font-semibold text-slate-700">{formatCurrency(e.registrado.interes)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Total obligación</dt>
            <dd className={cn('tabular-nums font-black',
              obligacionViva !== e.registrado.capital + e.registrado.interes + e.registrado.mora
                ? 'text-blue-700' : 'text-slate-800')}>
              {formatCurrency(obligacionViva)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Pendiente por cobrar</dt>
            <dd className="tabular-nums font-bold text-slate-800">{formatCurrency(pendienteVivo)}</dd>
          </div>
        </dl>
      )}
      {e.id && cambio && !valido && (
        <p role="alert" className="mt-2 text-[11px] font-medium text-rose-700">
          Los importes deben ser pesos enteros no negativos y la cuota debe conservar una obligación mayor que cero.
        </p>
      )}
      {e.id && excedenteVivo > 0 && (
        <p role="alert" className="mt-2 text-[11px] font-semibold text-amber-700">
          El abonado supera la obligación por {formatCurrency(excedenteVivo)}: en la revisión se decide a qué cuotas va ese dinero.
        </p>
      )}
    </fieldset>
  );
}

function EncabezadoCliente({ prestamo, isArticle, articuloDelCredito, estadoPrestamoUI, onVerCliente }: Readonly<{
  prestamo: PrestamoDetalle;
  isArticle: boolean;
  articuloDelCredito: ReturnType<typeof describirArticuloDelCredito>;
  estadoPrestamoUI: string;
  onVerCliente: () => void;
}>) {
  return (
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
                 <button onClick={onVerCliente} className="group flex items-center gap-2 text-left">
                   <h2 className="text-2xl md:text-3xl font-black text-slate-900 group-hover:text-blue-600 transition-colors">
                     {prestamo.clienteNombre}
                   </h2>
                   <ChevronRight className="w-5 h-5 text-slate-300 group-hover:text-blue-600 transition-colors" />
                 </button>
              </div>
           </div>
           <span className={cn("px-4 py-1.5 rounded-full text-xs font-black tracking-widest uppercase border", getEstadoColor(estadoPrestamoUI))}>
              {estadoPrestamoUI === 'PENDIENTE_APROBACION' ? 'Pendiente de Aprobación' : humanizeEnumLabel(estadoPrestamoUI)}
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
  );
}

function cargosReversibles(prestamo: DetallePrestamoProps['prestamo'], puedeEditar: boolean) {
  if (!puedeEditar || !['ACTIVO', 'EN_MORA'].includes(prestamo.estado)) return [];
  return prestamo.cuotas.filter(c => c.extensionId && Number(c.cargoProrroga) > 0);
}

export default function DetallePrestamo({ prestamo, onCorregirCuota, onReprogramarCuota }: Readonly<DetallePrestamoProps>) {
  const [activeTab, setActiveTab] = useState<'info' | 'cuotas' | 'documentos'>('cuotas');
  const [showClienteModal, setShowClienteModal] = useState(false);
  const [cuotaPage, setCuotaPage] = useState(1);
  // Al cambiar de crédito la paginación de cuotas vuelve a la primera página.
  useEffect(() => { setCuotaPage(1) }, [prestamo?.id])
  const CUOTAS_PER_PAGE = Number.MAX_SAFE_INTEGER;
  // Estados de asignación de mora removidos: acción se realiza desde Cuentas en Mora
  const { user } = useAuth();
  const { showNotification } = useNotification();
  const esAdminCuotas = (user?.rol === 'ADMIN' || user?.rol === 'SUPER_ADMINISTRADOR') &&
    Boolean(onCorregirCuota) && prestamo.estado !== 'PERDIDA';
  const [editandoCuota, setEditandoCuota] = useState<EdicionCuota | null>(null);
  const [guardandoCuota, setGuardandoCuota] = useState(false);
  // Corrección de la obligación por cuota: primero se simula contra el plan
  // administrativo (misma regla que EditarPrestamoModal) y solo con el
  // resultado a la vista se confirma con motivo y autorización.
  const [revisionCuota, setRevisionCuota] = useState<{
    correcciones: CorreccionCuotaObligacion[]
    simulacion: SimulacionEdicionPrestamo
    tratamiento: TratamientoExcedente
  } | null>(null);
  const [tratamientoExcedente, setTratamientoExcedente] = useState<TratamientoExcedente>('VENCIDAS');
  const [autorizoCuota, setAutorizoCuota] = useState(false);
  useEffect(() => {
    setRevisionCuota(null);
    setAutorizoCuota(false);
    setTratamientoExcedente('VENCIDAS');
  }, [editandoCuota?.id]);

  /* Corrección en lote: el mismo diálogo pero con varias cuotas a la vez,
     como el registro de pagos en lote de oficina. Cada fila corrige su
     cuota (fechas, capital y —en histórica— el abonado); la obligación de
     todas viaja en UNA simulación y UNA confirmación del plan
     administrativo, y las fechas se aplican después por cuota. */
  const [editandoLote, setEditandoLote] = useState<FilaCorreccionLote[] | null>(null);
  const [motivoLote, setMotivoLote] = useState('');
  const [revisionLote, setRevisionLote] = useState<{
    correcciones: CorreccionCuotaObligacion[]
    simulacion: SimulacionEdicionPrestamo
    tratamiento: TratamientoExcedente
  } | null>(null);
  const [autorizoLote, setAutorizoLote] = useState(false);
  useEffect(() => {
    setRevisionLote(null);
    setAutorizoLote(false);
    setTratamientoExcedente('VENCIDAS');
    setMotivoLote('');
  }, [editandoLote === null]);

  // La corrección de fecha aplica a cualquier cuota del crédito: las que ya
  // tienen pagos, abonos parciales o prórroga conservan su estado (el backend
  // lo garantiza), así que no hay razón para esconder el botón en el front.
  const cuotaCorregible = (c: (typeof prestamo.cuotas)[number]) =>
    esAdminCuotas && Boolean(c.id);

  const [cargo, setCargo] = useState<{ id: string; motivo: string } | null>(null);
  const cargos = cargosReversibles(prestamo, esAdminCuotas);

  async function reversarCargo() {
    if (!cargo || guardandoCuota || cargo.motivo.trim().length < 10) return;
    setGuardandoCuota(true);
    try {
      const resultado = await prestamosService.reversarCargoProrroga(prestamo.id, cargo.id, cargo.motivo.trim());
      showNotification('success', formatCurrency(resultado.montoReversado), 'Cargo de prórroga revertido');
      setCargo(null);
      onCorregirCuota?.();
    } catch (error) {
      showNotification('error', mensajeDeError(error, 'No se pudo reversar este cargo.', { operacionFinanciera: true }), 'Prórroga');
    } finally {
      setGuardandoCuota(false);
    }
  }

  /** Aplica los cambios de fecha pendientes por el endpoint documental. */
  async function guardarFechasCuota(e: EdicionCuota, motivo: string): Promise<boolean> {
    const esHistorica = Boolean(prestamo.cargaHistoricaEn);
    const cambioVencimiento =
      e.fecha !== e.fechaOriginal ? e.fecha : undefined;
    const cambioAbono = permiteCorregirFechaAbono(e, esHistorica) &&
      e.fechaAbono !== e.fechaAbonoOriginal
      ? e.fechaAbono
      : undefined;
    if (!cambioVencimiento && !cambioAbono) return true;
    await prestamosService.corregirFechaCuota(prestamo.id, e.id, {
      ...(cambioVencimiento ? { nuevaFechaVencimiento: cambioVencimiento } : {}),
      ...(cambioAbono ? { nuevaFechaPago: cambioAbono } : {}),
      motivo,
    });
    return true;
  }

  /** ¿La fila tiene algún cambio de fecha pendiente? */
  function fechasPendientesCuota(e: EdicionCuota): boolean {
    return tieneCambioFechasCuota(e, Boolean(prestamo.cargaHistoricaEn));
  }

  async function guardarCorreccionCuota() {
    if (!editandoCuota || guardandoCuota) return;
    if (editandoCuota.motivo.trim().length < 10) {
      showNotification('warning', 'El motivo debe tener al menos 10 caracteres.', 'Corrección de cuota');
      return;
    }
    const esHistorica = Boolean(prestamo.cargaHistoricaEn);
    const { valido, cambio, correccion } = correccionDeValores(editandoCuota, esHistorica);
    if (!valido) {
      showNotification('warning',
        'Los valores corregidos deben ser pesos enteros no negativos y la cuota debe conservar una obligación mayor que cero.',
        'Corrección de cuota');
      return;
    }
    const cambioVencimiento = editandoCuota.fecha !== editandoCuota.fechaOriginal;
    const cambioAbono = permiteCorregirFechaAbono(editandoCuota, esHistorica) &&
      editandoCuota.fechaAbono !== editandoCuota.fechaAbonoOriginal;

    // Paso 1 — si hay valores por corregir y todavía no se revisó la
    // simulación (o cambió el tratamiento del excedente), se simula primero.
    if (cambio && (!revisionCuota || revisionCuota.tratamiento !== tratamientoExcedente)) {
      setGuardandoCuota(true);
      try {
        const datos: CambiosPlanAdministrativo = {
          version: prestamo.version,
          correccionesCuotas: [correccion!],
          tratamientoExcedente,
        };
        const simulacion = await prestamosService.simularPlanAdministrativo(prestamo.id, datos);
        setRevisionCuota({ correcciones: [correccion!], simulacion, tratamiento: tratamientoExcedente });
        setAutorizoCuota(false);
      } catch (error) {
        showNotification('error', mensajeDeError(error, 'No se pudo simular la corrección.', { operacionFinanciera: true }), 'Corrección de cuota');
      } finally {
        setGuardandoCuota(false);
      }
      return;
    }

    setGuardandoCuota(true);
    try {
      if (revisionCuota) {
        // Paso 2 — confirmar la corrección de la obligación con la huella
        // simulada. Toda corrección de valores exige autorización: el dinero
        // ya se movió una vez y esto reescribe la obligación, no un pago.
        await prestamosService.confirmarPlanAdministrativo(prestamo.id, {
          version: prestamo.version,
          correccionesCuotas: revisionCuota.correcciones,
          tratamientoExcedente: revisionCuota.tratamiento,
          motivo: editandoCuota.motivo.trim(),
          huella: revisionCuota.simulacion.huella ?? '',
          tipoCambio: 'CORRECCION',
          autorizaAjusteCartera: true,
        });
        // Las fechas pendientes se aplican después: son corrección
        // documental y no entran en la huella del plan.
        if (cambioVencimiento || cambioAbono) {
          try {
            await guardarFechasCuota(editandoCuota, editandoCuota.motivo.trim());
          } catch (fechaError) {
            showNotification('warning',
              `La cuota quedó corregida, pero la fecha no: ${mensajeDeError(fechaError, 'intente de nuevo.', { operacionFinanciera: true })}`,
              'Corrección de cuota');
          }
        }
        showNotification('success', `La obligación de la cuota ${editandoCuota.numero} fue corregida.`, 'Cuota actualizada');
      } else {
        if (!cambioVencimiento && !cambioAbono) {
          showNotification('warning', 'No hay cambios que guardar.', 'Corrección de cuota');
          return;
        }
        await guardarFechasCuota(editandoCuota, editandoCuota.motivo.trim());
        showNotification('success', `La fecha de la cuota ${editandoCuota.numero} fue corregida.`, 'Cuota actualizada');
      }
      setEditandoCuota(null);
      setRevisionCuota(null);
      onCorregirCuota?.();
    } catch (error) {
      // Una huella rechazada (409) significa que algo cambió desde la
      // simulación: se descarta la revisión para volver a simular.
      if ((error as { status?: number })?.status === 409) setRevisionCuota(null);
      showNotification('error', mensajeDeError(error, 'No se pudo corregir la cuota.', { operacionFinanciera: true }), 'Error');
    } finally {
      setGuardandoCuota(false);
    }
  }

  /* ── Corrección en lote ────────────────────────────────────────────────
   * Una fila por cuota. Las obligaciones de todas las filas viajan en UNA
   * simulación y UNA confirmación (el backend acepta `correccionesCuotas`
   * con hasta 200 entradas y calcula el excedente agregado); las fechas se
   * aplican después, una a una, porque son corrección documental fuera de
   * la huella del plan. Si una fecha falla, las obligaciones ya quedaron
   * corregidas y se avisa cuáles fechas faltaron por aplicar.
   */

  const filaLoteVacia = (): FilaCorreccionLote => ({
    clave: `fila-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    edicion: edicionCuotaVacia(),
  });

  const abrirLoteCuotas = () => {
    if (editandoLote?.length) return;
    // Si se llega desde la corrección de una cuota, esa fila conserva lo ya
    // digitado (fechas, valores y motivo) siempre que esté dentro del tramo
    // que el lote puede cubrir (las primeras cuotas pendientes, sin saltos);
    // si no, arranca con la primera cuota corregible: el caso más común es
    // corregir cuotas seguidas.
    const primerasDelLote = new Set(
      cuotasParaLote.slice(0, 2).map((c) => c.id as string));
    const primera = editandoCuota && editandoCuota.id && primerasDelLote.has(editandoCuota.id)
      ? editandoCuota
      : (cuotasParaLote[0]
        ? datosEdicionCuota(cuotasParaLote[0], Boolean(prestamo.cargaHistoricaEn))
        : edicionCuotaVacia());
    setEditandoLote([{ clave: `fila-${Date.now()}`, edicion: primera }, filaLoteVacia()]);
    setMotivoLote(primera.motivo ?? '');
  };

  /** Cierra el modal de corrección limpiando los dos alcances a la vez. */
  const cerrarCorreccionCuotas = () => {
    setEditandoCuota(null);
    setEditandoLote(null);
    setRevisionCuota(null);
    setRevisionLote(null);
    setAutorizoCuota(false);
    setAutorizoLote(false);
  };

  const actualizarFilaLote = (clave: string, edicion: EdicionCuota) => {
    setEditandoLote((prev) => prev?.map((f) => (f.clave === clave ? { ...f, edicion } : f)) ?? null);
    setRevisionLote(null);
    setAutorizoLote(false);
  };

  const alternarCapitalSiguientesLote = (clave: string, activo: boolean) => {
    setEditandoLote((prev) =>
      prev?.map((f) => (f.clave === clave ? { ...f, capitalSiguientes: activo } : f)) ?? null);
    setRevisionLote(null);
    setAutorizoLote(false);
  };

  const elegirCuotaLote = (clave: string, cuotaId: string) => {
    const cuota = cuotasParaLote.find((c) => c.id === cuotaId);
    if (!cuota) return;
    actualizarFilaLote(clave, { ...datosEdicionCuota(cuota, Boolean(prestamo.cargaHistoricaEn)), motivo: motivoLote });
  };

  const quitarFilaLote = (clave: string) => {
    setEditandoLote((prev) => {
      const filas = prev?.filter((f) => f.clave !== clave) ?? [];
      return filas.length ? filas : null;
    });
    setRevisionLote(null);
    setAutorizoLote(false);
  };

  const agregarFilaLote = () => {
    setEditandoLote((prev) => (prev ? [...prev, filaLoteVacia()] : prev));
    setRevisionLote(null);
    setAutorizoLote(false);
  };

  async function guardarCorreccionLote() {
    if (!editandoLote?.length || guardandoCuota) return;
    if (motivoLote.trim().length < 10) {
      showNotification('warning', 'El motivo debe tener al menos 10 caracteres.', 'Corrección de cuotas');
      return;
    }
    const esHistorica = Boolean(prestamo.cargaHistoricaEn);
    const evaluadas = editandoLote.map((f) => ({ fila: f, ...correccionDeValores(f.edicion, esHistorica) }));

    // La misma cuota no puede aparecer dos veces: el backend la corregiría
    // dos veces con el último valor y la primera corrección se perdería.
    const idsVistos = new Set<string>();
    const duplicada = evaluadas.some(({ fila }) => {
      if (!fila.edicion.id) return false;
      if (idsVistos.has(fila.edicion.id)) return true;
      idsVistos.add(fila.edicion.id);
      return false;
    });
    if (duplicada) {
      showNotification('warning', 'Hay cuotas repetidas en el lote: cada cuota solo puede corregirse una vez.', 'Corrección de cuotas');
      return;
    }
    const sinCuota = evaluadas.some(({ fila }) => !fila.edicion.id);
    if (sinCuota) {
      showNotification('warning', 'Todas las filas deben tener una cuota seleccionada.', 'Corrección de cuotas');
      return;
    }
    const invalida = evaluadas.find(({ valido, cambio }) => cambio && !valido);
    if (invalida) {
      showNotification('warning',
        `La cuota ${invalida.fila.edicion.numero || ''} tiene valores que no son pesos enteros no negativos, o quedaría sin obligación.`,
        'Corrección de cuotas');
      return;
    }
    const correccionesPropias = evaluadas.map((e) => e.correccion).filter((c): c is CorreccionCuotaObligacion => c !== null);

    /*
     * «Aplicar este capital a las cuotas siguientes»: cada fila marcada
     * agrega una corrección por cada cuota posterior del plan que siga
     * abierta (ni pagada ni anulada), conservando su interés, su mora y su
     * abonado — solo cambia el capital. Las cuotas ya tomadas por otra fila
     * del lote ganan: la corrección explícita manda sobre la expandida, y
     * dos expansiones que se solapen no duplican la cuota.
     */
    const esCuotaCerradaPlan = (c: CuotaUI) =>
      ['PAGADA', 'PAGADO', 'ANULADA', 'ANULADO'].includes(String(c.estadoUI ?? c.estado ?? '').toUpperCase());
    const tomados = new Set(correccionesPropias.map((c) => c.cuotaId));
    const correccionesExpandidas: CorreccionCuotaObligacion[] = [];
    for (const { fila, valido } of evaluadas) {
      if (!fila.capitalSiguientes || !fila.edicion.id || !valido) continue;
      const capital = parseCOPInputToNumber(fila.edicion.valores.capital);
      if (!Number.isSafeInteger(capital) || capital < 0) continue;
      for (const c of cuotasConSaldoUI) {
        if (!c.id || c.numero <= fila.edicion.numero) continue;
        if (tomados.has(c.id) || esCuotaCerradaPlan(c)) continue;
        const capitalActual = Number(c.montoCapital ?? c.monto ?? 0);
        if (capital === capitalActual) continue;
        tomados.add(c.id);
        correccionesExpandidas.push({
          cuotaId: c.id,
          montoCapital: capital,
          montoInteres: Number(c.montoInteres ?? 0),
        });
      }
    }
    const correcciones = [...correccionesPropias, ...correccionesExpandidas];
    if (correcciones.length > 200) {
      showNotification('warning',
        'La expansión del capital supera el máximo de 200 correcciones por lote: reduzca el alcance o corrija en varias tandas.',
        'Corrección de cuotas');
      return;
    }

    const filasConFechas = evaluadas.filter(({ fila }) => fechasPendientesCuota(fila.edicion));
    if (!correcciones.length && !filasConFechas.length) {
      showNotification('warning', 'No hay cambios que guardar en el lote.', 'Corrección de cuotas');
      return;
    }

    // Paso 1 — simulación única de todas las obligaciones del lote.
    if (correcciones.length && (!revisionLote || revisionLote.tratamiento !== tratamientoExcedente)) {
      setGuardandoCuota(true);
      try {
        const datos: CambiosPlanAdministrativo = {
          version: prestamo.version,
          correccionesCuotas: correcciones,
          tratamientoExcedente,
        };
        const simulacion = await prestamosService.simularPlanAdministrativo(prestamo.id, datos);
        setRevisionLote({ correcciones, simulacion, tratamiento: tratamientoExcedente });
        setAutorizoLote(false);
      } catch (error) {
        showNotification('error', mensajeDeError(error, 'No se pudo simular la corrección.', { operacionFinanciera: true }), 'Corrección de cuotas');
      } finally {
        setGuardandoCuota(false);
      }
      return;
    }

    setGuardandoCuota(true);
    try {
      if (revisionLote) {
        // Paso 2 — confirmación única con la huella simulada.
        await prestamosService.confirmarPlanAdministrativo(prestamo.id, {
          version: prestamo.version,
          correccionesCuotas: revisionLote.correcciones,
          tratamientoExcedente: revisionLote.tratamiento,
          motivo: motivoLote.trim(),
          huella: revisionLote.simulacion.huella ?? '',
          tipoCambio: 'CORRECCION',
          autorizaAjusteCartera: true,
        });
      }
      // Las fechas van después, una a una: son documentales y no entran en
      // la huella. Si una falla se reporta y las demás siguen.
      const fallidas: number[] = [];
      for (const { fila } of filasConFechas) {
        try {
          await guardarFechasCuota(fila.edicion, motivoLote.trim());
        } catch {
          fallidas.push(fila.edicion.numero);
        }
      }
      const hechas = filasConFechas.length - fallidas.length;
      if (fallidas.length) {
        showNotification('warning',
          `Obligaciones corregidas, pero la fecha no se aplicó en la(s) cuota(s) ${fallidas.join(', ')}: ${fallidas.length === hechas + fallidas.length ? 'revise y reintente' : 'las demás sí quedaron'}.`,
          'Corrección de cuotas');
      } else {
        showNotification('success',
          correcciones.length
            ? `Se corrigieron ${correcciones.length} cuota(s) del plan${hechas ? ` y ${hechas} fecha(s)` : ''}.`
            : `Se corrigieron ${hechas} fecha(s) de cuota.`,
          'Cuotas actualizadas');
      }
      setEditandoLote(null);
      setRevisionLote(null);
      onCorregirCuota?.();
    } catch (error) {
      if ((error as { status?: number })?.status === 409) setRevisionLote(null);
      showNotification('error', mensajeDeError(error, 'No se pudo corregir el lote de cuotas.', { operacionFinanciera: true }), 'Error');
    } finally {
      setGuardandoCuota(false);
    }
  }

  const isArticle = prestamo.tipoPrestamo?.toUpperCase() === 'ARTICULO';
  const precioRegistrado = Number(prestamo.precioVentaArticulo);
  const valorArticulo = Number.isFinite(precioRegistrado) && precioRegistrado > 0 ? precioRegistrado : null;
  const inicial = prestamo.cuotaInicial;
  /*
   * «A financiar» es el capital del crédito (`montoPrestamo`): en artículos el
   * backend lo deriva del bien (precio − inicial) salvo que la deuda
   * registrada difiera — cartera histórica donde lo financiado no cuadra con
   * el precio del artículo. En ese caso manda `monto`, igual que en el saldo.
   */
  const aFinanciar = Number.isFinite(Number(prestamo.montoPrestamo)) && Number(prestamo.montoPrestamo) > 0
    ? Number(prestamo.montoPrestamo)
    : isArticle && valorArticulo !== null && inicial != null && inicial >= 0 && inicial <= valorArticulo
      ? (Math.round(valorArticulo * 100) - Math.round(inicial * 100)) / 100
      : null;
  // La obligación total del crédito de artículo es el precio del artículo más
  // el interés: la inicial forma parte de la obligación y se descuenta del
  // abonado, no del capital financiado. Así «Abonado a la fecha» (inicial +
  // cuotas) resta contra esta cifra y el saldo cuadra.
  const obligacionFinanciada = aFinanciar !== null && prestamo.interesTotal != null
    ? (Math.round((aFinanciar + (inicial ?? 0)) * 100) + Math.round(prestamo.interesTotal * 100)) / 100
    : null;

  // La cabecera nombra el articulo financiado; sin el, el expediente de un
  // televisor y el de una nevera se leen igual.
  const articuloDelCredito = describirArticuloDelCredito({
    producto: prestamo.producto,
    productoCodigo: prestamo.productoCodigo,
    articuloHistorico: prestamo.articuloHistorico,
  });

  const baseFinanciada = Number(prestamo.montoTotal || 0);
  const montoAbonado = baseFinanciada - Number(prestamo.saldoPendiente || 0);

  const progresoPorcentaje = baseFinanciada > 0
    ? Math.round((montoAbonado / baseFinanciada) * 100)
    : 0;

  // Calcular saldo restante acumulado por cuota y detectar cuota actual.
  // «Saldo Capital」 recorre la deuda real del crédito (`montoPrestamo`, lo
  // financiado). En artículos el capital programado en las cuotas puede
  // sumar distinto —el calendario de la tarjeta y la deuda son dos verdades
  // desde la corrección de cartera histórica— así que cada cuota amortiza
  // su parte proporcional y la última absorbe el redondeo. En efectivo el
  // capital de cada cuota ya es la deuda, como siempre.
  const cuotasConSaldo = useMemo(() => {
    const capitalProgramado = Number(prestamo.montoPrestamo || 0);
    const sumaCapitalProgramado = isArticle
      ? prestamo.cuotas.reduce((s, c) => s + Number(c.montoCapital ?? 0), 0)
      : 0;
    const capitalDeCuota = (c: (typeof prestamo.cuotas)[number], i: number): number => {
      if (!isArticle) return Number(c.montoCapital ?? 0);
      if (sumaCapitalProgramado > 0) {
        return (capitalProgramado * Number(c.montoCapital ?? 0)) / sumaCapitalProgramado;
      }
      return prestamo.cuotas.length > 0 ? capitalProgramado / prestamo.cuotas.length : 0;
    };
    // El acumulador es la cuota mas el saldo que se le calcula: el tipo se DERIVA de la
    // lista que se recorre en vez de declararse aparte.
    type CuotaConSaldo = (typeof prestamo.cuotas)[number] & { saldoRestante: number }
    return prestamo.cuotas.reduce((acc: CuotaConSaldo[], c, i) => {
      const prevSaldo: number = acc.length === 0 ? capitalProgramado : acc[acc.length - 1].saldoRestante;
      /*
       * La última cuota absorbe el remanente: si el capital programado en las
       * cuotas no suma exactamente `montoPrestamo` —cartera histórica donde la
       * deuda real difiere del calendario, en artículo o en efectivo— la tabla
       * cierra en $0 en vez de dejar un saldo fantasma o negativo.
       */
      const capital = i === prestamo.cuotas.length - 1
        ? prevSaldo
        : capitalDeCuota(c, i);
      // El saldo siempre decrece cuota a cuota (tanto pagadas como pendientes),
      // para mostrar el saldo proyectado correcto en la tabla de amortización.
      const newSaldo = Math.max(0, prevSaldo - capital);
      acc.push({ ...c, saldoRestante: Math.round(newSaldo * 100) / 100 });
      return acc;
    }, []);
  }, [prestamo.cuotas, prestamo.montoPrestamo, isArticle]);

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

    const cuotaVencidaDesdeKey = fechaMasTemprana(vencidas)
    const proximoPagoProgramadoKey = fechaMasTemprana(futuras)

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
    return (cuotasConSaldo || []).map((c) => ({
      ...c,
      estadoUI: estadoEfectivoCuota(
        c.estado,
        normalizeDateKey(c.fechaVencimientoProrroga || c.fecha),
        hoyBogotaKey,
      ),
    }))
  }, [cuotasConSaldo, hoyBogotaKey]);

  /*
   * La barra mide lo abonado sobre lo pactado en las cuotas, no solo las
   * cuotas cerradas: una cuota PARCIAL llena su parte en vez de esperar a
   * completarse — en cartera histórica todas vienen parciales y con el
   * conteo simple la barra se quedaba en 0% aunque ya se hubiera abonado.
   * Llega a 100% cuando la última cuota queda cubierta.
   */
  const progresoCuotas = useMemo(() => {
    if (totalCuotas === 0) return 0;
    let abonado = 0;
    let pactado = 0;
    for (const c of cuotasConSaldoUI) {
      const { abonoConocido, montoCuota } = datosCuota(c);
      pactado += montoCuota;
      abonado += Math.min(Math.max(abonoConocido ?? 0, 0), montoCuota);
    }
    if (pactado <= 0) return 0;
    return Math.min(100, Math.round((abonado / pactado) * 100));
  }, [cuotasConSaldoUI, totalCuotas]);

  /*
   * La reprogramación es para la cuota donde el cliente está pagando: la
   * última no pagada que ya tiene abonos; si ninguna tiene, la primera por
   * vencimiento efectivo. Reprogramar una cuota lejana no le sirve al que
   * ya va en la 19 — igual que el cobrador, que reprograma la cuota vigente
   * de la visita, no una cualquiera del plan.
   */
  const cuotaVigenteReprogram = useMemo(() => {
    const pendientes = cuotasConSaldoUI.filter(
      (c) => !['PAGADA', 'PAGADO', 'ANULADA', 'ANULADO'].includes(String(c.estadoUI ?? '').toUpperCase()),
    );
    if (!pendientes.length) return undefined;
    const conAbonos = pendientes.filter(
      (c) => Number(c.montoPagado ?? 0) > 0 || Boolean(c.fechaPago),
    );
    if (conAbonos.length) return conAbonos[conAbonos.length - 1];
    const claveEfectiva = (c: (typeof pendientes)[number]) =>
      normalizeDateKey(c.fechaVencimientoProrroga || c.fecha) || '9999-99-99';
    return pendientes.reduce((a, b) => (claveEfectiva(a) <= claveEfectiva(b) ? a : b));
  }, [cuotasConSaldoUI]);

  // Reprogramar desde oficina: solo en la cuota vigente —la que el cliente
  // está pagando— porque mover otra no le sirve. Nunca en pagadas ni
  // anuladas: el dinero ya se aplicó a esa fecha. El backend valida el
  // resto (préstamo cerrado, límite de días por frecuencia) y mueve
  // únicamente esa cuota, no el cliente ni las demás.
  const cuotaReprogramable = (c: CuotaUI) =>
    Boolean(onReprogramarCuota) && Boolean(c.id) &&
    c.id === cuotaVigenteReprogram?.id;

  /** La cuota del plan que representa cada fila del lote, para el selector. */
  const cuotasParaLote = useMemo(() =>
    cuotasConSaldoUI.filter((c) => c.id && cuotaCorregible(c)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cuotasConSaldoUI, esAdminCuotas]);

  /*
   * En el teléfono el plan va paginado: un crédito de 52 cuotas eran 52
   * tarjetas una tras otra y el modal se volvía infinito. Doce por página
   * caben en pantalla y el paginador devuelve el control. En escritorio la
   * tabla sigue mostrando todo, que ahí sí se compara de un vistazo.
   */
  const CUOTAS_POR_PAGINA = 12
  const totalPaginasCuotas = Math.max(1, Math.ceil(cuotasConSaldoUI.length / CUOTAS_POR_PAGINA))
  const paginaCuotas = Math.min(cuotaPage, totalPaginasCuotas)
  const cuotasMovil = useMemo(
    () => cuotasConSaldoUI.slice((paginaCuotas - 1) * CUOTAS_POR_PAGINA, paginaCuotas * CUOTAS_POR_PAGINA),
    [cuotasConSaldoUI, paginaCuotas],
  )

  const cuotaActualUI = useMemo(() => {
    if (!cuotaActual) return cuotaActual
    return {
      ...(cuotaActual),
      estadoUI: estadoEfectivoCuota(
        cuotaActual.estado,
        normalizeDateKey(cuotaActual.fecha),
        hoyBogotaKey,
      ),
    }
  }, [cuotaActual, hoyBogotaKey])
  // No mostrar monto sugerido de mora aquí; se asigna desde Cuentas en Mora

  return (
    <div className="w-full p-6 md:p-8 space-y-8">
      {/* 1. Header: Datos del Cliente (Full Width) */}
      <EncabezadoCliente
        prestamo={prestamo}
        isArticle={isArticle}
        articuloDelCredito={articuloDelCredito}
        estadoPrestamoUI={estadoPrestamoUI}
        onVerCliente={() => setShowClienteModal(true)}
      />

      <ResumenCuenta
        prestamo={prestamo}
        isArticle={isArticle}
        valorArticulo={valorArticulo}
        datos={{
          inicial,
          aFinanciar,
          obligacionFinanciada,
          progresoPorcentaje,
          montoAbonado,
          capitalPagado: capitalPagadoUI,
          interesPagado: interesPagadoUI,
          cuotaVencidaDesdeKey,
          proximoPagoProgramadoKey,
          diasMora,
        }}
      />

      {/* Tabs de Navegación */}
      <div className="border-b border-slate-200">
        {/* En móvil las tres pestañas no caben (~500px en ~340px útiles):
            la barra se desliza en horizontal y cada pestaña conserva su
            ancho para que el icono SVG no se aplaste. */}
        <nav className="flex space-x-4 overflow-x-auto sm:space-x-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            onClick={() => setActiveTab('cuotas')}
            className={cn(
              "py-4 px-1 inline-flex shrink-0 items-center gap-2 border-b-2 font-bold text-sm whitespace-nowrap transition-colors",
              activeTab === 'cuotas'
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
            )}
          >
            <Calendar className="h-4 w-4 shrink-0" />
            Plan de Pagos
          </button>
          <button
            onClick={() => setActiveTab('info')}
            className={cn(
              "py-4 px-1 inline-flex shrink-0 items-center gap-2 border-b-2 font-bold text-sm whitespace-nowrap transition-colors",
              activeTab === 'info'
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
            )}
          >
            <FileText className="h-4 w-4 shrink-0" />
            Detalles y Garantía
          </button>
          <button
            onClick={() => setActiveTab('documentos')}
            className={cn(
              "py-4 px-1 inline-flex shrink-0 items-center gap-2 border-b-2 font-bold text-sm whitespace-nowrap transition-colors",
              activeTab === 'documentos'
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
            )}
          >
            <ImageIcon className="h-4 w-4 shrink-0" />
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

            {prestamo.cargaHistoricaEn ? (
              <DistribucionAbonoHistorico cuotas={cuotasConSaldoUI} />
            ) : null}

            {esAdminCuotas && (
              <div className="flex justify-end">
                <button type="button" onClick={abrirLoteCuotas}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50">
                  <Pencil size={13} aria-hidden="true" /> Corregir varias cuotas
                </button>
              </div>
            )}

            {/* Tarjeta de Amortización - Cuota Actual */}
            {cuotaActual && (
              <TarjetaCuotaActual
                tipoAmortizacion={prestamo.tipoAmortizacion}
                cuotaActual={cuotaActual}
                cuotaActualUI={cuotaActualUI}
                cuotasPagadas={cuotasPagadas}
                totalCuotas={totalCuotas}
                progresoCuotas={progresoCuotas}
              />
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
            <div className="space-y-3 md:hidden">
              {cuotasMovil.map((cuota) => (
                <CuotaCardMovil
                  key={cuota.numero}
                  cuota={cuota}
                  esCuotaActual={Boolean(cuotaActual && cuota.numero === cuotaActual.numero)}
                  corregible={cuotaCorregible(cuota)}
                  cargaHistoricaEn={Boolean(prestamo.cargaHistoricaEn)}
                  onEditar={setEditandoCuota}
                  onReprogramar={cuotaReprogramable(cuota) && cuota.id ? () => onReprogramarCuota?.({ id: cuota.id as string, numero: cuota.numero }) : undefined}
                />
              ))}
              {cuotasConSaldoUI.length > CUOTAS_POR_PAGINA && (
                <Paginador
                  pagina={paginaCuotas}
                  totalPaginas={totalPaginasCuotas}
                  onCambiar={setCuotaPage}
                  resumen={`Cuotas ${cuotasMovil.length ? (paginaCuotas - 1) * CUOTAS_POR_PAGINA + 1 : 0}–${Math.min(paginaCuotas * CUOTAS_POR_PAGINA, cuotasConSaldoUI.length)} de ${cuotasConSaldoUI.length}`}
                  className="mt-1"
                />
              )}
            </div>

            {/* Tabla de Amortización: de tableta hacia arriba. */}
            <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50/50">
                <tr>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">#</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Fecha Pago</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Vencimiento</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Cuota</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Abono</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Pendiente</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Saldo Capital</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Estado</th>
                  <th scope="col" className="px-3 py-3 text-left text-[10px] font-black text-slate-400 uppercase tracking-widest">Gestión ruta</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-100">
                {cuotasConSaldoUI.map((cuota) => (
                  <FilaCuotaTabla
                    key={cuota.numero}
                    cuota={cuota}
                    esCuotaActual={Boolean(cuotaActual && cuota.numero === cuotaActual.numero)}
                    corregible={cuotaCorregible(cuota)}
                    cargaHistoricaEn={Boolean(prestamo.cargaHistoricaEn)}
                    onEditar={setEditandoCuota}
                    onReprogramar={cuotaReprogramable(cuota) && cuota.id ? () => onReprogramarCuota?.({ id: cuota.id as string, numero: cuota.numero }) : undefined}
                  />
                ))}
              </tbody>
            </table>

            {/* Paginador de cuotas removido: se muestran todas las cuotas */}
            </div>

        <PanelGestionCuotas
          cargos={cargos}
          cargo={cargo}
          onCargoChange={setCargo}
          guardando={guardandoCuota}
          onReversar={reversarCargo}
          editandoCuota={editandoCuota}
        />

          </div>
        )}

        {activeTab === 'info' && (
          <PestanaInformacion prestamo={prestamo} isArticle={isArticle} valorArticulo={valorArticulo} />
        )}

        {activeTab === 'documentos' && (
          <PestanaDocumentos fotos={prestamo.fotos} />
        )}
      </div>

      {/*
        * El modal de corrección de cuotas vive fuera del condicional de
        * pestañas: antes el de lote se desmontaba al cambiar de tab y la
        * ventana desaparecía con el borrador intacto pero invisible.
        */}
      <DialogoCorregirCuota
        editandoCuota={editandoCuota}
        onEditandoCuotaChange={setEditandoCuota}
        guardando={guardandoCuota}
        onGuardarCorreccion={guardarCorreccionCuota}
        revisionCuota={revisionCuota}
        onVolverRevision={() => { setRevisionCuota(null); setAutorizoCuota(false) }}
        tratamientoExcedente={tratamientoExcedente}
        onTratamientoExcedente={(t) => {
          setTratamientoExcedente(t)
          setRevisionCuota(null)
          setAutorizoCuota(false)
          setRevisionLote(null)
          setAutorizoLote(false)
        }}
        autorizoCuota={autorizoCuota}
        onAutorizoCuota={setAutorizoCuota}
        esHistorica={Boolean(prestamo.cargaHistoricaEn)}
        lote={editandoLote ? {
          filas: editandoLote,
          cuotas: cuotasParaLote,
          planCompleto: cuotasConSaldoUI,
          motivo: motivoLote,
          onMotivo: setMotivoLote,
          enRevision: Boolean(revisionLote),
          revision: revisionLote,
          autorizo: autorizoLote,
          onAutorizo: setAutorizoLote,
          onElegirCuota: elegirCuotaLote,
          onActualizarFila: actualizarFilaLote,
          onAlternarSiguientes: alternarCapitalSiguientesLote,
          onQuitarFila: quitarFilaLote,
          onAgregarFila: agregarFilaLote,
          onGuardar: () => void guardarCorreccionLote(),
          onVolverRevision: () => { setRevisionLote(null); setAutorizoLote(false) },
        } : null}
        onSolicitarLote={abrirLoteCuotas}
        onCerrar={cerrarCorreccionCuotas}
      />

      {showClienteModal && (
        <ClientePortalModal
          clientId={prestamo.clienteId}
          onClose={() => setShowClienteModal(false)}
        />
      )}
      
      
    </div>
  );
}
