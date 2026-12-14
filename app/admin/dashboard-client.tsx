'use client';
import { formatFechaBogota } from '@/lib/format-date'

import Link from 'next/link';
import React, { useState, useCallback } from 'react';
import { 
  TrendingUp, 
  TrendingDown,
  Calendar,
  LayoutDashboard,
  Plus,
  UserPlus,
  ChevronRight,
} from 'lucide-react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { TimeFilter, TimeFilterPeriod } from '@/components/ui/TimeFilter';
import { formatCurrency } from '@/lib/utils';
import { ExportButton } from '@/components/ui/ExportButton';
import { TransactionalHighDetailChart } from '@/components/ui/TransactionalHighDetailChart';
import CrearCreditoModal from '@/components/dashboards/shared/CrearCreditoModal';
import NuevoClienteModal from '@/components/clientes/NuevoClienteModal';
import { usePageFocusRefresh } from '@/hooks/usePageFocusRefresh';
import { exportService } from '@/services/export-service';
import { toast } from 'sonner';
import { prestamosService } from '@/services/prestamos-service';
import { buildCrearPrestamoPayload } from '@/lib/creditos/crear-prestamo-payload';
import { mensajeDeError } from '@/lib/mensaje-de-error';
import Cifra from '@/components/ui/Cifra'
import Tooltip from '@/components/ui/Tooltip'

interface MetricItem {
  title: string;
  value: number | string;
  subValue?: string;
  isCurrency: boolean;
  change: number | null;
  icon: React.ReactNode;
  color: string;
}

interface QuickAccessItem {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  color: string;
  badge?: number;
  href: string;
}

interface DashboardData {
  userFullName: string;
  userRole: string;
  mainMetrics: MetricItem[];
  quickAccess: QuickAccessItem[];
  recentLoans: Array<{
    client: string;
    amount: number;
    term: string;
    status: string;
    date: string;
  }>;
  topCollectors: Array<{
    name: string;
    collected: number;
    efficiency: number;
    trend: 'up' | 'down';
  }>;
  periodoTablero?: TimeFilterPeriod;
  chartData: Array<{
    label: string;
    value: number;
    target?: number;
    date?: string;
    time?: string;
  }>;
}

interface DashboardClientProps {
  data: DashboardData;
  actualizando?: boolean;
  bloqueado?: boolean;
  /**
   * Volver a pedir los datos, sin recargar nada.
   *
   * Hace falta porque `data` llega como PROP desde una pagina que es cliente
   * entera (`app/admin/page.tsx` y `app/coordinador/page.tsx` la guardan en su
   * estado). Lo que habia aqui era `router.refresh()`, que re-renderiza los
   * componentes de servidor: en este arbol **no actualiza nada**, porque el
   * dato no viene del servidor sino del estado del padre.
   *
   * O sea que crear un credito desde el panel no movia las cifras, y el
   * refresco al volver a la pestaña tampoco hacia nada —salvo provocar un
   * re-render que se ve—.
   */
  onDatosCambiados?: () => void;
}

/**
 * Componente Cliente del Dashboard.
 * Este archivo se encarga de toda la magia visual y la interacción (modales, filtros, exportación).
 * Recibe los datos "limpios" desde el componente servidor para mantener el cliente ligero.
 */
export function DashboardClient({
  data,
  actualizando = false,
  bloqueado = false,
  onDatosCambiados,
}: DashboardClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  
  // Detectamos qué filtro de tiempo está activo desde la URL (ej: ?period=week)
  const activePeriod = (searchParams.get('period') as TimeFilterPeriod) || 'today';

  // Cambiamos la URL sin recargar toda la página cuando el usuario elige otro periodo
  const handlePeriodChange = (period: TimeFilterPeriod) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('period', period);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const [currentDate] = useState(new Date());
  
  // Controlamos la visibilidad de los modales de creación
  const [showCrearCreditoModal, setShowCrearCreditoModal] = useState(false);
  const [creditosRecientesAbiertos, setCreditosRecientesAbiertos] = useState(true);
  const [showNuevoClienteModal, setShowNuevoClienteModal] = useState(false);

  /*
   * El refresco de verdad: se lo pide al padre, que es quien tiene los datos.
   *
   * Ya NO hay aqui un `useRealtimeData`: las dos paginas que montan este
   * componente se suscriben a los mismos eventos y refrescan su estado sin
   * interrumpir la vista. Tenerlo tambien aqui era suscribirse dos veces al
   * mismo socket para, encima, llamar a un `router.refresh()` que no
   * actualizaba el dato.
   */
  const refreshDashboard = useCallback(() => {
    onDatosCambiados?.();
  }, [onDatosCambiados]);
  // Al volver a la pestaña, con 60 s de margen: son datos pesados.
  usePageFocusRefresh(refreshDashboard, 60_000);

  // Exportar resumen del dashboard usando exportService (ya implementado en backend)
  const handleExportExcel = async () => {
    try {
      await exportService.exportOperationalReport('excel', { period: activePeriod });
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar. Intenta de nuevo.'));
    }
  };

  const handleExportPDF = async () => {
    try {
      await exportService.exportOperationalReport('pdf', { period: activePeriod });
    } catch (error) { toast.error(mensajeDeError(error, 'Error al exportar. Intenta de nuevo.'));
    }
  };

  // Formato de fecha amigable para el encabezado (ej: Vie, 6 Feb 2026)
  const formatDate = (date: Date) => {
    const options: Intl.DateTimeFormatOptions = {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    };
    return formatFechaBogota(date, options);
  };

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Fondo técnico/arquitectónico sutil para darle profundidad */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-primary opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 p-6 lg:p-16 space-y-20 max-w-[1600px] mx-auto">
        {/* Encabezado Principal */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 md:gap-6 animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <div className="shrink-0 p-2 bg-blue-600 rounded-lg shadow-md shadow-blue-600/20">
                <LayoutDashboard className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                <span className="text-blue-600">Panel</span> <span className="text-orange-500">Principal</span>
              </h1>
            </div>
            <p className="text-slate-500 mt-1 font-medium text-xs sm:text-sm flex items-center gap-2 flex-wrap">
              <Calendar className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">{formatDate(currentDate)}</span>
              <span className="w-1 h-1 rounded-full bg-slate-300 hidden sm:inline"></span>
              <span className="text-xs px-2 py-0.5 bg-slate-100 rounded text-slate-600 font-semibold border border-slate-200">
                {data.userRole}
              </span>
            </p>
          </div>
          
          <div className="flex items-center gap-2 sm:gap-4 flex-wrap sm:flex-nowrap">
            {/* Selector de periodo (Mes, Semana, Día) */}
            <TimeFilter 
              activePeriod={activePeriod} 
              onPeriodChange={handlePeriodChange} 
            />
            
            {/*
              Botones de acción rápida.

              `CrearCreditoModal` y `NuevoClienteModal` estaban montados al
              final de este mismo archivo, con su `onConfirm` completo —POST,
              aviso y `router.refresh()`—, y no había en toda la pantalla nada
              que los abriera: eran dos funciones terminadas sin puerta. Esta
              es la puerta.
            */}
            <Tooltip texto="Registrar un cliente nuevo sin salir del panel">
              <button
                type="button"
                aria-label="Crear cliente"
                onClick={() => setShowNuevoClienteModal(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 shadow-sm transition-all hover:bg-slate-50 active:scale-95"
              >
                <UserPlus className="h-4 w-4 text-slate-400" />
                <span className="hidden sm:inline">Cliente</span>
              </button>
            </Tooltip>

            <Tooltip texto="Crear un crédito y enviarlo a revisión">
              <button
                type="button"
                aria-label="Crear crédito"
                onClick={() => setShowCrearCreditoModal(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-accion px-4 text-sm font-bold text-white shadow-sm transition-all hover:brightness-110 active:scale-95"
              >
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">Crédito</span>
              </button>
            </Tooltip>

            <ExportButton
              label="Exportar" 
              onExportExcel={bloqueado ? undefined : handleExportExcel}
              onExportPDF={bloqueado ? undefined : handleExportPDF}
            />
          </div>
        </div>

        <div aria-busy={actualizando} inert={bloqueado}
          className={bloqueado ? 'space-y-20 opacity-60' : 'space-y-20'}>
        {/* Métricas principales - Optimizadas para evitar saturación */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-8">
          {data.mainMetrics.map((metric, index) => (
            <div
              key={index}
              className="bg-white/90 backdrop-blur-md rounded-3xl p-8 shadow-[0_10px_40px_rgb(0,0,0,0.04)] border border-slate-100 hover:shadow-[0_20px_50px_rgb(0,0,0,0.1)] transition-all duration-500 group hover:-translate-y-2 relative overflow-hidden"
            >
              {/* Decoración sutil de fondo para la métrica */}
              <div 
                className="absolute -right-4 -bottom-4 w-24 h-24 rounded-full opacity-[0.03] transition-transform duration-700 group-hover:scale-150"
                style={{ backgroundColor: metric.color }}
              ></div>

              <div className="flex items-start justify-between mb-6 relative z-10">
                <div 
                  className="p-4 rounded-2xl transition-all duration-500 shadow-sm group-hover:shadow-md group-hover:scale-110"
                  style={{ backgroundColor: `${metric.color}15`, color: metric.color }}
                >
                  {React.cloneElement(metric.icon as React.ReactElement<{ size?: number }>, { size: 24 })}
                </div>
                {metric.change !== null && (
                  <div className={`flex items-center space-x-1.5 text-[11px] font-black px-3 py-1 rounded-full shadow-sm ${
                    metric.change >= 0 
                      ? 'text-emerald-700 bg-emerald-100/50' 
                      : 'text-rose-700 bg-rose-100/50'
                  }`}>
                    {metric.change >= 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
                    <span>{metric.change >= 0 ? '+' : ''}{metric.change}%</span>
                  </div>
                )}
              </div>
              
              <div className="space-y-2 relative z-10">
                {/*
                  * Aqui la cifra se RECORTABA: `truncate` mas el importe
                  * completo en `title`. No se salia de la tarjeta, pero en un
                  * telefono no hay donde pasar el raton, asi que el numero
                  * quedaba cortado y sin forma de verlo entero. `Cifra` lo
                  * encoge hasta 14 px antes de recortar nada.
                  */}
                {metric.isCurrency ? (
                  <Cifra
                    valor={Number(metric.value)}
                    tamano="enorme"
                    className="font-black text-slate-900 tracking-tight"
                  />
                ) : (
                  <div className="text-3xl font-black text-slate-900 tracking-tight truncate leading-tight">
                    {metric.value}
                  </div>
                )}
                {metric.subValue && (
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300"></span>
                    {metric.subValue}
                  </div>
                )}
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest pt-1">{metric.title}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-8">
          
            {/* Gráfico Principal: Tendencia de Cobros.
                El selector de período vive solo en el encabezado: repetirlo
                aquí mostraba dos controles que cambian lo mismo. */}
            <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
              <h3 className="mb-3 text-lg font-bold text-slate-900">Tendencia de cobros</h3>
              <TransactionalHighDetailChart data={data.chartData} periodoTablero={data.periodoTablero} />
            </div>

            {/* Listado: Últimos Creditos Aprobados — colapsable para que el
                usuario decida si quiere ver la actividad reciente o solo las
                cifras; abierto por defecto para no esconder información. */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
              <div className="flex items-center justify-between px-6 py-4">
                <button
                  type="button"
                  onClick={() => setCreditosRecientesAbiertos(v => !v)}
                  aria-expanded={creditosRecientesAbiertos}
                  className="flex items-center gap-2 text-lg font-bold text-slate-800"
                >
                  <ChevronRight aria-hidden className={`h-5 w-5 shrink-0 text-blue-700 transition-transform motion-reduce:transition-none ${creditosRecientesAbiertos ? 'rotate-90' : ''}`} />
                  Últimos Créditos Aprobados
                </button>
                {creditosRecientesAbiertos && (
                  <Link
                    href="/prestamos"
                    className="text-sm font-medium text-blue-600 hover:text-blue-700 hover:underline"
                  >
                    Ver todos
                  </Link>
                )}
              </div>
              {creditosRecientesAbiertos && (
              <div className="border-t border-slate-100 px-6 pb-6 pt-4">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-slate-500 uppercase bg-slate-50/50">
                    <tr>
                      <th className="px-4 py-3 font-medium">Cliente</th>
                      <th className="px-4 py-3 font-medium">Monto</th>
                      <th className="px-4 py-3 font-medium">Cuotas</th>
                      <th className="px-4 py-3 font-medium text-right">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recentLoans.map((loan, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{loan.client}</div>
                          <div className="text-xs text-slate-500">{loan.date}</div>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-700">{formatCurrency(loan.amount)}</td>
                        <td className="px-4 py-3 text-slate-600">{loan.term}</td>
                        <td className="px-4 py-3 text-right">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                              loan.status === 'ACTIVO' ? 'bg-emerald-100 text-emerald-800' :
                              loan.status === 'PENDIENTE_APROBACION' ? 'bg-amber-100 text-amber-800' :
                              loan.status === 'EN_MORA' ? 'bg-rose-100 text-rose-800' :
                              loan.status === 'PAGADO' ? 'bg-blue-100 text-blue-800' :
                              'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {loan.status === 'PENDIENTE_APROBACION'
                              ? 'PENDIENTE DE APROBACIÓN'
                              : String(loan.status || '').replace(/_/g, ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </div>
              )}
            </div>

        </div>

        </div>
        {/* Footer sutil */}
        <div className="mt-8 text-center pb-6">
          <p className="text-[10px] text-gray-400 uppercase tracking-widest">
            CrediSur • Sistema de Gestión v1.0 • Sesión activa
          </p>
        </div>
      </div>

      {/* Modal de Crear Crédito */}
      <CrearCreditoModal
        isOpen={showCrearCreditoModal}
        onClose={() => setShowCrearCreditoModal(false)}
        onConfirm={async (data) => {
          try {
            await prestamosService.crearPrestamo(buildCrearPrestamoPayload(data));
            toast.success('Crédito creado y enviado a revisión.');
            setShowCrearCreditoModal(false);
            refreshDashboard();
          } catch (err) {
            const msg = mensajeDeError(err, 'No se pudo crear el crédito.');
            toast.error(Array.isArray(msg) ? msg.join(', ') : msg);
          }
        }}
      />

      {/* Modal de Nuevo Cliente */}
      {showNuevoClienteModal && (
        <NuevoClienteModal
          onClose={() => setShowNuevoClienteModal(false)}
          onClienteCreado={() => setShowNuevoClienteModal(false)}
        />
      )}
    </div>
  );
}
