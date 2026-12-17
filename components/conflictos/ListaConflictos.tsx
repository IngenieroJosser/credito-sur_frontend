"use client";

import { mensajeDeError } from '@/lib/mensaje-de-error';
import { useState, useEffect } from "react";
import { AlertTriangle, CheckCircle, XCircle, Eye, AlertCircle, RefreshCw, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import MenuAcciones from "@/components/ui/MenuAcciones";
import { apiRequest } from "@/lib/api/api";
import { toast } from "sonner";
import { SkeletonTabla } from '@/components/ui/Skeleton'
import Tooltip from '@/components/ui/Tooltip'

interface SyncConflict {
  id: string;
  entidad: string;
  operacion: string;
  estadoResolucion: "PENDIENTE" | "RESOLVIENDO" | "RESUELTO" | "DESCARTADO";
  errorMotivo: string;
  statusCode: number;
  creadoEn: string;
  /**
   * El cuerpo que el cobrador intento enviar. Es `unknown` de verdad: en la cola
   * conviven las operaciones de todos los modelos. Esta pantalla no lo interpreta, solo
   * lo vuelca con `JSON.stringify` y lo reenvia tal cual al resolver.
   */
  datos: unknown;
  creadoPor: { nombres: string; apellidos: string } | null;
}

export default function ListaConflictos() {
  const [conflictos, setConflictos] = useState<SyncConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedConflict, setSelectedConflict] = useState<SyncConflict | null>(null);

  const loadConflictos = async () => {
    try {
      setLoading(true);
      const res = await apiRequest<SyncConflict[]>("GET", "/sync-conflicts");
      setConflictos(res);
    } catch (error) {
      console.error("Error cargando conflictos", error);
      toast.error(mensajeDeError(error, "Error vinculando con el servidor de conflictos"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConflictos();
  }, []);

  const handleResolver = async (id: string, accion: "RESOLVER" | "DESCARTAR") => {
    try {
      const toastId = toast.loading(accion === "RESOLVER" ? "Reprocesando petición..." : "Descartando registro...");
      await apiRequest("PATCH", `/sync-conflicts/${id}/resolve`, { accion });
      toast.success(`Conflicto ${accion === "RESOLVER" ? "resuelto y reprocesado" : "descartado"} exitosamente`, { id: toastId });
      setSelectedConflict(null);
      loadConflictos();
    } catch (error) {
      toast.error(mensajeDeError(error, "Hubo un error al aplicar la acción"));
    }
  };

  const getMethodColor = (method: string) => {
    switch(method) {
      case "POST": return "bg-green-100 text-green-700 border-green-200";
      case "PUT":
      case "PATCH": return "bg-blue-100 text-blue-700 border-blue-200";
      case "DELETE": return "bg-red-100 text-red-700 border-red-200";
      default: return "bg-slate-100 text-slate-700 border-slate-200";
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
      <div className="p-4 md:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base md:text-lg font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-500" />
            Conflictos en Servidor
          </h2>
          <p className="text-xs font-medium text-slate-500 max-w-xl mt-1">
            Gestión centralizada de pagos fallidos y conflictos operacionales estancados en el servidor.
          </p>
        </div>
        <button
          onClick={loadConflictos}
          disabled={loading}
          aria-busy={loading}
          className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition-colors text-sm disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Actualizar
        </button>
      </div>

      <div className="bg-white">
        {loading ? (
          <div className="p-4" aria-busy="true">
            <span className="sr-only">Cargando conflictos…</span>
            <SkeletonTabla filas={4} columnas={4} />
          </div>
        ) : conflictos.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center">
            <div className="w-16 h-16 rounded-full bg-green-50 flex items-center justify-center mb-4">
              <CheckCircle className="w-8 h-8 text-green-500" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">No hay conflictos pendientes</h3>
            <p className="text-slate-500 mt-1">Todos los dispositivos están sincronizados correctamente.</p>
          </div>
        ) : (
          <div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase text-xs">
                <tr>
                  <th className="px-6 py-4">Fecha / Hora</th>
                  <th className="px-6 py-4">Cobrador</th>
                  <th className="px-6 py-4">Operación</th>
                  <th className="px-6 py-4">Entidad</th>
                  <th className="px-6 py-4">Error / Conflicto</th>
                  <th className="px-6 py-4">Estado</th>
                  <th className="px-6 py-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {conflictos.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="px-6 py-4 text-slate-700">
                      {new Date(c.creadoEn).toLocaleString("es-CO")}
                    </td>
                    <td className="px-6 py-4">
                      {c.creadoPor ? `${c.creadoPor.nombres} ${c.creadoPor.apellidos}` : "Desconocido"}
                    </td>
                    <td className="px-6 py-4">
                      <span className={`px-2.5 py-1 rounded-md text-xs font-bold border ${getMethodColor(c.operacion)}`}>
                        {c.operacion}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-700 capitalize">
                      {c.entidad}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 max-w-xs truncate text-red-600">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <Tooltip texto={(c.errorMotivo) || ''}><span className="truncate">{c.errorMotivo}</span></Tooltip>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      {c.estadoResolucion === "PENDIENTE" && (
                        <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-amber-100 text-amber-700 border border-amber-200">
                          Pendiente
                        </span>
                      )}
                      {c.estadoResolucion === "RESOLVIENDO" && (
                        <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-blue-100 text-blue-700 border border-blue-200">
                          Resolviendo…
                        </span>
                      )}
                      {c.estadoResolucion === "RESUELTO" && (
                        <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-green-100 text-green-700 border border-green-200">
                          Resuelto
                        </span>
                      )}
                      {c.estadoResolucion === "DESCARTADO" && (
                        <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          Descartado
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <Tooltip texto="Ver detalles y resolver">
                        <button aria-label="Ver detalles y resolver"
                          onClick={() => setSelectedConflict(c)}
                          className="p-2 text-slate-400 hover:text-accion hover:bg-blue-50 rounded-lg transition-colors"
                        >
                          <Eye className="w-5 h-5" />
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Móvil: cada conflicto es una tarjeta; el detalle va en el menú */}
          <div className="md:hidden divide-y divide-slate-100">
            {conflictos.map((c) => (
              <TarjetaConflicto key={c.id} conflicto={c} getMethodColor={getMethodColor} onVer={() => setSelectedConflict(c)} />
            ))}
          </div>
          </div>
        )}
      </div>

      {/* Modal de Resolución */}
      {selectedConflict && (
        <div className="fixed inset-0 capa-modal bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200 motion-reduce:animate-none">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200 ease-out motion-reduce:animate-none">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-500" />
                Detalles del Conflicto
              </h2>
              <button aria-label="Cerrar"
                onClick={() => setSelectedConflict(null)}
                className="shrink-0 p-2 hover:bg-slate-100 rounded-xl transition-colors text-slate-400 hover:text-slate-600"
              >
                <XCircle className="w-6 h-6" />
              </button>
            </div>
            
            <div className="p-6 flex-1 overflow-y-auto space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Cobrador</p>
                  <p className="font-bold text-slate-900">
                    {selectedConflict.creadoPor ? `${selectedConflict.creadoPor.nombres} ${selectedConflict.creadoPor.apellidos}` : "Desconocido"}
                  </p>
                </div>
                <div className="bg-red-50 p-4 rounded-xl border border-red-100">
                  <p className="text-xs font-bold text-red-400 uppercase tracking-wider mb-1">Motivo del Fallo</p>
                  <p className="font-bold text-red-700 text-sm">
                    {selectedConflict.errorMotivo}
                  </p>
                </div>
              </div>

              <div>
                <h3 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
                  Payload (Datos atrapados)
                </h3>
                <div className="bg-slate-900 rounded-xl p-4 overflow-x-auto">
                  <pre className="text-xs font-mono text-emerald-400">
                    {JSON.stringify(selectedConflict.datos, null, 2)}
                  </pre>
                </div>
                <p className="text-xs text-slate-500 mt-2 font-medium bg-slate-50 p-3 rounded-lg border border-slate-100">
                  <span className="font-bold">Info:</span> Cuando presiones "Resolver y Aplicar", el sistema intentará forzar la aplicación de estos datos en el servidor, tal como el cobrador intentó hacerlo en la calle. Esto es seguro y evita que transcribas a mano.
                </p>
              </div>
            </div>

            <div className="p-6 border-t border-slate-100 bg-slate-50 flex justify-between items-center">
               <div className="text-sm font-bold text-slate-500">
                  {selectedConflict.estadoResolucion !== "PENDIENTE" && (
                     <span>Estado actual: <span className={selectedConflict.estadoResolucion === "RESUELTO" ? "text-green-700" : "text-slate-700"}>{selectedConflict.estadoResolucion}</span></span>
                  )}
               </div>
              {selectedConflict.estadoResolucion === "PENDIENTE" && (
                <div className="flex gap-3">
                  <button
                    onClick={() => handleResolver(selectedConflict.id, "DESCARTAR")}
                    className="px-5 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-50 hover:text-red-600 transition-colors"
                  >
                    Descartar Registro
                  </button>
                  <button
                    onClick={() => handleResolver(selectedConflict.id, "RESOLVER")}
                    className="px-5 py-2.5 bg-accion hover:bg-accion-fuerte text-white rounded-xl font-bold shadow-sm transition-colors flex items-center gap-2"
                  >
                    Resolver y Aplicar
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Tarjeta móvil de un conflicto de sincronización: entidad y operación con
 * color arriba, fecha y error siempre visibles, estado con badge, cobrador y
 * código HTTP al desplegar; la acción va en el menú de tres puntos.
 */
function TarjetaConflicto({
  conflicto: c, getMethodColor, onVer,
}: {
  conflicto: SyncConflict
  getMethodColor: (method: string) => string
  onVer: () => void
}) {
  const [abierta, setAbierta] = useState(false)
  return (
    <article className="px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold text-slate-900 capitalize truncate">{c.entidad}</div>
          <span className={cn("inline-flex items-center px-2 py-0.5 mt-1 rounded-md text-[10px] font-bold border", getMethodColor(c.operacion))}>
            {c.operacion}
          </span>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {c.estadoResolucion === "PENDIENTE" && (
            <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200">Pendiente</span>
          )}
          {c.estadoResolucion === "RESOLVIENDO" && (
            <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-blue-100 text-blue-700 border border-blue-200">Resolviendo…</span>
          )}
          {c.estadoResolucion === "RESUELTO" && (
            <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-green-100 text-green-700 border border-green-200">Resuelto</span>
          )}
          {c.estadoResolucion === "DESCARTADO" && (
            <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">Descartado</span>
          )}
          <MenuAcciones
            etiqueta="Acciones del conflicto"
            acciones={[{ etiqueta: "Ver detalles y resolver", icono: <Eye className="w-4 h-4" />, onClick: onVer }]}
          />
        </div>
      </div>

      <div className="mt-3 text-xs font-bold text-slate-700">{new Date(c.creadoEn).toLocaleString("es-CO")}</div>

      <div className="mt-1 flex items-center gap-2 text-xs text-red-600">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span className="truncate">{c.errorMotivo}</span>
      </div>

      <button
        type="button"
        onClick={() => setAbierta((v) => !v)}
        aria-expanded={abierta}
        className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-accion transition-colors min-h-[32px]"
      >
        {abierta ? "Ver menos" : "Ver más detalles"}
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", abierta && "rotate-180")} />
      </button>

      {abierta && (
        <div className="mt-2 space-y-2 border-t border-slate-100 pt-3 text-sm">
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Cobrador</span>
            <span className="font-bold text-slate-700 text-right">
              {c.creadoPor ? `${c.creadoPor.nombres} ${c.creadoPor.apellidos}` : "Desconocido"}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Código HTTP</span>
            <span className="font-bold text-slate-700 tabular-nums">{c.statusCode}</span>
          </div>
        </div>
      )}
    </article>
  );
}
