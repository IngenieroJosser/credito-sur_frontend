'use client';

import { SkeletonDetalle } from '@/components/ui/Skeleton'

import { use, useState, useEffect } from 'react';
import { ChevronLeft, AlertCircle, Calendar, Phone, MapPin, User } from 'lucide-react';
import Link from 'next/link';
import { prestamosService } from '@/services/prestamos-service';
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'

interface CuentaMora {
  id: string;
  numeroPrestamo: string;
  cliente: { nombre: string; documento: string; telefono: string; direccion: string; referencia: string };
  diasMora: number;
  montoMora: number;
  montoTotalDeuda: number;
  cuotasVencidas: number;
  ruta: string;
  cobrador: string;
  nivelRiesgo: string;
  ultimoPago: string;
  historialMora: Array<{ fecha: string; motivo: string; tipo: string }>;
}

export default function DetalleCuentaMoraPage({ 
  params 
}: { 
  params: Promise<{ id: string }>
}) {
  const { id } = use(params);
  const [cuenta, setCuenta] = useState<CuentaMora | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const data = await prestamosService.obtenerPrestamoPorId(id);
        // Medido contra lo que devuelve GET /loans/:id (loans.service.ts:2036-2222):
        // el prestamo NO trae relacion `ruta` ni `cobrador` -la ruta viene por
        // `cliente.asignacionesRuta`, que es de donde se lee ahora; antes salia en
        // blanco-, y `montoMora`, `ultimoPago` e `historialMora` no existen ni como
        // columna ni como campo calculado de esta respuesta. El `any` los tapaba.
        const rutaAsignada = data.cliente?.asignacionesRuta?.[0]?.ruta;
        const ultimoPagoRegistrado = data.pagos?.[0];
        setCuenta({
          id,
          numeroPrestamo: data.numeroPrestamo || id,
          cliente: {
            nombre: data.cliente ? `${data.cliente.nombres || ''} ${data.cliente.apellidos || ''}`.trim() : '',
            documento: data.cliente?.dni || '',
            telefono: data.cliente?.telefono || '',
            direccion: data.cliente?.direccion || '',
            referencia: data.cliente?.referencia || '',
          },
          diasMora: data.diasMora || 0,
          montoMora: data.moraAcumulada || 0,
          montoTotalDeuda: data.saldoPendiente || data.montoPendiente || 0,
          cuotasVencidas: data.cuotasVencidas || 0,
          ruta: rutaAsignada?.nombre || '',
          cobrador: '',
          nivelRiesgo: data.nivelRiesgo || 'ROJO',
          // Los pagos vienen ordenados por `fechaPago` descendente, asi que el primero
          // es el ultimo pago (loans.service.ts:2083).
          ultimoPago: ultimoPagoRegistrado?.fechaPago || '',
          historialMora: [],
        });
      } catch (err) {
        console.error('Error cargando cuenta mora:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [id]);

  if (loading) {
    return (
      <SkeletonDetalle />
    );
  }

  if (!cuenta) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-red-500">No se pudo cargar la cuenta en mora</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 relative pb-12">
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="fixed inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="fixed left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-rose-500 opacity-10 blur-[100px]"></div>
      </div>

      <header className="sticky top-0 z-10 bg-white/80 backdrop-blur-sm border-b border-slate-200">
        <div className="px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link aria-label="Volver a cuentas en mora"
                href="/cuentas-mora" 
                className="shrink-0 p-2 rounded-lg hover:bg-slate-100 transition-colors text-slate-500 hover:text-slate-900"
              >
                <ChevronLeft className="w-5 h-5" />
              </Link>
              <div className="flex items-center gap-3">
                <div className="shrink-0 p-2 rounded-xl bg-rose-100 text-rose-600">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold tracking-tight text-slate-900">Expediente de Mora</h1>
                  <p className="text-[10px] font-bold text-rose-600 uppercase tracking-widest">{cuenta.numeroPrestamo} • {cuenta.diasMora} Días en mora</p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
                 {/* Aqui habia un "Pasar a Supervisión" sin endpoint detras. */}
                 <Link 
                   href={`/coordinador/creditos/${id}`} 
                   className="px-4 py-2 text-sm font-bold text-blue-600 hover:bg-blue-50 rounded-xl transition-all"
                 >
                    Ver Ficha Completa
                 </Link>
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 px-6 lg:px-8 py-8 max-w-7xl mx-auto space-y-8">
        {/* Tarjeta de Riesgo y Resumen - Full Width */}
        <section className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-8">
                <div className="flex justify-between items-start mb-6">
                    <div className="min-w-0">
                        <span className="px-3 py-1 rounded-full bg-rose-50 text-rose-700 text-[10px] font-bold border border-rose-100 uppercase tracking-widest mb-4 inline-block">
                           Estado Crítico - {cuenta.nivelRiesgo}
                        </span>
                        <h2 className="text-3xl font-bold text-slate-900">{cuenta.cliente.nombre}</h2>
                        <p className="text-slate-500 font-medium">{cuenta.cliente.documento}</p>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-8 py-8 border-y border-slate-100">
                    <div>
                        <p className="text-xs font-bold text-slate-400 uppercase mb-1">Monto en Mora</p>
                        <Cifra
                          valor={cuenta.montoMora}
                          tamano="grande"
                          className="font-bold text-rose-600"
                        />
                    </div>
                    <div>
                        <p className="text-xs font-bold text-slate-400 uppercase mb-1">Cuotas Vencidas</p>
                        <p className="text-2xl font-bold text-slate-900">{cuenta.cuotasVencidas}</p>
                    </div>
                    <div>
                        <p className="text-xs font-bold text-slate-400 uppercase mb-1">Días de Atraso<AyudaContextual ayuda="diasEnMora" de="los días de atraso" tamano="pequeno" /></p>
                        <p className="text-2xl font-bold text-slate-900">{cuenta.diasMora}</p>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-8">
                    <div className="space-y-4">
                        <div className="flex items-start gap-3">
                            <Phone className="w-4 h-4 text-slate-400 mt-1" />
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase">Teléfono</p>
                                <p className="font-bold text-slate-900">{cuenta.cliente.telefono}</p>
                            </div>
                        </div>
                        <div className="flex items-start gap-3">
                            <MapPin className="w-4 h-4 text-slate-400 mt-1" />
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase">Dirección</p>
                                <p className="font-bold text-slate-900 break-words">{cuenta.cliente.direccion}</p>
                                <p className="text-xs text-slate-500">{cuenta.cliente.referencia}</p>
                            </div>
                        </div>
                    </div>
                    <div className="space-y-4">
                        <div className="flex items-start gap-3">
                            <User className="w-4 h-4 text-slate-400 mt-1" />
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase">Cobrador Asignado</p>
                                <p className="font-bold text-slate-900">{cuenta.cobrador}</p>
                                <p className="text-xs text-slate-500">{cuenta.ruta}</p>
                            </div>
                        </div>
                        <div className="flex items-start gap-3">
                            <Calendar className="w-4 h-4 text-slate-400 mt-1" />
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase">Último Pago Registrado</p>
                                <p className="font-bold text-slate-900">{cuenta.ultimoPago}</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
          </section>

      </main>
    </div>
  );
}
