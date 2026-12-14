'use client'

import { SkeletonDetalle } from '@/components/ui/Skeleton'

import React, { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import Link from 'next/link'
import {
  ChevronLeft,
  AlertCircle,
  DollarSign,
  Phone,
  MapPin,
  ShieldAlert,
  Clock,
  FileText,
  User,
  Archive
} from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { prestamosService } from '@/services/prestamos-service'
import ArchivarCuentaModal from '@/components/prestamos/ArchivarCuentaModal'
import { PagoOficinaModal } from '@/components/cobranza/PagoOficina'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'

interface MoraDetalle {
  id: string
  numeroPrestamo: string
  cliente: {
    id: string
    nombre: string
    documento: string
    telefono: string
    direccion: string
    estado: string
  }
  prestamo: {
    montoOriginal: number
    saldoCapital: number
    cuotaPromedio: number
    frecuencia: string
    proximoVencimiento: string
  }
  mora: {
    diasAtraso: number
    capitalVencido: number
    interesMora: number
    gastosCobranza: number
    totalPagarYa: number
    fechaInicioMora: string
    nivelRiesgo: string
  }
  historialGestion: Array<{
    fecha: string
    usuario: string
    tipo: string
    nota: string
  }>
}

export default function DetalleCuentaMoraPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const { id } = React.use(params);
  
  const [data, setData] = useState<MoraDetalle | null>(null);
  const [loading, setLoading] = useState(true);
  const [showArchivarModal, setShowArchivarModal] = useState(false);
  const [clienteParaPago, setClienteParaPago] = useState<{ id: string; nombres: string; apellidos: string; dni?: string | null } | null>(null);
  const [pagoAbierto, setPagoAbierto] = useState(false);

  const cargarDetalle = useCallback(
    async ({ conEsqueleto }: { conEsqueleto: boolean }) => {
      if (conEsqueleto) setLoading(true);
      try {
        const detalle = await prestamosService.obtenerPrestamoPorId(id);
        if (detalle.cliente?.id) {
          setClienteParaPago({
            id: detalle.cliente.id,
            nombres: detalle.cliente.nombres || '',
            apellidos: detalle.cliente.apellidos || '',
            dni: detalle.cliente.dni || null,
          });
        }
        // Medido contra lo que devuelve GET /loans/:id (loans.service.ts:2036-2222):
        // es el modelo con sus relaciones, sin desglose de mora calculado. De los
        // nombres que se leian aqui, ONCE no existen ni como columna ni como campo
        // enriquecido: `cliente.nombre`, `cliente.documento`, `montoOriginal`,
        // `saldoCapital`, `cuotaPromedio`, `proximoVencimiento`, `mora.*`,
        // `capitalVencido`, `interesMora`, `gastosCobranza`, `totalPagarYa`,
        // `fechaInicioMora` e `historialGestion`. Con `any` la pantalla los pedia y
        // pintaba cero sin que nada lo dijera; ahora lo dice el codigo.
        //
        // Lo que si llega: `monto`, `saldoPendiente`, `valorCuota`, `frecuenciaPago`,
        // `diasMora`, `moraAcumulada`, `proximaCuotaFecha` y el cliente del modelo.
        setData({
          id,
          numeroPrestamo: detalle.numeroPrestamo || id,
          cliente: {
            id: detalle.cliente?.id || '',
            nombre: `${detalle.cliente?.nombres || ''} ${detalle.cliente?.apellidos || ''}`.trim(),
            documento: detalle.cliente?.dni || '',
            telefono: detalle.cliente?.telefono || '',
            direccion: detalle.cliente?.direccion || '',
            estado: 'ACTIVO',
          },
          prestamo: {
            montoOriginal: detalle.monto || 0,
            saldoCapital: detalle.saldoPendiente || detalle.montoPendiente || 0,
            cuotaPromedio: detalle.valorCuota || detalle.montoCuota || 0,
            frecuencia: detalle.frecuencia || detalle.frecuenciaPago || 'mensual',
            proximoVencimiento: detalle.proximaCuotaFecha || '',
          },
          mora: {
            diasAtraso: detalle.diasMora || 0,
            // El reparto de lo vencido entre capital, interes de mora y gastos de
            // cobranza NO lo manda este endpoint. Queda en cero, como ya quedaba.
            capitalVencido: 0,
            interesMora: 0,
            gastosCobranza: 0,
            totalPagarYa: detalle.moraAcumulada || 0,
            fechaInicioMora: '',
            nivelRiesgo: detalle.nivelRiesgo || 'ROJO',
          },
          historialGestion: [],
        });
      } catch (err) {
        console.error('Error cargando detalle de mora:', err);
        setData(null);
      } finally {
        if (conEsqueleto) setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    void cargarDetalle({ conEsqueleto: true });
  }, [cargarDetalle]);

  // Tiempo real: refrescar automáticamente cuando haya cambios.
  //
  // Va antes de los returns tempranos: puesto después, mientras cargaba se
  // ejecutaba un hook menos que ya cargado, y en cuanto el número cambia entre
  // dos renders React tumba la pantalla con el error 310.
  // Se vuelven a pedir los datos, no se recarga la pantalla. Antes esto era
  // un `window.location.reload()`: la pagina ENTERA cada vez que cualquier
  // cobrador registraba un pago, en la pantalla de una cuenta en mora.
  //
  // `conEsqueleto: false`: un refresco de fondo no debe borrar lo que se esta
  // leyendo para poner un esqueleto encima.
  useRealtimeData(['pagos_actualizados'], () => {
    void cargarDetalle({ conEsqueleto: false })
  })


  if (loading) {
    return (
      <SkeletonDetalle />
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-red-500">No se pudo cargar el detalle de mora</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 relative pb-8">
       {/* Fondo arquitectónico sutil con toque de alerta */}
       <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-rose-500 opacity-10 blur-[100px]"></div>
      </div>

      {/* Header */}
      <header className="sticky top-0 z-20 bg-white/80 backdrop-blur-sm border-b border-slate-200">
        <div className="px-6 py-3 w-full mx-auto flex items-center justify-between">
            <div className="flex items-center gap-4">
                <Link aria-label="Volver a cuentas en mora" href="/cuentas-mora" className="shrink-0 p-2 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors">
                    <ChevronLeft className="w-5 h-5" />
                </Link>
                <div>
                    <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                        <AlertCircle className="w-5 h-5 text-rose-600" />
                        Expediente de Mora #{id}
                    </h1>
                    <p className="text-xs font-medium text-slate-500">Préstamo {data.numeroPrestamo}</p>
                </div>
            </div>
            <button
              onClick={() => setShowArchivarModal(true)}
              className="flex items-center gap-2 px-4 py-2 bg-critica text-white rounded-lg hover:bg-critica-fuerte transition-colors font-medium text-sm"
            >
              <Archive className="w-4 h-4" />
              Archivar Cuenta
            </button>
        </div>
      </header>

      {/* Modal de Archivar */}
      {showArchivarModal && (
        <ArchivarCuentaModal
          prestamoId={id}
          numeroPrestamo={data.numeroPrestamo}
          clienteNombre={data.cliente.nombre}
          saldoPendiente={data.mora.totalPagarYa}
          onClose={() => setShowArchivarModal(false)}
          onSuccess={() => {
            // `router.push`, no `location.href`: cambiar de pantalla no tiene
            // por que recargar la aplicacion entera.
            router.push('/cuentas-mora');
          }}
        />
      )}

      {/* Registro de pago en modal, igual que en el detalle del crédito: la
          página `/pagos/registrar/[id]` quedó como vista legacy. */}
      {pagoAbierto && clienteParaPago && (
        <PagoOficinaModal
          key={clienteParaPago.id}
          cliente={clienteParaPago}
          onClose={() => setPagoAbierto(false)}
          onRegistrado={() => void cargarDetalle({ conEsqueleto: false })}
        />
      )}

      <main className="px-6 py-6 w-full mx-auto space-y-4">
        
        {/* Top Cards: Client & Debt Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
            
            {/* Client Card */}
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm relative overflow-hidden">
                <div className="absolute top-0 right-0 p-4 opacity-10">
                    <User className="w-24 h-24 text-blue-600" />
                </div>
                <h3 className="text-sm font-bold text-slate-400 uppercase tracking-wider mb-4">Deudor</h3>
                <div className="relative z-10">
                    <div className="text-xl font-bold text-slate-900 mb-1">{data.cliente.nombre}</div>
                    <div className="text-sm text-slate-500 font-mono mb-4">{data.cliente.documento}</div>
                    
                    <div className="space-y-3">
                        <div className="flex items-center gap-3 text-sm text-slate-600">
                            <Phone className="w-4 h-4 text-slate-400" />
                            {data.cliente.telefono}
                        </div>
                        <div className="flex items-center gap-3 text-sm text-slate-600">
                            <MapPin className="w-4 h-4 text-slate-400" />
                            {data.cliente.direccion}
                        </div>
                    </div>

                    <div className="mt-6 flex gap-2">
                         <Link href={`/clientes/${data.cliente.id}`} className="flex-1 py-2 text-center text-sm font-bold text-blue-600 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors">
                            Ver Perfil
                        </Link>
                        {/* Botón Llamar eliminado a petición del usuario */}
                    </div>
                </div>
            </div>

            {/* Debt Status Card - MAIN FOCUS */}
            <div className="lg:col-span-2 bg-gradient-to-br from-rose-50 to-white rounded-2xl p-5 border border-rose-100 shadow-sm relative overflow-hidden">
                 <div className="absolute top-0 right-0 p-6">
                    <span className="px-4 py-1.5 bg-rose-100 text-rose-700 font-bold rounded-full text-sm border border-rose-200 flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4" />
                        Riesgo {data.mora.nivelRiesgo}
                    </span>
                </div>
                
                <h3 className="text-sm font-bold text-rose-400 uppercase tracking-wider mb-4">Estado de la Deuda</h3>
                
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div>
                        <p className="text-sm text-slate-500 mb-1">Días de Atraso<AyudaContextual ayuda="diasEnMora" de="los días de atraso" tamano="pequeno" /></p>
                        <p className="text-3xl font-bold text-slate-900">{data.mora.diasAtraso}</p>
                    </div>
                    <div>
                        <p className="text-sm text-slate-500 mb-1">Capital Vencido</p>
                        <Cifra
                          valor={data.mora.capitalVencido}
                          tamano="grande"
                          className="font-bold text-slate-900"
                        />
                    </div>
                    <div>
                        <p className="text-sm text-slate-500 mb-1">Interés Mora<AyudaContextual ayuda="interesPorMora" de="el interés por mora" tamano="pequeno" /></p>
                        <Cifra
                          valor={data.mora.interesMora}
                          tamano="grande"
                          className="font-bold text-slate-900"
                        />
                    </div>
                    <div>
                        <p className="text-sm text-slate-500 mb-1">Total a Pagar Ya</p>
                        <Cifra
                          valor={data.mora.totalPagarYa}
                          tamano="enorme"
                          className="font-bold text-slate-900"
                        />
                    </div>
                </div>

                <div className="mt-6 pt-4 border-t border-rose-100">
                     <button type="button" onClick={() => setPagoAbierto(true)} disabled={!clienteParaPago}
                       className="w-full sm:w-auto flex items-center justify-center gap-2 py-3 px-6 bg-white text-slate-900 border border-slate-200 font-bold rounded-xl hover:bg-slate-50 shadow-sm transition-all">
                        <DollarSign className="w-5 h-5 text-emerald-600" />
                        Registrar Pago
                     </button>
                </div>
            </div>
        </div>

        {/* Detailed Info & Tabs */}
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
            {/* Loan Details */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 h-fit">
                 <h3 className="text-sm font-bold text-slate-900 mb-4 flex items-center gap-2">
                    <FileText className="w-4 h-4" />
                    Detalles del Préstamo
                 </h3>
                 <div className="space-y-3">
                    <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500 text-sm">Monto Original</span>
                        <span className="font-medium text-slate-900">{formatCurrency(data.prestamo.montoOriginal)}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500 text-sm">Saldo Capital Actual</span>
                        <span className="font-medium text-slate-900">{formatCurrency(data.prestamo.saldoCapital)}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500 text-sm">Valor Cuota</span>
                        <span className="font-medium text-slate-900">{formatCurrency(data.prestamo.cuotaPromedio)}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500 text-sm">Frecuencia</span>
                        <span className="font-medium text-slate-900 capitalize">{data.prestamo.frecuencia}</span>
                    </div>
                 </div>
            </div>

            {/* Historial de gestión.

                Aquí había tres pestañas. Dos ("Reprogramar" y "Pasar a
                Supervisor") eran formularios que no llegaban a ninguna parte:
                sus campos no tenían estado y el botón de reprogramar ni
                siquiera tenía onClick, así que quien escribía un acuerdo de
                pago y lo "enviaba" creía haber guardado algo. En un sistema de
                créditos eso es peor que no tener la función.

                Se deja lo único que sí funcionaba: el historial que llega del
                servidor. La reprogramación real existe y vive en
                ReprogramarModal (POST /loans/:id/reprogramacion). */}
            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3">
                    <Clock className="w-4 h-4 text-blue-600" />
                    <h2 className="text-sm font-bold text-slate-900">Historial de Gestión</h2>
                </div>

                <div className="p-5">
                    {data.historialGestion.length === 0 ? (
                        <p className="py-6 text-center text-sm text-slate-400">
                            Todavía no hay gestiones registradas para esta cuenta.
                        </p>
                    ) : (
                        <div className="relative border-l-2 border-slate-100 ml-3 space-y-6 py-2">
                            {data.historialGestion.map((item, idx) => (
                                <div key={idx} className="relative pl-8">
                                    <div className="absolute -left-[9px] top-0 w-4 h-4 rounded-full bg-slate-200 border-2 border-white ring-1 ring-slate-100"></div>
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-xs font-bold text-slate-500 uppercase">{item.tipo}</span>
                                        <span className="text-xs text-slate-400">{item.fecha}</span>
                                    </div>
                                    <p className="text-slate-700 text-sm bg-slate-50 p-3 rounded-lg border border-slate-100">
                                        {item.nota}
                                        <span className="block mt-2 text-xs text-slate-400 font-medium">— {item.usuario}</span>
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>

      </main>
    </div>
  )
}
