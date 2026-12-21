"use client";
import { formatFechaBogota } from '@/lib/format-date'
import { riesgoClienteBadgeClasses, humanizeEnumLabel } from '@/lib/display-labels'

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  User,
  Phone,
  Mail,
  MapPin,
  Calendar,
  FileText,
  DollarSign,
  TrendingUp,
  AlertCircle,
  CheckCircle,
  MessageSquare,
  CreditCard,
  Plus,
  ExternalLink,
  Camera,
  Image as ImageIcon,
  Map as MapIcon,
} from "lucide-react";
import { formatCurrency, resolveMediaUrl } from "@/lib/utils";
import DetallePrestamoModal from "@/components/prestamos/DetallePrestamoModal";
import PagoDetalleModal from "@/components/dashboards/shared/PagoDetalleModal";
import type { ArchivoMultimediaPago } from '@/services/pagos-service';
import type { SituacionFinancieraCliente } from '@/services/clientes-service';
import Tooltip from '@/components/ui/Tooltip';
import { Selector } from '@/components/ui/Selector';
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'
import BotonCerrarModal from '@/components/ui/BotonCerrarModal';


// Interfaces alineadas con Prisma y el Dominio
export type NivelRiesgo = "VERDE" | "AMARILLO" | "ROJO" | "LISTA_NEGRA";
export type EstadoAprobacion =
  | "PENDIENTE"
  | "APROBADO"
  | "RECHAZADO"
  | "CANCELADO";
export type EstadoPrestamo =
  | "BORRADOR"
  | "PENDIENTE_APROBACION"
  | "ACTIVO"
  | "EN_MORA"
  | "PAGADO"
  | "INCUMPLIDO"
  | "PERDIDA";

export interface Cliente {
  id: string;
  codigo: string;
  dni: string;
  nombres: string;
  apellidos: string;
  correo: string | null;
  telefono: string;
  direccion: string | null;
  referencia: string | null;
  referencia1Nombre?: string | null;
  referencia1Telefono?: string | null;
  referencia2Nombre?: string | null;
  referencia2Telefono?: string | null;
  nivelRiesgo: NivelRiesgo;
  situacionFinanciera?: SituacionFinancieraCliente;
  puntaje: number;
  enListaNegra: boolean;
  estadoAprobacion: EstadoAprobacion;
  // Campos auxiliares para UI
  fechaRegistro: string;
  ocupacion?: string;
  avatarColor?: string;
  ruta?: string;
  fotos?: string[];
  categoria?: { id: string; nombre: string; color?: string };
}

export interface Prestamo {
  id: string;
  producto: string;
  montoTotal: number;
  montoPagado: number;
  montoPendiente: number;
  cuotasTotales: number;
  cuotasPagadas: number;
  cuotasPendientes: number;
  fechaInicio: string;
  fechaVencimiento: string;
  proximoPago: string;
  estado: EstadoPrestamo;
  tasaInteres: number;
  diasMora?: number;
  /** Lo que ya venció y sigue sin pagarse: la deuda exigible del crédito. */
  saldoVencido?: number;
  /** La parte de `saldoVencido` que corresponde a intereses moratorios. */
  interesesMora?: number;
  cuotasVencidas?: number;
  icono: React.ReactNode;
  categoria: string;
}

export interface Pago {
  id: string;
  fecha: string;
  monto: number;
  /**
   * Las cuotas que cubrio el pago, en texto.
   *
   * Era `number` y siempre valia 1, porque el portal lo sacaba de
   * `p.detalles[0].cuota.numeroCuota` y el detalle del cliente no traia `detalles`. Ya
   * los trae, y un pago puede repartirse entre VARIAS cuotas, asi que un solo numero no
   * alcanza: viene la lista ("9" o "9, 10"), o '—' si no se sabe.
   */
  cuota: string;
  metodo: string;
  estado: "confirmado" | "pendiente" | "anulado";
  referencia?: string;
  /**
   * El credito al que aplico el pago. La pestana Pagos agrupa por el, igual
   * que Comentarios: sin el dato, un cliente con varios creditos veia un solo
   * listado donde no se sabia a cual credito fue cada abono.
   */
  prestamoId?: string | null;
  /** Etiqueta legible del credito ("Nevera duplex · En mora"). */
  prestamoEtiqueta?: string;
  icono: React.ReactNode;
  /** Los adjuntos del pago (comprobantes). Mismo tipo que usa `pagos-service`. */
  archivos?: ArchivoMultimediaPago[];
  /**
   * Lo que se sabe del abono importado (`hist-`): la cuota de la que salio y
   * el credito al que pertenecia. Sin `Pago` detras no hay cobrador,
   * comprobante ni desglose; esto es todo lo que el registro historico
   * conserva y lo que el modal de detalle puede mostrar.
   */
  historico?: {
    prestamoId: string | null;
    credito: string;
    numeroCuota: number | null;
    totalCuotas: number | null;
    fechaVencimiento: string | null;
    montoCuota: number | null;
    estadoCuota: string | null;
    interesMora: number | null;
    /** Desglose de la cuota tal como quedo en la importacion. */
    capitalCuota: number | null;
    interesCuota: number | null;
    /** Del credito al que pertenece el abono (estado y saldo de HOY). */
    estadoCredito: string | null;
    saldoPendienteCredito: number | null;
    frecuenciaPago: string | null;
  };
}

export interface Comentario {
  id: string;
  fecha: string;
  autor: string;
  rolAutor: string;
  contenido: string;
  tipo: "observacion" | "llamada" | "visita" | "incidencia";
  avatarColor: string;
  /** El credito al que pertenece la nota; la pestana los agrupa por el. */
  prestamoId?: string | null;
  /** Etiqueta legible del credito ("Nevera duplex · ACTIVO"). */
  prestamoEtiqueta?: string;
  /** A que elemento del credito se refiere: "Pago 1024", "Visita 2026-01-…". */
  elemento?: string;
  /** Si la nota viene de un pago, su id para abrir el detalle. */
  pagoId?: string;
}

const COMENTARIOS_VISIBLES_POR_GRUPO = 4

function textoCuotasVencidasPendientes(total: number | null): string {
  if (total === null) return 'Vencimientos no disponibles'
  if (total === 1) return '1 cuota vencida pendiente'
  if (total > 1) return `${total} cuotas vencidas pendientes`
  return 'Sin cuotas vencidas pendientes'
}

/**
 * Las notas se muestran agrupadas por credito: cada grupo lleva su etiqueta
 * y las lineas de dentro dicen a que elemento se refieren (pago, visita,
 * nota del plan). El orden de los grupos es el del comentario mas reciente.
 */
function agruparComentariosPorCredito(comentarios: Comentario[]) {
  const grupos = new Map<string, { id: string; etiqueta: string; prestamoId: string | null; items: Comentario[] }>()
  for (const c of comentarios) {
    const key = c.prestamoId ?? 'cliente'
    let g = grupos.get(key)
    if (!g) {
      g = { id: key, etiqueta: c.prestamoEtiqueta || 'General del cliente', prestamoId: c.prestamoId ?? null, items: [] }
      grupos.set(key, g)
    }
    g.items.push(c)
  }
  return [...grupos.values()]
}

/**
 * Los pagos se muestran agrupados por credito, igual que los comentarios:
 * cada grupo lleva su etiqueta y el total cobrado en el, y conserva el orden
 * reciente->antiguo (el primero en aparecer fija la posicion del grupo).
 */
function agruparPagosPorCredito(pagos: Pago[]) {
  const grupos = new Map<
    string,
    { id: string; etiqueta: string; items: Pago[]; total: number }
  >()
  for (const p of pagos) {
    const key = p.prestamoId ?? p.historico?.prestamoId ?? 'sin-credito'
    let g = grupos.get(key)
    if (!g) {
      g = {
        id: key,
        etiqueta:
          p.prestamoEtiqueta ??
          p.historico?.credito ??
          'Sin crédito identificado',
        items: [],
        total: 0,
      }
      grupos.set(key, g)
    }
    g.items.push(p)
    g.total += p.monto
  }
  return [...grupos.values()]
}

interface ClienteDetalleProps {
  cliente: Cliente;
  prestamos: Prestamo[];
  pagos: Pago[];
  comentarios: Comentario[];
  onContact?: () => void;
  onNewLoan?: () => void;
  onSaveNote?: (note: string, prestamoId: string) => void | Promise<void>;
}

const ClienteDetalleElegante: React.FC<ClienteDetalleProps> = ({
  cliente,
  prestamos,
  pagos,
  comentarios,
  onSaveNote,
}) => {
  const [activeTab, setActiveTab] = useState<
    "resumen" | "prestamos" | "pagos" | "comentarios" | "fotos"
  >("resumen");
  const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
  const [newNote, setNewNote] = useState("");
  const [creditoDeNota, setCreditoDeNota] = useState("");
  const [idPrestamoAVer, setIdPrestamoAVer] = useState<string | null>(null);
  const [pagoADetalle, setPagoADetalle] = useState<Pago | null>(null);
  // Los abonos de la importacion historica no tienen `Pago` detras: su id es
  // `hist-<cuotaId>` y GET /payments/:id devuelve 404. Se abre un resumen
  // propio en vez del modal de detalle, que para ellos siempre fallaba.
  const [pagoHistorico, setPagoHistorico] = useState<Pago | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);
  // Grupos de comentarios desplegados: un crédito con decenas de notas no
  // debe estirar la pestaña; se ven las primeras y el resto bajo demanda.
  const [gruposComentariosAbiertos, setGruposComentariosAbiertos] = useState<Set<string>>(new Set());

  const fotosArr = cliente.fotos ?? [];

  const lightboxItem =
    lightboxIndex != null && fotosArr[lightboxIndex]
      ? fotosArr[lightboxIndex]
      : null;

  useEffect(() => {
    if (lightboxIndex == null) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIndex(null);
      if (e.key === "ArrowLeft") {
        setLightboxIndex((prev) => {
          if (prev == null || !fotosArr.length) return prev;
          return (prev - 1 + fotosArr.length) % fotosArr.length;
        });
      }
      if (e.key === "ArrowRight") {
        setLightboxIndex((prev) => {
          if (prev == null || !fotosArr.length) return prev;
          return (prev + 1) % fotosArr.length;
        });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxIndex, fotosArr.length]);

  useEffect(() => {
    setIsZoomed(false);
  }, [lightboxIndex]);

  const calcularTotales = () => {
    const normalizarEstado = (estado: unknown) =>
      String(estado || "")
        .toUpperCase()
        .trim();
    const esPrestamoEnMora = (estado: unknown) => {
      const e = normalizarEstado(estado);
      return e === "EN_MORA" || e === "MORA" || e === "EN MORA";
    };
    const esPrestamoActivo = (estado: unknown) => {
      const e = normalizarEstado(estado);
      if (!e) return false;
      if (e === "BORRADOR") return false;
      if (
        e === "PAGADO" ||
        e === "PAGADA" ||
        e === "CANCELADO" ||
        e === "CANCELADA" ||
        e === "RECHAZADO" ||
        e === "RECHAZADA"
      )
        return false;
      if (e === "INCUMPLIDO" || e === "ANULADO" || e === "ANULADA")
        return false;
      return true;
    };

    const totalPrestamos = prestamos.reduce(
      (sum, p) => sum + (p.montoTotal ?? 0),
      0,
    );
    const totalPagado = prestamos.reduce(
      (sum, p) => sum + (p.montoPagado ?? 0),
      0,
    );
    const totalPendiente = prestamos.reduce(
      (sum, p) => sum + (p.montoPendiente ?? 0),
      0,
    );
    const prestamosActivos = prestamos.filter((p) =>
      esPrestamoActivo(p.estado),
    ).length;
    const prestamosEnMora = prestamos.filter((p) =>
      esPrestamoEnMora(p.estado),
    ).length;
    const situacion = cliente.situacionFinanciera;
    const conDetalle = prestamos.length > 0 && prestamos.every(p => p.saldoVencido != null);
    const totalSaldoVencido = situacion?.saldoVencido ?? (conDetalle ? prestamos.reduce(
      (sum, p) => sum + (p.saldoVencido || 0),
      0,
    ) : null);
    const totalInteresesMora = situacion?.interesesMora ?? (conDetalle ? prestamos.reduce(
      (sum, p) => sum + (p.interesesMora || 0),
      0,
    ) : null);
    const totalCuotasVencidas = situacion?.cuotasVencidasPendientes ?? (conDetalle ? prestamos.reduce(
      (sum, p) => sum + (p.cuotasVencidas || 0),
      0,
    ) : null);

    return {
      totalPrestamos,
      totalPagado,
      totalPendiente,
      prestamosActivos,
      prestamosEnMora,
      totalSaldoVencido,
      totalInteresesMora,
      totalCuotasVencidas
    };
  };

  const totales = calcularTotales();
  const riesgoPorMora = cliente.situacionFinanciera?.nivelRiesgoPorDias

  // Función para obtener color de estado de préstamo
  const getEstadoColor = (estado: EstadoPrestamo) => {
    switch (estado) {
      case "ACTIVO":
        return "text-emerald-700 bg-emerald-50 border border-emerald-200";
      case "EN_MORA":
        return "text-rose-700 bg-rose-50 border border-rose-200";
      case "PENDIENTE_APROBACION":
        return "text-amber-700 bg-amber-50 border border-amber-200";
      case "PAGADO":
        return "text-blue-700 bg-blue-50 border border-blue-200";
      case "INCUMPLIDO":
        return "text-slate-700 bg-slate-50 border border-slate-200";
      default:
        return "text-slate-700 bg-slate-50 border border-slate-200";
    }
  };

  // Función para obtener color de riesgo
  // Una sola definicion para toda la aplicacion: `riesgoClienteBadgeClasses`.
  // Esta copia usaba otros tonos y pintaba la lista negra en negro solido.
  const getRiesgoColor = (riesgo: NivelRiesgo) =>
    `${riesgoClienteBadgeClasses(riesgo)} border`;

  // Función para obtener porcentaje de progreso
  const getProgressPercentage = (pagadas: number, totales: number) => {
    if (!Number.isFinite(pagadas) || !Number.isFinite(totales) || totales === 0)
      return 0;
    return (pagadas / totales) * 100;
  };

  const formatFecha = (fechaStr: string) => {
    if (!fechaStr || fechaStr === '---' || !fechaStr.includes('T')) return fechaStr;
    try {
      return formatFechaBogota(fechaStr, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch {
      return fechaStr;
    }
  };

  const formatFechaHoraBogota = (fechaStr: string) => {
    if (!fechaStr || fechaStr === '---') return fechaStr;
    try {
      const d = new Date(fechaStr);
      if (Number.isNaN(d.getTime())) return fechaStr;
      return new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      }).format(d);
    } catch {
      return fechaStr;
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-8 relative">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-blue-500 opacity-20 blur-[100px]"></div>
      </div>
      <div className="relative z-10">
        {/* Header minimalista */}
        <div className="mb-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-4 mb-2">
                <div
                  className={`w-14 h-14 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-primary/20 ${cliente.avatarColor || "bg-primary"}`}
                >
                  <User className="w-7 h-7" />
                </div>
                <div>
                  <h1 className="text-3xl font-bold tracking-tight">
                    <span className="text-blue-600">{cliente.nombres}</span>{" "}
                    <span className="text-orange-500">{cliente.apellidos}</span>
                  </h1>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-xs font-bold border border-slate-200">
                      {cliente.codigo}
                    </span>
                    <span className="text-slate-400 text-sm">•</span>
                    <span className="text-slate-500 text-sm font-medium">
                      CC / Número de documento: {cliente.dni}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* Botones de acción removidos por requerimiento */}
            </div>
          </div>

          {/* Información rápida */}
          <div className="mt-8 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="flex items-center gap-4 p-5 bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="shrink-0 p-3 rounded-xl bg-slate-100 border border-slate-200">
                <Phone className="w-5 h-5 text-slate-600" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Teléfono
                </p>
                <p className="font-bold text-slate-700">{cliente.telefono}</p>
              </div>
            </div>

            <div className="flex items-center gap-4 p-5 bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="shrink-0 p-3 rounded-xl bg-slate-100 border border-slate-200">
                <Mail className="w-5 h-5 text-slate-600" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Email
                </p>
                <p className="font-bold text-slate-700 break-all text-xs lg:text-sm">
                  {cliente.correo || "No registrado"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4 p-5 bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="shrink-0 p-3 rounded-xl bg-slate-100 border border-slate-200">
                <MapPin className="w-5 h-5 text-slate-600" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Dirección
                </p>
                <p className="font-bold text-slate-700 break-words">
                  {cliente.direccion || "No registrada"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4 p-5 bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="shrink-0 p-3 rounded-xl bg-slate-100 border border-slate-200">
                <MapIcon className="w-5 h-5 text-slate-600" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                  Ruta
                </p>
                <p className="font-bold text-slate-700">
                  {cliente.ruta || "No asignada"}
                </p>
              </div>
            </div>
          </div>

          {/* Referencias personales */}
          {(cliente.referencia1Nombre || cliente.referencia2Nombre || cliente.referencia) && (
            <div className="mt-4 p-5 bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                Referencias Personales
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {cliente.referencia1Nombre && (
                  <div className="flex items-start gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <div className="w-7 h-7 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                      <span className="text-[10px] font-black text-blue-700">R1</span>
                    </div>
                    <div>
                      <p className="font-bold text-slate-700 text-sm">{cliente.referencia1Nombre}</p>
                      {cliente.referencia1Telefono && (
                        <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3" />
                          {cliente.referencia1Telefono}
                        </p>
                      )}
                    </div>
                  </div>
                )}
                {cliente.referencia2Nombre && (
                  <div className="flex items-start gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <div className="w-7 h-7 rounded-full bg-orange-100 flex items-center justify-center flex-shrink-0">
                      <span className="text-[10px] font-black text-orange-700">R2</span>
                    </div>
                    <div>
                      <p className="font-bold text-slate-700 text-sm">{cliente.referencia2Nombre}</p>
                      {cliente.referencia2Telefono && (
                        <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3" />
                          {cliente.referencia2Telefono}
                        </p>
                      )}
                    </div>
                  </div>
                )}
                {cliente.referencia && (
                  <div className="flex items-start gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100 md:col-span-2">
                    <div className="w-7 h-7 rounded-full bg-slate-200 flex items-center justify-center flex-shrink-0">
                      <span className="text-[10px] font-black text-slate-700">REF</span>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Referencia / Ubicación</p>
                      <p className="font-bold text-slate-700 text-sm">{cliente.referencia}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Métricas principales */}
        <div className="mb-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* Tarjeta de crédito total */}
            <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="shrink-0 p-1.5 rounded-lg bg-blue-50 border border-blue-100">
                    <DollarSign className="w-4 h-4 text-blue-600" />
                  </div>
                  <p className="min-w-0 truncate text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Crédito Total
                  </p>
                </div>
                <Cifra
                  valor={totales.totalPrestamos}
                  tamano="enorme"
                  className="font-bold text-slate-900"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-bold border ${getRiesgoColor(cliente.nivelRiesgo)}`}
                >
                  Riesgo registrado: {cliente.nivelRiesgo}
                </span>
                {riesgoPorMora && <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${getRiesgoColor(riesgoPorMora)}`}>
                  Riesgo por mora: {riesgoPorMora}
                </span>}
              </div>
            </div>

            {/* Tarjeta de saldo pendiente */}
            <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="shrink-0 p-1.5 rounded-lg bg-amber-50 border border-amber-100">
                    <FileText className="w-4 h-4 text-amber-600" />
                  </div>
                  <p className="min-w-0 truncate text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Saldo Pendiente<AyudaContextual ayuda="saldoPendiente" de="el saldo pendiente" tamano="pequeno" />
                  </p>
                </div>
                <Cifra
                  valor={totales.totalPendiente}
                  tamano="enorme"
                  className="font-bold text-slate-900"
                />
              </div>
              <div className="flex items-center justify-between">
                <div className="text-xs text-slate-500 flex items-center font-medium">
                  <CheckCircle className="w-3.5 h-3.5 mr-1.5 text-green-500" />
                  {formatCurrency(totales.totalPagado)} pagado
                </div>
                <div className="text-xs font-bold text-green-700">
                  {getProgressPercentage(
                    totales.totalPagado,
                    totales.totalPrestamos,
                  ).toFixed(1)}
                  %
                </div>
              </div>
              <div className="mt-3 h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-100">
                <div
                  className="h-full bg-slate-900 rounded-full"
                  style={{
                    width: `${getProgressPercentage(totales.totalPagado, totales.totalPrestamos)}%`,
                  }}
                />
              </div>
            </div>

            {/* Tarjeta de préstamos activos */}
            <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="shrink-0 p-1.5 rounded-lg bg-green-50 border border-green-100">
                    <TrendingUp className="w-4 h-4 text-green-600" />
                  </div>
                  <p className="min-w-0 truncate text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Préstamos Activos
                  </p>
                </div>
                <p className="whitespace-nowrap text-[clamp(1.5rem,3vw,1.875rem)] font-bold leading-tight text-slate-900">
                  {totales.prestamosActivos}
                </p>
              </div>
              <div className="flex items-center justify-between">
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-bold border ${cliente.estadoAprobacion === "APROBADO" ? "text-green-700 bg-green-50 border-green-200" : "text-slate-600 bg-slate-50 border-slate-200"}`}
                >
                  {cliente.estadoAprobacion}
                </span>
                {totales.prestamosEnMora > 0 && (
                  <div className="text-xs font-bold text-red-600 flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" />
                    {totales.prestamosEnMora} en mora
                  </div>
                )}
              </div>
            </div>

            {/* Tarjeta de deuda vencida */}
            <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all">
              <div className="mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="shrink-0 p-1.5 rounded-lg bg-red-50 border border-red-100">
                    <AlertCircle className="w-4 h-4 text-red-600" />
                  </div>
                  <p className="min-w-0 truncate text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Saldo Vencido
                  </p>
                </div>
                <Cifra
                  valor={totales.totalSaldoVencido}
                  tamano="enorme"
                  className={`font-bold ${(totales.totalSaldoVencido ?? 0) > 0 ? 'text-red-600' : 'text-slate-900'}`}
                />
              </div>
              <div className="space-y-1 text-xs font-medium text-slate-500">
                <div>
                  {textoCuotasVencidasPendientes(totales.totalCuotasVencidas)}
                </div>
                {totales.totalInteresesMora !== null && <div>Intereses de mora: {formatCurrency(totales.totalInteresesMora)}</div>}
                {cliente.situacionFinanciera && <>
                  <div>Saldo por vencer: {formatCurrency(cliente.situacionFinanciera.saldoNoVencido)}</div>
                  <div>Cuotas pagadas con retraso: {cliente.situacionFinanciera.cuotasPagadasConRetraso}</div>
                  {cliente.situacionFinanciera.diasAtraso > 0 && <div>
                    {cliente.situacionFinanciera.diasAtraso === 1 ? '1 día de atraso' : `${cliente.situacionFinanciera.diasAtraso} días de atraso`}
                    {cliente.situacionFinanciera.vencimientoPendienteMasAntiguo && (
                      <> · Desde {formatFechaBogota(cliente.situacionFinanciera.vencimientoPendienteMasAntiguo, { day: 'numeric', month: 'short', year: 'numeric' })}</>
                    )}
                  </div>}
                </>}
              </div>
            </div>
          </div>
        </div>

        {/* Navegación elegante por pestañas */}
        <div className="mb-8">
          <div className="flex gap-1 overflow-x-auto bg-slate-100/50 backdrop-blur-sm p-1.5 rounded-2xl border border-slate-200 max-w-2xl [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
            <button
              onClick={() => setActiveTab("prestamos")}
              className={`shrink-0 sm:flex-1 whitespace-nowrap px-4 sm:px-6 py-3 rounded-xl text-sm font-bold transition-all duration-200 flex items-center gap-2 justify-center ${
                activeTab === "prestamos"
                  ? "bg-white text-slate-900 shadow-sm ring-1 ring-black/5"
                  : "text-slate-500 hover:text-slate-900 hover:bg-white/50"
              }`}
            >
              <CreditCard className="w-4 h-4" />
              Préstamos y Créditos
            </button>
            <button
              onClick={() => setActiveTab("pagos")}
              className={`shrink-0 sm:flex-1 whitespace-nowrap px-4 sm:px-6 py-3 rounded-xl text-sm font-bold transition-all duration-200 flex items-center gap-2 justify-center ${
                activeTab === "pagos"
                  ? "bg-white text-slate-900 shadow-sm ring-1 ring-black/5"
                  : "text-slate-500 hover:text-slate-900 hover:bg-white/50"
              }`}
            >
              <DollarSign className="w-4 h-4" />
              Pagos
            </button>
            <button
              onClick={() => setActiveTab("comentarios")}
              className={`shrink-0 sm:flex-1 whitespace-nowrap px-4 sm:px-6 py-3 rounded-xl text-sm font-bold transition-all duration-200 flex items-center gap-2 justify-center ${
                activeTab === "comentarios"
                  ? "bg-white text-slate-900 shadow-sm ring-1 ring-black/5"
                  : "text-slate-500 hover:text-slate-900 hover:bg-white/50"
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              Comentarios
            </button>
            <button
              onClick={() => setActiveTab("fotos")}
              className={`shrink-0 sm:flex-1 whitespace-nowrap px-4 sm:px-6 py-3 rounded-xl text-sm font-bold transition-all duration-200 flex items-center gap-2 justify-center ${
                activeTab === "fotos"
                  ? "bg-white text-slate-900 shadow-sm ring-1 ring-black/5"
                  : "text-slate-500 hover:text-slate-900 hover:bg-white/50"
              }`}
            >
              <Camera className="w-4 h-4" />
              Fotos
            </button>
          </div>
        </div>

        {/* Contenido principal */}
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
          {/* Contenido de préstamos */}
          {activeTab === "prestamos" && (
            <div className="p-4 sm:p-8">
              <div className="flex items-center justify-between mb-8">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-slate-900 mb-2">
                    Préstamos Activos
                  </h2>
                  <p className="text-slate-500 text-sm font-medium">
                    {prestamos.length} préstamos registrados
                  </p>
                </div>
                {/*
                  * Aquí había un botón «Filtrar» sin `onClick`. No existe
                  * ningún filtro en esta vista —la palabra solo aparecía en el
                  * propio botón—, así que prometía algo inexistente. Se quita.
                  */}
              </div>

              {/*
                La lista de creditos tiene su PROPIO alto y su propio scroll.
                
                Cada credito ocupa una tarjeta grande -progreso, cuatro cifras
                y un boton-, asi que con cuatro, que es lo normal en un
                cliente con historia, la pantalla se iba muy lejos y el resto
                de la ficha quedaba fuera de alcance. Acotada, se ven dos
                enteras y se sabe que hay mas; y el encabezado con el numero
                sigue arriba, a la vista.
              */}
              <div className="max-h-[32rem] space-y-4 overflow-y-auto pr-1">
                {prestamos.map((prestamo) => (
                  <div
                    key={prestamo.id}
                    className="group p-4 sm:p-6 rounded-2xl border border-slate-200 hover:border-blue-500/30 hover:shadow-md transition-all duration-300 bg-white/50"
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex items-start gap-4 min-w-0">
                        <div className="p-3 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                          {prestamo.icono}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2">
                            <h3 className="font-bold text-slate-900">
                              {prestamo.producto}
                            </h3>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${getEstadoColor(prestamo.estado)}`}
                            >
                              {humanizeEnumLabel(prestamo.estado || 'ACTIVO')}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500 mb-4 font-medium">
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5" />
                              {formatFecha(prestamo.fechaInicio)} -{" "}
                              {formatFecha(prestamo.fechaVencimiento)}
                            </span>
                            <span className="bg-slate-100 px-2 py-0.5 rounded text-xs font-bold text-slate-600">
                              ID: {prestamo.id}
                            </span>
                          </div>

                          {/* Progreso del préstamo */}
                          <div className="mb-4">
                            <div className="flex justify-between text-xs mb-1 font-medium">
                              <span className="text-slate-500">
                                Progreso de pago (cuotas)
                              </span>
                              <span className="font-bold text-slate-900">
                                {Math.round(
                                  getProgressPercentage(
                                    prestamo.cuotasPagadas,
                                    prestamo.cuotasTotales,
                                  ),
                                )}
                                %
                              </span>
                            </div>
                            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-100">
                              <div
                                className="h-full bg-slate-900 rounded-full transition-all duration-500"
                                style={{
                                  width: `${getProgressPercentage(prestamo.cuotasPagadas, prestamo.cuotasTotales)}%`,
                                }}
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-3 text-sm">
                            <div>
                              <p className="text-slate-400 text-xs font-bold uppercase tracking-wider">
                                Cuotas Pagadas
                              </p>
                              <p className="font-bold text-slate-700 mt-1">
                                {prestamo.cuotasPagadas}/
                                {prestamo.cuotasTotales}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-400 text-xs font-bold uppercase tracking-wider">
                                Monto Pendiente
                              </p>
                              <p className="font-bold text-slate-900 mt-1">
                                {formatCurrency(prestamo.montoPendiente)}
                              </p>
                            </div>
                            {prestamo.diasMora ? (
                              <div>
                                <p className="text-slate-400 text-xs font-bold uppercase tracking-wider">
                                  Días Mora
                                </p>
                                <p className="font-bold text-red-600 mt-1">
                                  {prestamo.diasMora} días
                                </p>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="sm:text-right shrink-0 border-t border-slate-100 pt-3 sm:border-t-0 sm:pt-0">
                        <Cifra
                          valor={prestamo.montoTotal}
                          tamano="grande"
                          className="font-bold text-slate-900"
                        />
                        <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3 sm:mb-4">
                          Monto Total
                        </p>
                        <button
                          onClick={() => setIdPrestamoAVer(prestamo.id)}
                          className="w-full sm:w-auto px-4 py-2 min-h-[44px] bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 hover:border-slate-300 transition-all text-sm font-bold shadow-sm"
                        >
                          Ver Detalles
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Contenido de pagos */}
          {activeTab === "pagos" && (
            <div className="p-4 sm:p-8">
              <div className="flex items-center justify-between mb-8">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-slate-900 mb-2">
                    Historial de Pagos
                  </h2>
                  <p className="text-slate-500 text-sm font-medium">
                    {pagos.length} transacciones registradas
                    {pagos.length > 0 && (
                      <>
                        {' · Total '}
                        <span className="font-bold text-slate-700">
                          {formatCurrency(pagos.reduce((acc, p) => acc + p.monto, 0))}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              {/*
                Mismo alto acotado que la lista de préstamos: con muchos
                pagos la pestaña estiraba el modal hasta hacerlo inusable.
                Los pagos van agrupados por crédito: con varios créditos un
                solo listado mezclaba abonos de deudas distintas.
              */}
              <div className="max-h-[32rem] space-y-5 overflow-y-auto pr-1">
                {agruparPagosPorCredito(pagos).map((grupo) => (
                  <section key={grupo.id} aria-label={`Pagos de ${grupo.etiqueta}`}>
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-1">
                      <h3 className="text-sm font-bold text-slate-800">{grupo.etiqueta}</h3>
                      <p className="text-xs font-medium text-slate-400">
                        {grupo.items.length} pago{grupo.items.length === 1 ? '' : 's'} ·{' '}
                        <span className="font-bold text-slate-600">{formatCurrency(grupo.total)}</span>
                      </p>
                    </div>
                    <div className="space-y-3">
                {grupo.items.map((pago) => {
                  const abrirPago = () =>
                    pago.id.startsWith('hist-') ? setPagoHistorico(pago) : setPagoADetalle(pago)
                  return (
                  <div
                    key={pago.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Ver detalle del pago ${pago.id.startsWith('hist-') ? 'importado' : `#${pago.referencia || pago.id.slice(0, 8)}`}`}
                    onClick={abrirPago}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        abrirPago()
                      }
                    }}
                    className="group p-4 sm:p-5 rounded-2xl border border-slate-200 hover:border-blue-500/30 hover:shadow-sm transition-all duration-200 bg-white/50 cursor-pointer"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="p-3 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                          {pago.icono}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1">
                            <h3 className="font-bold text-slate-900">
                              {pago.id.startsWith('hist-')
                                ? 'Pago importado'
                                : `Pago #${pago.referencia || pago.id.slice(0, 8)}`}
                            </h3>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                                pago.estado === "confirmado"
                                  ? "bg-green-50 text-green-700 border-green-200"
                                  : pago.estado === "pendiente"
                                    ? "bg-amber-50 text-amber-700 border-amber-200"
                                    : "bg-red-50 text-red-700 border-red-200"
                              }`}
                            >
                              {humanizeEnumLabel(pago.estado)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500 font-medium">
                            <span>{formatFechaHoraBogota(pago.fecha)}</span>
                            <span className="px-2 py-0.5 bg-slate-100 text-slate-600 text-xs rounded-md font-bold border border-slate-200">
                              {String(pago.cuota).includes(',') ? 'Cuotas' : 'Cuota'} {pago.cuota}
                            </span>
                            <span>{pago.metodo}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 sm:gap-6 shrink-0">
                        <div className="text-left sm:text-right">
                          <p className="text-xl font-bold text-slate-900">
                            {formatCurrency(pago.monto)}
                          </p>
                          <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                            Monto
                          </p>
                        </div>
                        <button aria-label="Ver detalle del pago"
                          onClick={(e) => {
                            e.stopPropagation()
                            abrirPago()
                          }}
                          className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-400 hover:text-slate-900 transition-colors"
                        >
                          <ExternalLink className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  </div>
                  )
                })}
                    </div>
                  </section>
                ))}
                {pagos.length === 0 && (
                  <p className="py-8 text-center text-sm font-medium text-slate-400">
                    Este cliente aún no tiene pagos registrados.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Contenido de comentarios */}
          {activeTab === "comentarios" && (
            <div className="p-8">
              <div className="flex items-center justify-between mb-8">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-slate-900 mb-2">
                    Seguimiento y Comentarios
                  </h2>
                  <p className="text-slate-500 text-sm font-medium">
                    {comentarios.length} interacciones registradas
                  </p>
                </div>
                <button
                  onClick={() => { setCreditoDeNota(prestamos[0]?.id ?? ''); setIsNoteModalOpen(true); }}
                  className="px-4 py-2 bg-accion text-white rounded-xl hover:bg-accion-fuerte transition-all duration-200 text-sm font-bold flex items-center gap-2 shadow-lg shadow-accion/20 active:scale-95"
                >
                  <Plus className="w-4 h-4" />
                  Nuevo Comentario
                </button>
              </div>

              {comentarios.length === 0 ? (
                <p className="text-sm font-medium text-slate-400">
                  Sin comentarios ni notas registradas en los créditos del cliente.
                </p>
              ) : (
              /*
               * Alto acotado con scroll propio, igual que Préstamos y Pagos:
               * con muchos créditos y notas la pestaña estiraba el modal sin
               * fin. Cada grupo cita su crédito y muestra cuántas notas trae;
               * las que pasan de COMENTARIOS_VISIBLES_POR_GRUPO se despliegan
               * con "Ver más" en vez de apilarse todas.
               */
              <div className="max-h-[32rem] space-y-8 overflow-y-auto pr-1">
                {agruparComentariosPorCredito(comentarios).map((grupo) => {
                  const abierto = gruposComentariosAbiertos.has(grupo.id);
                  const visibles = abierto ? grupo.items : grupo.items.slice(0, COMENTARIOS_VISIBLES_POR_GRUPO);
                  const ocultos = grupo.items.length - visibles.length;
                  return (
                  <section key={grupo.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                      <h3 className="text-sm font-black uppercase tracking-widest text-slate-500 flex items-center gap-2">
                        {grupo.etiqueta}
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold normal-case tracking-normal">
                          {grupo.items.length} {grupo.items.length === 1 ? 'nota' : 'notas'}
                        </span>
                      </h3>
                      {grupo.prestamoId && (
                        <button type="button"
                          onClick={() => setIdPrestamoAVer(grupo.prestamoId)}
                          className="text-xs font-bold text-blue-700 hover:text-blue-900 hover:underline">
                          Ver crédito
                        </button>
                      )}
                    </div>
                    <div className="space-y-6">
                {visibles.map((comentario) => (
                  <div key={comentario.id} className="flex gap-4">
                    <div
                      className={`w-10 h-10 rounded-full flex-shrink-0 flex items-center justify-center text-white text-sm font-bold shadow-md ${comentario.avatarColor}`}
                    >
                      {comentario.autor?.charAt(0) || "?"}
                    </div>
                    <div className="flex-1">
                      <div className="bg-slate-50 p-5 rounded-2xl rounded-tl-none border border-slate-200">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">
                              {comentario.autor}
                            </span>
                            <span className="text-xs px-2 py-0.5 bg-slate-200 rounded-full text-slate-600 font-bold">
                              {comentario.rolAutor}
                            </span>
                          </div>
                          <span className="text-xs text-slate-400 font-medium">
                            {comentario.fecha}
                          </span>
                        </div>
                        <p className="text-slate-600 text-sm leading-relaxed">
                          {comentario.contenido}
                        </p>
                        <div className="mt-3 flex items-center gap-2">
                          <span
                            className={`text-xs px-2.5 py-1 rounded-full font-bold border ${
                              comentario.tipo === "llamada"
                                ? "bg-purple-50 text-purple-700 border-purple-200"
                                : comentario.tipo === "visita"
                                  ? "bg-blue-50 text-blue-700 border-blue-200"
                                  : comentario.tipo === "incidencia"
                                    ? "bg-red-50 text-red-700 border-red-200"
                                    : "bg-slate-100 text-slate-600 border-slate-200"
                            }`}
                          >
                            {comentario.tipo
                              ? comentario.tipo.charAt(0).toUpperCase() +
                                comentario.tipo.slice(1)
                              : "Nota"}
                          </span>
                          {comentario.elemento && (
                            <span className="text-xs px-2.5 py-1 rounded-full font-bold border bg-sky-50 text-sky-800 border-sky-200">
                              {comentario.elemento}
                            </span>
                          )}
                          {comentario.pagoId && (() => {
                            const pago = pagos.find((p) => p.id === comentario.pagoId);
                            return pago ? (
                              <button type="button"
                                onClick={() => setPagoADetalle(pago)}
                                className="text-xs font-bold text-blue-700 hover:text-blue-900 hover:underline">
                                Ver pago
                              </button>
                            ) : null;
                          })()}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
                    </div>
                    {ocultos > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setGruposComentariosAbiertos((prev) => {
                            const next = new Set(prev)
                            if (abierto) next.delete(grupo.id)
                            else next.add(grupo.id)
                            return next
                          })
                        }
                        className="mt-3 text-xs font-bold text-blue-700 hover:text-blue-900 hover:underline"
                      >
                        {abierto
                          ? 'Ver menos'
                          : `Ver ${ocultos} ${ocultos === 1 ? 'nota más' : 'notas más'}`}
                      </button>
                    )}
                  </section>
                  )
                })}
              </div>
              )}
            </div>
          )}

          {/* Contenido de Fotos */}
          {activeTab === "fotos" && (
            <div className="p-8">
              <div className="flex items-center justify-between mb-8">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-slate-900 mb-2">
                    Galería del Cliente
                  </h2>
                  <p className="text-slate-500 text-sm font-medium">
                    Documentos y fotografías de verificación
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-6">
                {cliente.fotos && cliente.fotos.length > 0 ? (
                  cliente.fotos.map((foto, idx) => {
                    const isVideo = foto.match(/\.(mp4|webm|ogg|mov)$/i);
                    const src = resolveMediaUrl(foto);

                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setLightboxIndex(idx)}
                        className="group relative aspect-square rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 transition-all hover:shadow-xl text-left"
                      >
                        {isVideo ? (
                          <video
                            src={src}
                            className="h-full w-full object-cover"
                            muted
                            playsInline
                          />
                        ) : (
                          <img
                            src={src}
                            alt={`Foto ${idx + 1}`}
                            crossOrigin="anonymous"
                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
                          />
                        )}
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <span className="text-white text-xs font-black bg-white/20 px-3 py-1.5 rounded-full backdrop-blur-sm">
                            Ver
                          </span>
                        </div>
                        {!isVideo && (
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-4">
                            <p className="text-white text-xs font-bold font-sans">
                              Verificación {idx + 1}
                            </p>
                          </div>
                        )}
                      </button>
                    );
                  })
                ) : (
                  <>
                    <div className="aspect-square rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-slate-400 gap-2 bg-slate-50/50">
                      <ImageIcon className="w-8 h-8 opacity-20" />
                      <p className="text-[10px] font-black uppercase tracking-widest">
                        Foto de Perfil
                      </p>
                    </div>
                    <div className="aspect-square rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-slate-400 gap-2 bg-slate-50/50">
                      <ImageIcon className="w-8 h-8 opacity-20" />
                      <div className="text-center">
                        <p className="text-[10px] font-black uppercase tracking-widest">
                          CC Frente
                        </p>
                      </div>
                    </div>

                    {/* ID Back Placeholder */}
                    <div className="aspect-square rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-slate-400 gap-2 bg-slate-50/50">
                      <ImageIcon className="w-8 h-8" />
                      <div className="text-center">
                        <p className="text-[10px] font-black uppercase tracking-widest">
                          CC Reverso
                        </p>
                      </div>
                    </div>
                    <div className="aspect-square rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-slate-400 gap-2 bg-slate-50/50">
                      <ImageIcon className="w-8 h-8 opacity-20" />
                      <p className="text-[10px] font-black uppercase tracking-widest">
                        Fachada Domicilio
                      </p>
                    </div>
                  </>
                )}
              </div>

              {lightboxItem &&
                typeof document !== "undefined" &&
                createPortal(
                  <div
                    className="fixed inset-0 capa-modal-encima bg-black/80 md:backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200 motion-reduce:animate-none"
                    onClick={() => {
                      setLightboxIndex(null);
                      setIsZoomed(false);
                    }}
                  >
                    <div
                      className="relative w-full max-w-4xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-200 ease-out motion-reduce:animate-none"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/50">
                        <div className="text-sm font-black text-slate-900">
                          Archivo{" "}
                          {lightboxIndex != null ? lightboxIndex + 1 : 1} de{" "}
                          {fotosArr.length}
                        </div>
                        <Tooltip texto="Cerrar">
                          <button
                            type="button"
                            onClick={() => setLightboxIndex(null)}
                            className="w-9 h-9 rounded-full bg-white border border-slate-200 text-slate-900 font-black shadow-sm hover:bg-slate-50"
                            aria-label="Cerrar"
                          >
                            ×
                          </button>
                        </Tooltip>
                      </div>

                      <div
                        className={`relative bg-black flex items-center justify-center ${isZoomed ? "overflow-auto" : "overflow-hidden"} max-h-[78vh]`}
                      >
                        <Tooltip texto="Anterior">
                          <button
                            type="button"
                            onClick={() => {
                              if (!fotosArr.length) return;
                              setLightboxIndex((prev) => {
                                if (prev == null) return prev;
                                return (
                                  (prev - 1 + fotosArr.length) % fotosArr.length
                                );
                              });
                            }}
                            className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-white/20 border border-white/30 text-white font-black backdrop-blur-sm"
                            aria-label="Anterior"
                          >
                            ‹
                          </button>
                        </Tooltip>

                        <Tooltip texto="Siguiente">
                          <button
                            type="button"
                            onClick={() => {
                              if (!fotosArr.length) return;
                              setLightboxIndex((prev) => {
                                if (prev == null) return prev;
                                return (prev + 1) % fotosArr.length;
                              });
                            }}
                            className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-white/20 border border-white/30 text-white font-black backdrop-blur-sm"
                            aria-label="Siguiente"
                          >
                            ›
                          </button>
                        </Tooltip>

                        {/\.(mp4|webm|ogg|mov)$/i.test(lightboxItem) ? (
                          <video
                            src={resolveMediaUrl(lightboxItem)}
                            controls
                            autoPlay
                            className="max-w-full max-h-[78vh] w-auto h-auto object-contain"
                          />
                        ) : (
                          <img
                            src={resolveMediaUrl(lightboxItem)}
                            alt="Vista completa"
                            crossOrigin="anonymous"
                            onClick={() => setIsZoomed((z) => !z)}
                            className={`max-w-full max-h-[78vh] w-auto h-auto object-contain ${isZoomed ? "cursor-zoom-out" : "cursor-zoom-in"}`}
                            style={
                              isZoomed
                                ? { maxWidth: "none", maxHeight: "none" }
                                : undefined
                            }
                          />
                        )}
                      </div>
                    </div>
                  </div>,
                  document.body,
                )}
            </div>
          )}
        </div>

        {/* Footer con estadísticas */}
        <div className="mt-8 flex flex-wrap gap-6 text-sm text-slate-500 font-medium px-2">
          <div className="flex items-center gap-2.5">
            <div className="w-2.5 h-2.5 rounded-full bg-green-500 ring-4 ring-green-100"></div>
            <span>
              Cliente activo desde{" "}
              {formatFechaBogota(cliente.fechaRegistro, {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="w-2.5 h-2.5 rounded-full bg-blue-500 ring-4 ring-blue-100"></div>
            <span>{prestamos.length} préstamos gestionados</span>
          </div>
        </div>
      </div>

      {/* Modal de Nuevo Comentario */}
      {isNoteModalOpen && (
        <div className="fixed inset-0 capa-modal-encima flex items-center justify-center bg-slate-900/40 md:backdrop-blur-sm p-4 scrollbar-hide animate-in fade-in duration-200 motion-reduce:animate-none">
          <div className="w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="p-6 border-b border-slate-100">
              <h3 className="text-xl font-bold text-slate-900">
                Nuevo Comentario
              </h3>
              <p className="text-sm text-slate-500">
                Añada una observación sobre el cliente
              </p>
            </div>
            <div className="p-6">
              {prestamos.length > 0 && (
                <div className="mb-3">
                  <span className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-1">
                    Crédito al que pertenece
                  </span>
                  <Selector
                    value={creditoDeNota}
                    onChange={setCreditoDeNota}
                    etiqueta="Crédito al que pertenece el comentario"
                    placeholder="Selecciona un crédito…"
                    opciones={prestamos.map((p) => ({
                      value: p.id,
                      label: `${p.producto} · ${p.categoria !== 'General' ? `${p.categoria} · ` : ''}${humanizeEnumLabel(p.estado)}`,
                    }))}
                  />
                </div>
              )}
              {prestamos.length === 0 && (
                <p className="mb-3 text-xs font-medium text-slate-400">
                  El cliente no tiene créditos: los comentarios se guardan en las notas de un crédito, así que primero hay que crearle uno.
                </p>
              )}
              <textarea
                className="w-full h-32 p-4 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-blue-500/10 outline-none text-sm resize-none text-slate-900 font-medium"
                placeholder="Escriba aquí sus observaciones..."
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
              />
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => setIsNoteModalOpen(false)}
                  className="flex-1 py-3 border border-slate-200 rounded-xl text-sm font-bold text-slate-500 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  disabled={!newNote.trim() || !onSaveNote || !creditoDeNota}
                  onClick={() => {
                    if (newNote.trim() && onSaveNote && creditoDeNota) {
                      void onSaveNote(newNote, creditoDeNota);
                    }
                    setIsNoteModalOpen(false);
                    setNewNote("");
                    setCreditoDeNota("");
                  }}
                  className="flex-1 py-3 bg-accion text-white rounded-xl text-sm font-bold hover:bg-accion-fuerte shadow-lg shadow-accion disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Guardar Nota
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {idPrestamoAVer && (
        <DetallePrestamoModal
          id={idPrestamoAVer}
          onClose={() => setIdPrestamoAVer(null)}
        />
      )}

      {pagoHistorico && (
        <div className="fixed inset-0 capa-modal-encima flex items-center justify-center bg-slate-900/40 md:backdrop-blur-sm p-4 scrollbar-hide animate-in fade-in duration-200 motion-reduce:animate-none">
          <div className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-white shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 p-4 sm:p-6">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-slate-900 sm:text-xl">Pago importado</h3>
                <p className="text-sm text-slate-500">Abono registrado en la importación histórica</p>
              </div>
              <BotonCerrarModal onClose={() => setPagoHistorico(null)} className="-mr-2" />
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
              {(() => {
                const h = pagoHistorico.historico
                const venc = h?.fechaVencimiento
                  ? new Date(h.fechaVencimiento)
                  : null
                const pago = new Date(pagoHistorico.fecha)
                const diasVsVencimiento =
                  venc && !Number.isNaN(venc.getTime()) && !Number.isNaN(pago.getTime())
                    ? Math.round((pago.getTime() - venc.getTime()) / 86400000)
                    : null
                const hayCuota =
                  h?.numeroCuota != null ||
                  h?.montoCuota != null ||
                  h?.estadoCuota != null ||
                  venc != null
                const hayDesglose =
                  (h?.capitalCuota ?? 0) > 0 ||
                  (h?.interesCuota ?? 0) > 0 ||
                  (h?.interesMora ?? 0) > 0
                const hayCredito =
                  h?.credito != null ||
                  h?.estadoCredito != null ||
                  h?.frecuenciaPago != null ||
                  h?.saldoPendienteCredito != null
                return (
                  <>
                    {/* Lo primero que se busca: cuanto y cuando. */}
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        Abonado el {formatFechaHoraBogota(pagoHistorico.fecha)}
                      </p>
                      <Cifra
                        valor={pagoHistorico.monto}
                        tamano="grande"
                        className="mt-1 font-black text-slate-900"
                        classNameCaja="mt-1"
                      />
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500">
                        <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5">
                          {pagoHistorico.metodo}
                        </span>
                        <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-indigo-700">
                          Importado
                        </span>
                        {h?.credito && (
                          <span className="truncate">{h.credito}</span>
                        )}
                      </div>
                    </div>

                    {hayCuota && (
                      <section>
                        <h4 className="mb-2 text-[11px] font-bold uppercase tracking-widest text-slate-400">
                          La cuota
                        </h4>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                          {h?.numeroCuota != null && (
                            <div>
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Cuota</dt>
                              <dd className="text-sm font-semibold text-slate-800 mt-0.5">
                                {h.numeroCuota} de {h.totalCuotas ?? '—'}
                              </dd>
                            </div>
                          )}
                          {h?.montoCuota != null && (
                            <div>
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Valor de la cuota</dt>
                              <dd className="text-sm font-semibold text-slate-800 mt-0.5">{formatCurrency(h.montoCuota)}</dd>
                            </div>
                          )}
                          {h?.estadoCuota && (
                            <div>
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                Estado de la cuota
                                <AyudaContextual
                                  texto="Cómo quedó registrada la cuota en la carga histórica: pagada, parcial o pendiente."
                                  de="el estado de la cuota"
                                  tamano="pequeno"
                                />
                              </dt>
                              <dd className="text-sm font-semibold text-slate-800 mt-0.5">
                                {humanizeEnumLabel(h.estadoCuota) || h.estadoCuota}
                              </dd>
                            </div>
                          )}
                          {venc && (
                            <div>
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                Vencimiento
                                <AyudaContextual
                                  texto="La fecha en que vencía esta cuota; si tuvo prórroga, la fecha prorrogada."
                                  de="el vencimiento de la cuota"
                                  tamano="pequeno"
                                />
                              </dt>
                              <dd className="text-sm font-semibold text-slate-800 mt-0.5">
                                {formatFechaHoraBogota(h!.fechaVencimiento!)}
                              </dd>
                            </div>
                          )}
                        </dl>
                        {diasVsVencimiento != null && (
                          <p className={`mt-2 text-xs font-bold rounded-2xl border px-3 py-2.5 ${
                            diasVsVencimiento > 0
                              ? 'bg-amber-50 border-amber-200 text-amber-800'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          }`}>
                            {diasVsVencimiento > 0
                              ? `Se pagó ${diasVsVencimiento} día${diasVsVencimiento === 1 ? '' : 's'} después del vencimiento.`
                              : `Se pagó ${Math.abs(diasVsVencimiento)} día${Math.abs(diasVsVencimiento) === 1 ? '' : 's'} antes del vencimiento.`}
                          </p>
                        )}
                      </section>
                    )}

                    {hayDesglose && (
                      <section>
                        <h4 className="mb-2 text-[11px] font-bold uppercase tracking-widest text-slate-400">
                          Desglose de la cuota
                        </h4>
                        <dl className="grid grid-cols-3 gap-2">
                          {(h?.capitalCuota ?? 0) > 0 && (
                            <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Capital</dt>
                              <dd className="mt-0.5">
                                <Cifra valor={h!.capitalCuota} tamano="normal" className="font-bold text-slate-900" />
                              </dd>
                            </div>
                          )}
                          {(h?.interesCuota ?? 0) > 0 && (
                            <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Interés</dt>
                              <dd className="mt-0.5">
                                <Cifra valor={h!.interesCuota} tamano="normal" className="font-bold text-slate-900" />
                              </dd>
                            </div>
                          )}
                          {(h?.interesMora ?? 0) > 0 && (
                            <div className="min-w-0 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-amber-600">
                                Mora
                                <AyudaContextual
                                  ayuda="interesPorMora"
                                  de="el interés de mora"
                                  tamano="pequeno"
                                />
                              </dt>
                              <dd className="mt-0.5">
                                <Cifra valor={h!.interesMora} tamano="normal" className="font-bold text-amber-800" />
                              </dd>
                            </div>
                          )}
                        </dl>
                      </section>
                    )}

                    {hayCredito && (
                      <section>
                        <h4 className="mb-2 text-[11px] font-bold uppercase tracking-widest text-slate-400">
                          El crédito hoy
                        </h4>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                          {h?.estadoCredito && (
                            <div>
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Estado del crédito</dt>
                              <dd className="text-sm font-semibold text-slate-800 mt-0.5">
                                {humanizeEnumLabel(h.estadoCredito) || h.estadoCredito}
                              </dd>
                            </div>
                          )}
                          {h?.frecuenciaPago && (
                            <div>
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                Frecuencia
                                <AyudaContextual ayuda="frecuenciaDePago" de="la frecuencia de pago" tamano="pequeno" />
                              </dt>
                              <dd className="text-sm font-semibold text-slate-800 mt-0.5">
                                {humanizeEnumLabel(h.frecuenciaPago) || h.frecuenciaPago}
                              </dd>
                            </div>
                          )}
                          {h?.saldoPendienteCredito != null && (
                            <div className="col-span-2">
                              <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                Saldo pendiente del crédito
                                <AyudaContextual
                                  texto="Lo que falta por cobrar de este crédito a la fecha de hoy — no al día del abono, que la importación no conserva."
                                  de="el saldo pendiente del crédito"
                                  tamano="pequeno"
                                />
                              </dt>
                              <dd className="mt-0.5 flex items-baseline justify-between gap-2">
                                <Cifra
                                  valor={h.saldoPendienteCredito}
                                  tamano="grande"
                                  className="font-black text-slate-900"
                                  classNameCaja="min-w-0 flex-1"
                                />
                                <span className="shrink-0 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">hoy</span>
                              </dd>
                            </div>
                          )}
                        </dl>
                      </section>
                    )}

                    <p className="text-xs font-medium text-slate-500 leading-relaxed bg-slate-50 border border-slate-100 rounded-2xl p-3">
                      Este abono viene de la carga histórica: no tiene un registro de pago individual,
                      así que no hay cobrador ni comprobantes. El desglose capital/interés es el de la cuota.
                    </p>
                  </>
                )
              })()}
              <div className="flex gap-3">
                <button
                  onClick={() => setPagoHistorico(null)}
                  className="flex-1 py-3 border border-slate-200 text-slate-600 rounded-xl text-sm font-bold hover:bg-slate-50 transition-colors"
                >
                  Cerrar
                </button>
                {pagoHistorico.historico?.prestamoId && (
                  <button
                    onClick={() => {
                      const id = pagoHistorico.historico?.prestamoId
                      setPagoHistorico(null)
                      if (id) setIdPrestamoAVer(id)
                    }}
                    className="flex-1 py-3 bg-accion text-white rounded-xl text-sm font-bold hover:bg-accion-fuerte transition-colors"
                  >
                    Ver crédito
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {pagoADetalle && (
        <PagoDetalleModal
          isOpen={!!pagoADetalle}
          onClose={() => setPagoADetalle(null)}
          metadata={{
            pagoId: pagoADetalle.id,
            numeroPago: pagoADetalle.referencia,
            metodoPago: pagoADetalle.metodo,
            monto: pagoADetalle.monto,
            archivos: pagoADetalle.archivos,
            cliente: `${cliente.nombres} ${cliente.apellidos}`,
            clienteId: cliente.id,
            clienteDni: cliente.dni,
            tieneComprobante: (pagoADetalle.archivos || []).some(
              (a) => a.tipoContenido === "COMPROBANTE_TRANSFERENCIA",
            ),
          }}
        />
      )}
    </div>
  );
};

export default ClienteDetalleElegante;
