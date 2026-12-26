'use client';

import React, { useState, useEffect } from 'react';

import { codigoDeProducto } from '@/lib/prestamos/articulo-del-credito';
import type { CuotaOperativa } from '@/lib/types/cobranza'
import { createPortal } from 'react-dom';
import { Loader2, FileText } from 'lucide-react';
import DetallePrestamo, { PrestamoDetalle } from '@/components/prestamos/DetallePrestamo';
import BotonEditarDesdeExpediente from '@/components/prestamos/BotonEditarDesdeExpediente';
import EditarPrestamoModal from '@/components/prestamos/EditarPrestamoModal';
import { prestamosService } from '@/services/prestamos-service';
import { clientesService } from '@/services/clientes-service';
import { PagoOficinaModal } from '@/components/cobranza/PagoOficina';
import ReprogramarModal from '@/components/cobranza/ReprogramarModal';
import { mapFrecuenciaToPeriodo } from '@/lib/types/cobranza';
import { exportService } from '@/services/export-service';
import { getLoanAmounts } from '@/lib/loan-calculations';
import {
  offlineStore,
  type OfflineCuota,
  type OfflinePrestamo,
} from '@/lib/offline/offlineDb'
import { normalizeDateKey } from '@/lib/rutas-core';
import { formatLoanTerm } from '@/lib/utils';
import { toast } from 'sonner';

import { Skeleton, SkeletonTexto, SkeletonTabla } from '@/components/ui/Skeleton'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { useModalDialog } from '@/hooks/use-modal-dialog'
import { usePermission } from '@/hooks/usePermission'
import { puedeCobrarEnOficina } from '@/lib/pagos/cobro-en-oficina'
import BotonCerrarModal from '@/components/ui/BotonCerrarModal';
interface DetallePrestamoModalProps {
  id: string;
  onClose: () => void;
  onUpdated?: () => void;
  includeArchived?: boolean;
  /**
   * Las rutas `…/editar` ya no tienen pagina propia: redirigen aqui con
   * `?editar=1` y el expediente abre el modal de edicion directamente.
   */
  abrirEdicion?: boolean;
}

export default function DetallePrestamoModal({ id, onClose, onUpdated, includeArchived = false, abrirEdicion = false }: DetallePrestamoModalProps) {
  const [prestamo, setPrestamo] = useState<PrestamoDetalle | null>(null);
  // `abrirEdicion` no puede montar el modal de edición en el primer render:
  // ambos diálogos se apilarían en el mismo commit y `useModalDialog` les
  // daría la MISMA capa (el hijo registra antes que el padre en los efectos
  // de layout), dejando el de detalle encima y «Guardar cambios» inclickeable.
  // Se difiere un tick para que el padre entre primero en la pila.
  const [editando, setEditando] = useState(false);
  const [loading, setLoading] = useState(true);
  const [downloadingContract, setDownloadingContract] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [revision, setRevision] = useState(0);
  const [copiaLocal, setCopiaLocal] = useState(false);
  const [clienteCobro, setClienteCobro] = useState<{ id: string; nombres: string; apellidos: string; dni?: string | null } | null>(null);
  const [cargandoClienteCobro, setCargandoClienteCobro] = useState(false);
  const [reprogramarCuota, setReprogramarCuota] = useState<{ id: string; numero: number } | null>(null);
  const { rol } = usePermission();
  // Roles de oficina que pueden mover el vencimiento de una cuota sin entrar
  // a la ruta. El cobrador de ruta y el supervisor siguen usando el flujo de
  // visita, que sí exige ruta activa.
  const puedeReprogramarOficina = ['ADMIN', 'SUPER_ADMINISTRADOR', 'COORDINADOR'].includes(String(rol ?? ''));
  // Escape para salir y el foco en el primer campo al abrir. El hook lleva
  // una pila, asi que con modales anidados Escape cierra solo el de encima.
  const { capa, contenedorRef, propsDialogo } = useModalDialog({
    abierto: mounted,
    onClose,
  })

  useEffect(() => {
    setMounted(true);
    const frame = requestAnimationFrame(() => setVisible(true));
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = overflowAnterior;
    };
  }, []);

  useEffect(() => {
    // Un tick DESPUÉS de `mounted`: si `editando` sube en el mismo commit en
    // que aparece el overlay del detalle, los efectos de layout del hijo corren
    // antes que los del padre y el modal de edición queda DEBAJO en la pila.
    if (!mounted || !abrirEdicion) return;
    const frame = requestAnimationFrame(() => setEditando(true));
    return () => cancelAnimationFrame(frame);
  }, [mounted, abrirEdicion]);

  const handleClose = () => {
    setVisible(false);
    setTimeout(onClose, 200);
  };

  // El registro de pago abre como modal, no como la página legacy
  // `/pagos/registrar/[id]`: el cliente se consulta aquí para que el modal
  // muestre nombre y cédula igual que lo hacía la página.
  const abrirRegistroPago = async () => {
    if (!prestamo?.clienteId || cargandoClienteCobro) return;
    setCargandoClienteCobro(true);
    try {
      const cliente = await clientesService.obtenerPorId(prestamo.clienteId);
      setClienteCobro({ id: cliente.id, nombres: cliente.nombres, apellidos: cliente.apellidos, dni: cliente.dni });
    } catch (error) {
      toast.error(mensajeDeError(error, 'No se pudo consultar el cliente.'));
    } finally {
      setCargandoClienteCobro(false);
    }
  };

  const handleDownloadContract = async () => {
    if (!id || downloadingContract) return;
    setDownloadingContract(true);
    try {
      await exportService.exportContrato(id);
      toast.success('Contrato descargado');
    } catch (error) { toast.error(mensajeDeError(error, 'Error al descargar contrato'));
    } finally {
      setDownloadingContract(false);
    }
  };

  useEffect(() => {
    const fetchPrestamo = async () => {
      setLoading(true);
      try {
        const data = includeArchived
          ? await prestamosService.obtenerPrestamoArchivadoPorId(id)
          : await prestamosService.obtenerPrestamoPorId(id);
        const cuotasData = await prestamosService.obtenerCuotas(id).catch(() => []);

        const proximoPagoDesdeCuotas = (() => {
          const cuotasArr = Array.isArray(cuotasData) ? cuotasData : [];
          if (cuotasArr.length === 0) return undefined;

          const isNoPagada = (c: CuotaOperativa) => {
            const st = String(c?.estado || '').toUpperCase();
            return st !== 'PAGADA' && st !== 'PAGADO' && st !== 'ANULADA' && st !== 'ANULADO';
          };

          const sorted = [...cuotasArr].sort((a, b) => {
            const ak = normalizeDateKey(String(a.fechaVencimientoProrroga || a.fechaVencimiento || ''));
            const bk = normalizeDateKey(String(b.fechaVencimientoProrroga || b.fechaVencimiento || ''));
            if (ak && bk) return ak.localeCompare(bk);
            if (ak) return -1;
            if (bk) return 1;
            return 0;
          });

          const next = sorted.find(isNoPagada);
          return next?.fechaVencimientoProrroga || next?.fechaVencimiento || undefined;
        })();
        
        const principal = Number(data.monto || 0);
        const tasa = Number(data.tasaInteres || 0);
        const meses = Number(data.plazoMeses || 0);
        let interesTotal = Number(data.interesTotal || 0);
        if (data.tipoPrestamo !== 'ARTICULO' && interesTotal === 0 && tasa > 0 && meses > 0) {
          interesTotal = (principal * tasa * meses) / 100;
        }

        const amounts = getLoanAmounts({
          tipoPrestamo: data.tipoPrestamo,
          monto: principal,
          cuotaInicial: data.cuotaInicial,
          interesTotal,
        });

        const isArticle = amounts.isArticulo;
        const montoTotal = isArticle ? Number(data.montoTotal ?? amounts.totalFinanciado) : amounts.totalContrato;
        const saldoPendiente = Number(data.saldoPendiente || 0);

        const rawFotos = Array.isArray(data.fotos)
          ? data.fotos
          : Array.isArray(data.archivos) && data.archivos.length > 0
            ? data.archivos
              .map((a) => a?.url || a?.path || a?.ruta)
              .filter(Boolean)
            : Array.isArray(data?.cliente?.archivos)
              ? data.cliente.archivos
                .map((a) => a?.url || a?.path || a?.ruta)
                .filter(Boolean)
              : [];

        const fotos: string[] = Array.from(
          new Set(
            (rawFotos || [])
              .map((u) => String(u || '').trim())
              .filter(Boolean)
              // filtrar entradas rotas tipo "oxz...jpg" sin ruta/publicId ni URL
              .filter((u: string) => u.startsWith('http://') || u.startsWith('https://') || u.includes('/'))
          )
        );

        setCopiaLocal(false);
        setPrestamo({
          id: data.id || id,
          version: data.version,
          clienteId: data.clienteId || data.cliente?.id || '',
          clienteNombre: data.cliente ? `${data.cliente.nombres} ${data.cliente.apellidos}` : (data.clienteNombre || ''),
          clienteDni: data.cliente?.dni || data.clienteDni || '',
          clienteTelefono: data.cliente?.telefono || data.clienteTelefono || '',
          clienteDireccion: data.cliente?.direccion || data.clienteDireccion || '',
          montoPrestamo: principal,
          montoTotal: montoTotal,
          saldoPendiente: (saldoPendiente === principal && interesTotal > 0 && !isArticle) ? montoTotal : saldoPendiente,
          tasaInteres: tasa,
          interesTotal: isArticle && data.interesTotal == null ? undefined : interesTotal,
          interesCondonado: data.interesCondonado != null ? Number(data.interesCondonado) : 0,
          capitalPagado: data.capitalPagado != null ? Number(data.capitalPagado) : undefined,
          interesPagado: data.interesPagado != null ? Number(data.interesPagado) : undefined,
          interesMoraPagado: data.interesMoraPagado != null ? Number(data.interesMoraPagado) : undefined,
          duracion: meses ? formatLoanTerm({
            plazoMeses: meses,
            cantidadCuotas: data.cantidadCuotas,
            frecuenciaPago: data.frecuenciaPago || data.frecuencia,
          }) : (data.duracion || ''),
          frecuencia: data.frecuenciaPago || data.frecuencia || 'SEMANAL',
          fechaInicio: data.fechaInicio || '',
          fechaPrimerCobro: data.fechaPrimerCobro || undefined,
          fechaProximoPago: proximoPagoDesdeCuotas || data.proximoPago || undefined,
          fechaVencimiento: data.fechaFin || data.fechaVencimiento || '',
          estado: data.estado || 'ACTIVO',
          tipoAmortizacion: (data.tipoAmortizacion || 'INTERES_SIMPLE') as 'INTERES_SIMPLE' | 'FRANCESA',
          tipoPrestamo: (typeof data.tipoPrestamo === 'string' ? data.tipoPrestamo : '').toUpperCase(),
          cuotaInicial: data.cuotaInicial != null ? amounts.cuotaInicial : undefined,
          precioVentaArticulo: data.precioVentaArticulo,
          totalPagado: data.totalPagado != null ? Number(data.totalPagado) : undefined,
          producto: typeof data.producto === 'string' ? data.producto : (data.producto?.nombre || undefined),
          productoCodigo: codigoDeProducto(data.producto),
          articuloHistorico: data.articuloHistorico ?? undefined,
          soloPruebaHistorica: data.soloPruebaHistorica,
          cargaHistoricaEn: data.cargaHistoricaEn ?? null,
          // Aqui se leia `serie`, que no existe en ningun sitio del backend (ni columna
          // ni mencion) y para la que tampoco habia formulario donde escribirla. La fila
          // que la pintaba se quito de `DetallePrestamo.tsx`.
          productoInfo: data.producto ? {
            marca: data.producto.marca ?? undefined,
            modelo: data.producto.modelo ?? undefined,
            categoria: data.producto.categoria
          } : undefined,
          garantia: data.garantia || '',
          notas: data.notas || '',
          fotos,
          cuotas: cuotasData.map((c) => ({
            id: c.id,
            numero: c.numeroCuota,
            fecha: c.fechaVencimiento,
            fechaVencimientoProrroga: c.fechaVencimientoProrroga ?? null,
            extensionId: c.extensionId,
            cargoProrroga: c.cargoProrroga,
            monto: c.monto,
            montoPagado: c.montoPagado != null ? Number(c.montoPagado) : undefined,
            montoCapital: c.montoCapital != null ? Number(c.montoCapital) : undefined,
            montoInteres: c.montoInteres != null ? Number(c.montoInteres) : undefined,
            montoInteresMora: c.montoInteresMora != null ? Number(c.montoInteresMora) : undefined,
            capitalPagado: c.capitalPagado != null ? Number(c.capitalPagado) : undefined,
            interesPagado: c.interesPagado != null ? Number(c.interesPagado) : undefined,
            interesMoraPagado: c.interesMoraPagado != null ? Number(c.interesMoraPagado) : undefined,
            excedenteEnviado: c.excedenteEnviado != null ? Number(c.excedenteEnviado) : undefined,
            excedentesEnviados: c.excedentesEnviados,
            excedenteRecibido: c.excedenteRecibido != null ? Number(c.excedenteRecibido) : undefined,
            excedentesRecibidos: c.excedentesRecibidos,
            estado: c.estado,
            fechaPago: c.fechaPago || undefined,
            estadoVisita: c.estadoVisita ?? null,
            notasVisita: c.notasVisita ?? null,
            fechaVisita: c.fechaVisita ?? null,
            rutaVisita: c.rutaVisita ?? null,
            cobradorVisita: c.cobradorVisita ?? null,
            registradoPorVisita: c.registradoPorVisita ?? null,
            // El flag del servidor distingue pago de caja de corrección
            // administrativa; sin él (respaldo offline) se conserva la
            // lectura conservadora por _count.
            tienePagoReal: c.tienePagoReal ?? (c._count?.detallesPago ?? 0) > 0,
            montoCobrosVigentes: c.montoCobrosVigentes,
          })),
        });
      } catch (err) {
        console.error('Error cargando detalle del préstamo:', err);
        // Fallback offline
        try {
          const offP = await offlineStore.getById<OfflinePrestamo>('prestamos', id);
          if (offP) {
            setCopiaLocal(true);
            const offCuotas = await offlineStore
              .getByIndex<OfflineCuota>('cuotas', 'by-prestamoId', id)
              .catch(() => []);
            setPrestamo({
              id: offP.id,
              clienteId: offP.clienteId || '',
              clienteNombre: offP.clienteNombre || offP.cliente || '',
              // Los tres estaban fijos en cadena vacia porque la copia local no los
              // guardaba. Ya los guarda: el documento y el telefono los mandaba
              // `GET /loans`, y la direccion se agrego a ese listado para esto.
              clienteDni: offP.clienteDni || '',
              clienteTelefono: offP.clienteTelefono || '',
              clienteDireccion: offP.clienteDireccion || '',
              // La copia offline guarda los dos nombres (`monto` y `montoPrestado`,
              // syncManager.ts:263-264), no `montoPrestamo`: ese era una lectura muerta.
              montoPrestamo: offP.monto || offP.montoPrestado || 0,
              montoTotal: offP.montoTotal || 0,
              saldoPendiente: offP.saldoPendiente || 0,
              tasaInteres: offP.tasaInteres || 0,
              interesTotal: offP.interesTotal,
              // `capitalPagado`, `interesPagado` y `tipoAmortizacion` NO estan en la copia
              // offline: el mapeo guarda otros campos. Se dejan sin valor en vez de
              // aparentar que se leen, que es lo que hacia el `any`.
              capitalPagado: undefined,
              interesPagado: undefined,
              duracion: offP.plazoMeses ? formatLoanTerm({
                plazoMeses: offP.plazoMeses,
                cantidadCuotas: offP.cantidadCuotas,
                frecuenciaPago: offP.frecuenciaPago,
              }) : '',
              frecuencia: offP.frecuenciaPago || 'mensual',
              fechaInicio: offP.fechaInicio || '',
              fechaVencimiento: offP.fechaFin || '',
              estado: offP.estado || 'ACTIVO',
              tipoAmortizacion: 'INTERES_SIMPLE',
              tipoPrestamo: offP.tipoPrestamo,
              producto: offP.producto,
              cuotaInicial: offP.cuotaInicial,
              precioVentaArticulo: offP.precioVentaArticulo,
              totalPagado: offP.montoPagado,
              garantia: '',
              fotos: [],
              cuotas: offCuotas.map((c) => ({
                numero: c.numeroCuota,
                fecha: c.fechaVencimiento,
                monto: c.monto,
                montoCapital: c.montoCapital,
                montoInteres: c.montoInteres,
                estado: c.estado,
                fechaPago: c.fechaPago || undefined,
              })),
            });
          } else {
            setPrestamo(null);
          }
        } catch {
          setPrestamo(null);
        }
      } finally {
        setLoading(false);
      }
    };

    fetchPrestamo();
  }, [id, includeArchived, revision]);

  if (!mounted) return null;

  const showContractButton =
    !loading &&
    !!prestamo &&
    String(prestamo.tipoPrestamo || '').toUpperCase() === 'ARTICULO';

  return createPortal(
    <>
    {/* La capa sale de la pila de modales abiertos, no de un numero escrito
       aqui: este modal abre el del cliente al pulsar su nombre, y antes se
       habia quedado con `z-[2147483620]` —la capa de los TOOLTIPS—, por
       encima de el. El del cliente salia por detras y, como este cierra al
       tocar su fondo, el clic para cerrar el de arriba cerraba este y se
       iban los dos. */}
    <div
      style={{ zIndex: capa }}
      className="fixed inset-0 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleClose}
    >
      {/* Backdrop */}
      <div className={`fixed inset-0 bg-slate-900/50 md:backdrop-blur-sm transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'}`} />

      {/* Centered modal panel */}
      <div
        ref={contenedorRef}
        {...propsDialogo}
        aria-label="Detalle del crédito"
        className={`relative w-full bg-white shadow-2xl flex flex-col transition-all duration-200 ease-out h-[100dvh] sm:h-auto sm:max-h-[92vh] rounded-none sm:rounded-2xl sm:max-w-7xl ${visible ? 'opacity-100 scale-100' : 'opacity-0 scale-95'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3 sm:px-6">
          <h2 className="mr-auto font-bold text-slate-900">Detalle del crédito</h2>
          {/* La edición administrativa aplica a cualquier tipo de crédito
              (el botón se auto-oculta por rol dentro de
              BotonEditarDesdeExpediente); antes solo se ofrecía en ARTICULO. */}
          {!includeArchived && !copiaLocal && (
            <BotonEditarDesdeExpediente
              id={id}
              texto="Editar crédito"
              alGuardar={() => {
                setRevision(actual => actual + 1);
                onUpdated?.();
              }}
            />
          )}
          {puedeCobrarEnOficina(rol) && !includeArchived && !copiaLocal && prestamo?.clienteId && (
            <button
              type="button"
              onClick={() => void abrirRegistroPago()}
              disabled={cargandoClienteCobro}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {cargandoClienteCobro ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Registrar pago
            </button>
          )}
        {showContractButton && (
          <button
            onClick={handleDownloadContract}
            disabled={downloadingContract}
            aria-label="Descargar contrato"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-blue-100 bg-blue-50 px-3 text-sm font-semibold text-blue-800 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {downloadingContract ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileText className="h-4 w-4" />
            )}
            <span>Contrato</span>
          </button>
        )}

        <BotonCerrarModal onClose={handleClose} />
        </header>

        {/* Scrollable content */}
        <div className="min-h-0 flex-1 overflow-y-auto sm:rounded-b-2xl">
          {loading ? (
            <div className="space-y-6 p-1" aria-busy="true">
              <span className="sr-only">Cargando detalle del crédito…</span>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Skeleton className="h-20 rounded-2xl" />
                <Skeleton className="h-20 rounded-2xl" />
                <Skeleton className="h-20 rounded-2xl" />
              </div>
              <SkeletonTexto lineas={3} />
              <SkeletonTabla filas={6} columnas={5} />
            </div>
          ) : prestamo ? (
            <DetallePrestamo
              prestamo={prestamo}
              onCorregirCuota={
                includeArchived
                  ? undefined
                  : () => setRevision(actual => actual + 1)
              }
              onReprogramarCuota={
                puedeReprogramarOficina && !includeArchived
                  ? (cuota) => setReprogramarCuota(cuota)
                  : undefined
              }
            />
          ) : (
            <div className="flex items-center justify-center min-h-[50vh]">
              <p className="text-slate-500 font-medium">No se encontró información del crédito.</p>
            </div>
          )}
        </div>
      </div>
    </div>
    {/* Los modales anidados viven FUERA del wrapper con onClick de cierre:
        aunque se portalan a document.body, los eventos de React burbujean
        por el árbol de componentes — dentro del wrapper, cualquier clic en
        la edición o en el registro de pago cerraba todo el expediente. */}
    {clienteCobro && (
      <PagoOficinaModal
        key={clienteCobro.id}
        cliente={clienteCobro}
        onClose={() => setClienteCobro(null)}
        onRegistrado={() => {
          setRevision(actual => actual + 1);
          onUpdated?.();
        }}
      />
    )}
    {editando && (
      <EditarPrestamoModal
        id={id}
        onClose={() => setEditando(false)}
        onSuccess={() => {
          setEditando(false);
          setRevision(actual => actual + 1);
          onUpdated?.();
        }}
      />
    )}
    {reprogramarCuota && prestamo && (
      <ReprogramarModal
        oficina={{
          cliente: prestamo.clienteNombre,
          periodo: mapFrecuenciaToPeriodo(prestamo.frecuencia),
          cuotaId: reprogramarCuota.id,
        }}
        onClose={() => setReprogramarCuota(null)}
        onConfirm={async (fecha, motivo) => {
          try {
            await prestamosService.solicitarReprogramacionCuota({
              prestamoId: prestamo.id,
              cuotaId: reprogramarCuota.id,
              nuevaFecha: fecha,
              motivo,
            });
            setReprogramarCuota(null);
            setRevision(actual => actual + 1);
            onUpdated?.();
            toast.success(`Cuota ${reprogramarCuota.numero} reprogramada al ${fecha}`);
          } catch (error) {
            toast.error(mensajeDeError(error, 'No se pudo reprogramar la cuota.', { operacionFinanciera: true }));
          }
        }}
      />
    )}
    </>,
    document.body
  );
}

