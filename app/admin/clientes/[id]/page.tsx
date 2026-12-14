'use client';

import { SkeletonDetalle } from '@/components/ui/Skeleton'

import type { CuotaOperativa } from '@/lib/types/cobranza'
import type {
  PagoDeCliente,
  PrestamoDeCliente,
} from '@/services/clientes-service'

import React, { useCallback, useEffect, useState } from 'react';
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useParams } from 'next/navigation';
import { ArrowRightLeft, ChevronLeft, BarChart3, Smartphone, DollarSign, Pencil } from 'lucide-react';
import ClienteDetalleElegante, { Cliente, Prestamo, Pago, Comentario } from '@/components/cliente/DetalleCliente';
import Link from 'next/link';
import { clientesService } from '@/services/clientes-service';
import { calcularDeudaVencidaFromCuotas, textoCuotasDePagoCliente } from '@/lib/clientes/detalle-financiero';
// El `Cliente` del SERVICIO, con alias: la vista (`DetalleCliente`) exporta otro
// `Cliente` distinto, que es el de presentacion y exige `fechaRegistro` (un nombre
// de pantalla; en el esquema la columna es `creadoEn`). El estado guarda la
// respuesta del endpoint, no el objeto de presentacion.
import type { Cliente as ClienteDelServicio } from '@/services/clientes-service'
import {
  computeDiasMoraFromCuotas,
  getBogotaDateKey,
  isCuotaNoPagada,
} from '@/lib/rutas-core'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import {
  agregarComentarioACredito,
  construirComentarios,
  pagosHistoricosDeCuotas,
  unirPagosDelCliente,
} from '@/lib/clientes/comentarios-del-cliente'
import { useNotification } from '@/components/providers/NotificationProvider'
import { useAuth } from '@/hooks/useAuth'
import BotonAccion from '@/components/ui/BotonAccion'
import NuevoClienteModal from '@/components/clientes/NuevoClienteModal'
import CambiarRutaClienteModal from '@/components/clientes/CambiarRutaClienteModal'

export default function ClienteDetallePage() {
  const params = useParams();
  const rawId = params?.id;
  const id = Array.isArray(rawId) ? rawId[0] : rawId as string;
  const { user } = useAuth()
  const { showNotification } = useNotification()
  const puedeEditar = user?.rol === 'ADMIN' || user?.rol === 'SUPER_ADMINISTRADOR'
  const [modal, setModal] = useState<'editar' | 'ruta' | null>(null)
  
  const [clienteData, setClienteData] = useState<ClienteDelServicio | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargarCliente = useCallback(async () => {
    try {
      const cliente = await clientesService.obtenerPorId(id);
      setClienteData(cliente);
      setError(null);
    } catch (err) {
      console.error('Error cargando cliente:', err);
      setError(mensajeDeError(err, 'No se pudo cargar el cliente'));
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (id) void cargarCliente();
  }, [id, cargarCliente]);

  // Tiempo real: refrescar automáticamente cuando haya cambios.
  //
  // Va antes de los returns tempranos: puesto después, mientras cargaba se
  // ejecutaba un hook menos que ya cargado, y en cuanto el número cambia entre
  // dos renders React tumba la pantalla con el error 310.
  // Se vuelven a pedir los datos del cliente, no se recarga la pantalla.
  // Antes esto era un `window.location.reload()`: la pagina ENTERA cada vez
  // que cualquier cobrador de la empresa registraba un pago, con el scroll
  // perdido y el telon de entrada otra vez.
  useRealtimeData(['pagos_actualizados', 'clientes_actualizados'], () => {
    void cargarCliente()
  })


  if (isLoading) {
    return (
      <SkeletonDetalle />
    );
  }

  if (error || !clienteData) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center p-8 bg-white rounded-2xl shadow-lg border border-slate-200 max-w-md">
          <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <BarChart3 className="w-6 h-6 text-red-600" />
          </div>
          <h2 className="text-xl font-bold text-slate-900 mb-2">Error al cargar</h2>
          <p className="text-slate-500 mb-6">No se pudo obtener la información del cliente. Verifique su conexión o intente nuevamente.</p>
          <Link href="/clientes" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-900">
            <ChevronLeft className="w-4 h-4" />
            <span>Volver al listado</span>
          </Link>
        </div>
      </div>
    );
  }

  // Mapeo de datos del backend a la interfaz de UI
  const fotos: string[] = (clienteData.archivos || [])
    // El tipo se DERIVA del valor: `Cliente.archivos` ya declara las tres formas de la url.
    .map((a: NonNullable<typeof clienteData.archivos>[number]) =>
      a?.url || a?.path || a?.ruta || '',
    )
    .filter(Boolean)

  const cliente: Cliente = {
    ...clienteData,
    fechaRegistro: clienteData.creadoEn || 'No disponible',
    ruta: clienteData.asignacionesRuta?.[0]?.ruta?.nombre || 'Sin Ruta',
    avatarColor: 'bg-blue-600',
    fotos,
  };

  // Mapeo de préstamos (si vienen del backend)
  const prestamos: Prestamo[] = (clienteData.prestamos || []).map((p: PrestamoDeCliente) => {
    const cuotas = p.cuotas ?? [];
    const cuotasPagadas = cuotas.filter(
      (c: CuotaOperativa) => c.estado === 'PAGADA' || c.estadoActual === 'PAGADA',
    ).length;
    const totalCuotas = p.cantidadCuotas;

    const hoyKey = getBogotaDateKey(new Date())
    const frecuencia = String(p.frecuenciaPago || 'DIARIO').toUpperCase()
    // La deuda vencida y los intereses de mora salen separados: «mora acumulada»
    // se mostraba con los intereses YA COBRADOS y podía ser $0 con cuotas vencidas.
    const situacion = p.situacionFinanciera
    const deudaLocal = !situacion && p.cuotas ? calcularDeudaVencidaFromCuotas(cuotas, hoyKey) : null
    const cuotasVencidas = situacion?.cuotasVencidasPendientes ?? deudaLocal?.cuotasVencidas
    const saldoVencido = situacion?.saldoVencido ?? deudaLocal?.saldoVencido
    const interesesMora = situacion?.interesesMora ?? deudaLocal?.interesesMora
    const diasMora = situacion?.diasAtraso ?? (deudaLocal ? computeDiasMoraFromCuotas(cuotas, hoyKey, frecuencia) : undefined)
    let estadoUI = p.estado
    if ((p.estado === 'ACTIVO' || p.estado === 'EN_MORA') && cuotasVencidas !== undefined) {
      estadoUI = cuotasVencidas > 0 ? 'EN_MORA' : 'ACTIVO'
    }
    
    // El backend devuelve Decimal como string/objeto, aseguramos conversión a número
    const principal = Number(p.monto);
    const tasa = Number(p.tasaInteres);
    const montoTotal = Number(p.montoTotal ?? principal + Number(p.interesTotal) - Number(p.interesCondonado ?? 0));
    const saldoPendiente = Number(p.saldoPendiente);
    
    return {
      id: p.id,
      producto: p.tipoPrestamo === 'ARTICULO' ? (p.producto?.nombre || 'Artículo') : 'Préstamo Efectivo',
      montoTotal: montoTotal,
      montoPagado: Number(p.totalPagado),
      montoPendiente: saldoPendiente,
      cuotasTotales: totalCuotas,
      cuotasPagadas: cuotasPagadas,
      cuotasPendientes: Math.max(0, totalCuotas - cuotasPagadas),
      fechaInicio: p.fechaInicio,
      fechaVencimiento: p.fechaFin,
      // `isCuotaNoPagada` en vez de la lista a mano: es el predicado compartido, y la
      // lista de aqui incluia 'VENCIDO', que no es un estado de cuota (el enum es
      // VENCIDA), asi que ese eslabon nunca se cumplia.
      proximoPago:
        cuotas.find((c: CuotaOperativa) => isCuotaNoPagada(c))?.fechaVencimiento ||
        p.fechaFin,
      estado: estadoUI,
      tasaInteres: tasa,
      cuotasVencidas,
      saldoVencido,
      interesesMora,
      diasMora,
      icono: <Smartphone className="w-5 h-5" />,
      categoria: p.tipoPrestamo || 'General',
    } as Prestamo;
  });

  // Mapeo de pagos
  const pagos: Pago[] = (clienteData.pagos || []).map((p: PagoDeCliente) => {
    return {
      // Los `?? ''` y el `String(...)`: el pago del backend trae estos campos nulables y
      // la `Pago` de la UI los declara obligatorios. Antes se resolvia con el `as Pago`
      // del final, que tapaba justo esa diferencia.
      id: p.id,
      fecha: p.fechaPago,
      monto: Number(p.montoTotal),
      // `cuota` es TEXTO en la UI: un pago puede repartirse entre varias cuotas. Con el
      // `as Pago` esto pasaba como numero.
      cuota: textoCuotasDePagoCliente(p),
      metodo: p.metodoPago,
      estado: 'confirmado' as const,
      referencia: String(p.numeroPago),
      icono: <DollarSign className="w-5 h-5" />,
      archivos: p.archivos || [],
    };
  });

  // Las notas del credito, de los pagos y de las visitas, agrupables por
  // credito; y los abonos de la importacion, que viven en las cuotas.
  const comentarios: Comentario[] = construirComentarios(clienteData)
  const todosLosPagos = unirPagosDelCliente(pagos, pagosHistoricosDeCuotas(clienteData))

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Header General de la Página */}
      <header className="sticky top-0 z-30 bg-slate-50/80 backdrop-blur-xl border-b border-slate-200/60">
        <div className="px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <Link aria-label="Volver a clientes"
                href="/clientes" 
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <ChevronLeft className="w-5 h-5" />
              </Link>
              <div className="flex items-center gap-3">
                <div className="shrink-0 p-2 rounded-xl bg-slate-100 text-slate-900 border border-slate-200">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold tracking-tight">
                    <span className="text-blue-600">Gestión de </span>
                    <span className="text-orange-500">Clientes</span>
                  </h1>
                  <p className="text-sm font-medium">
                    <span className="text-blue-600">Detalle y análisis </span>
                    <span className="text-orange-500">de cartera</span>
                  </p>
                </div>
              </div>
            </div>
            {puedeEditar && <div className="flex flex-wrap gap-2">
              <BotonAccion icono={<Pencil size={16} aria-hidden="true" />} onClick={() => setModal('editar')}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold">
                Editar cliente
              </BotonAccion>
              {clienteData.asignacionesRuta?.some(a => a.ruta?.id) &&
                <BotonAccion icono={<ArrowRightLeft size={16} aria-hidden="true" />} onClick={() => setModal('ruta')}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold">
                  Cambiar ruta
                </BotonAccion>}
            </div>}
          </div>
        </div>
      </header>

      <main className="relative z-10">
        <ClienteDetalleElegante 
          cliente={cliente}
          prestamos={prestamos}
          pagos={todosLosPagos}
          comentarios={comentarios}
          onSaveNote={async (note, prestamoId) => {
            const autor = `${user?.nombres ?? ''} ${user?.apellidos ?? ''}`.trim() || 'Administrador'
            try {
              await agregarComentarioACredito(clienteData, prestamoId, autor, note)
              showNotification('success', 'Comentario guardado en el crédito.', 'Listo')
              void cargarCliente()
            } catch (error) {
              console.error('No se pudo guardar el comentario', error)
              showNotification('error', 'El comentario no se pudo guardar en el crédito.', 'Error')
            }
          }}
        />
      </main>
      {puedeEditar && modal === 'editar' && (
        <NuevoClienteModal cliente={clienteData} esEdicion onClose={() => setModal(null)}
          onClienteCreado={actualizado => { setClienteData(previo => previo && { ...previo, ...actualizado }); void cargarCliente() }} />
      )}
      {puedeEditar && modal === 'ruta' && (
        <CambiarRutaClienteModal cliente={clienteData} onClose={() => setModal(null)}
          onSuccess={() => { setModal(null); void cargarCliente() }} />
      )}
    </div>
  );
}
