'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle, ChevronRight, Download, FileCheck2, FileSpreadsheet, FolderOpen, UploadCloud } from 'lucide-react';
import type { DecisionesHistoricas, ExpedienteHistorico, RevisionHistoricaResultado, ValidacionLibroIntegral } from '@/types/importaciones-historicas';
import { archivoDecisiones } from '@/types/importaciones-historicas';
import { RevisionHistorica } from './RevisionHistorica';
import { SimularAbonoHistorico } from './SimularAbonoHistorico';
import { ArchivoValidadorCard } from './ArchivoValidadorCard';
import ImpactoCajaPreview from './ImpactoCajaPreview';
import { TablaAvisosValidacion } from './ValidationResult';
import { Selector } from '@/components/ui/Selector';
import { importacionesService } from '@/services/importaciones-service';
import { mensajeDeError } from '@/lib/mensaje-de-error';
import { useModalDialog } from '@/hooks/use-modal-dialog';

/**
 * El camino normal de la importación: descargar la plantilla, llenarla,
 * arrastrarla aquí y confirmar.
 *
 * Antes esta pantalla pedía archivos por módulo, un JSON de decisiones y un
 * «modo», y el libro integral se subía por un input pelado aparte. Ahora hay una
 * sola zona de arrastre para el libro integral. Lo técnico —expedientes
 * guardados, revisión caso a caso, simulación de abonos— sigue existiendo, pero
 * dentro de «Herramientas técnicas», sin estorbar el camino de quien solo quiere
 * cargar.
 *
 * La detección de qué trae el libro y los guardas de permiso/entorno viven en el
 * servidor: aquí no se inventa atomicidad ni se eleva a nadie de rol.
 */
export function PreparacionHistoricaCard({ alConfirmar }: { alConfirmar: () => void }) {
  const [procesando, setProcesando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [progresoConfirmacion, setProgresoConfirmacion] = useState<number | null>(null);
  const confirmandoPrevioRef = useRef(false);

  useEffect(() => {
    if (confirmando) {
      confirmandoPrevioRef.current = true;
      setProgresoConfirmacion((actual) => (actual === null || actual === 100 ? 8 : actual));
      const timer = setInterval(() => {
        setProgresoConfirmacion((actual) => {
          const base = actual ?? 8;
          if (base >= 94) return 94;
          const incremento = Math.max(1, Math.round((94 - base) * 0.12));
          return Math.min(94, base + incremento);
        });
      }, 250);
      return () => clearInterval(timer);
    }

    if (confirmandoPrevioRef.current) {
      confirmandoPrevioRef.current = false;
      setProgresoConfirmacion(100);
      const resetTimer = setTimeout(() => setProgresoConfirmacion(null), 500);
      return () => clearTimeout(resetTimer);
    }
  }, [confirmando]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState<RevisionHistoricaResultado | null>(null);
  const [cargaOperativa, setCargaOperativa] = useState<{
    archivo: File;
    vista: Extract<ValidacionLibroIntegral, { operativa: unknown }>['operativa'];
  } | null>(null);
  const [evidencia, setEvidencia] = useState('');
  const [confirmada, setConfirmada] = useState(false);
  const [modalAbierto, setModalAbierto] = useState(false);
  const cerrarModal = () => { if (!procesando) setModalAbierto(false); };
  const { contenedorRef, propsDialogo } = useModalDialog({ abierto: modalAbierto, onClose: cerrarModal });

  // Herramientas técnicas (no obligatorias para cargar).
  const [expedientes, setExpedientes] = useState<ExpedienteHistorico[] | null>(null);
  const [seleccionExpediente, setSeleccionExpediente] = useState('');
  const [revisionTecnica, setRevisionTecnica] = useState<RevisionHistoricaResultado | null>(null);
  const [borradorTecnico, setBorradorTecnico] = useState<DecisionesHistoricas | null>(null);

  const limpiarRevision = () => {
    setRevision(null);
    setCargaOperativa(null);
    setError('');
    setEvidencia('');
    setConfirmada(false);
    setModalAbierto(false);
  };

  /**
   * Al elegir (o quitar) un archivo se descarta la validación anterior. No se
   * valida aquí: eso lo hace el botón «Validar archivo», para no arrancar dos
   * veces la misma lectura ni procesar un archivo por accidente al soltarlo.
   */
  const manejarCambioArchivo = () => {
    limpiarRevision();
  };

  const validarLibro = async (archivo: File) => {
    setError('');
    setProcesando(true);
    try {
      const resultado = await importacionesService.validarLibroIntegral(archivo);
      if ('operativa' in resultado) {
        setCargaOperativa({ archivo, vista: resultado.operativa });
        setRevision(null);
      } else {
        setCargaOperativa(null);
        setRevision(resultado);
      }
      setConfirmada(false);
      setModalAbierto(true);
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo leer el libro. Revisa que sea la plantilla oficial ya llena.'));
    } finally {
      setProcesando(false);
    }
  };

  const abrirExpedientes = async () => {
    setError('');
    setProcesando(true);
    try {
      setExpedientes(await importacionesService.listarExpedientesHistoricos());
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudieron cargar los expedientes.'));
    } finally {
      setProcesando(false);
    }
  };

  const abrirExpedienteTecnico = async (id: string) => {
    setError('');
    setProcesando(true);
    try {
      const resultado = await importacionesService.abrirExpedienteHistorico(id);
      setRevisionTecnica(resultado);
      setBorradorTecnico(resultado.decisiones);
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo abrir el expediente.'));
    } finally {
      setProcesando(false);
    }
  };

  const descargarConsolidadoTecnico = async (id: string) => {
    setError('');
    setProcesando(true);
    try {
      await importacionesService.descargarExpedienteHistorico(id);
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo descargar el expediente.'));
    } finally {
      setProcesando(false);
    }
  };

  const confirmar = async () => {
    const seleccion = revision?.vistaIntegral?.seleccion;
    if (procesando) return;
    setError('');
    setProcesando(true);
    setConfirmando(true);
    try {
      if (cargaOperativa?.vista.confirmable) {
        await importacionesService.confirmarLibroOperativo(cargaOperativa.archivo);
      } else if (revision && seleccion && evidencia.trim().length >= 5) {
        await importacionesService.confirmarIntegralDePrueba(
          revision.expediente.id, revision.expediente.revision, seleccion, evidencia.trim(),
        );
      } else return;
      setConfirmada(true);
      setModalAbierto(false);
      alConfirmar();
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo confirmar la carga.'));
    } finally {
      setConfirmando(false);
      setProcesando(false);
    }
  };

  const vista = cargaOperativa?.vista ?? revision?.vistaIntegral;
  const impacto = cargaOperativa?.vista.impactoCaja;
  const hayErrores = (vista?.totalErrores ?? 0) > 0;
  const puedeConfirmar = cargaOperativa?.vista.confirmable ??
    (Boolean(revision?.vistaIntegral?.seleccion) && Boolean(vista?.cuadre) && !hayErrores && vista?.filasPorResolver === 0);

  const modal = modalAbierto && (revision || cargaOperativa) && typeof document !== 'undefined' ? createPortal(
    <div
      className="fixed inset-0 capa-modal flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm animate-in fade-in duration-200 motion-reduce:animate-none"
      onClick={cerrarModal}
    >
      <div
        ref={contenedorRef}
        {...propsDialogo}
        aria-labelledby="titulo-importacion-integral"
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-200"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-600">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <h2 id="titulo-importacion-integral" className="truncate font-bold text-lg text-slate-900">
              Resultado de Validación · Libro integral
            </h2>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={cerrarModal}
            disabled={procesando}
            className="rounded-lg px-2 py-1 text-xl leading-none text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 transition-colors disabled:opacity-50"
          >
            &times;
          </button>
        </div>

        <div className="overflow-y-auto p-6 space-y-6">
          {vista ? (
            <>
              {/* Resumen Global */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {([
                  ['Artículos', vista.conteos.inventario],
                  ['Clientes', vista.conteos.clientes],
                  ['Créd. dinero', vista.conteos.dinero],
                  ['Créd. artículo', vista.conteos.articulos],
                ] as const).map(([nombre, total]) => (
                  <div key={nombre} className="bg-slate-50 rounded-xl p-4 border border-slate-100 flex flex-col items-center justify-center text-center">
                    <span className="text-3xl font-black text-slate-700 tabular-nums">{total}</span>
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider mt-1">{nombre}</span>
                  </div>
                ))}
                <div className="bg-red-50 rounded-xl p-4 border border-red-100 flex flex-col items-center justify-center text-center">
                  <span className="text-3xl font-black text-red-600 tabular-nums">{vista.totalErrores}</span>
                  <span className="text-xs font-bold text-red-600 uppercase tracking-wider mt-1">Con Error</span>
                </div>
                <div className="bg-yellow-50 rounded-xl p-4 border border-yellow-100 flex flex-col items-center justify-center text-center">
                  <span className="text-3xl font-black text-yellow-600 tabular-nums">{vista.totalAdvertencias}</span>
                  <span className="text-xs font-bold text-yellow-600 uppercase tracking-wider mt-1">Advertencias</span>
                </div>
              </div>

              {!cargaOperativa && vista.filasPorResolver > 0 && (
                <p className="text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                  Quedan {vista.filasPorResolver} filas por resolver en revisión histórica.
                </p>
              )}

              {/* Qué le va a pasar a la caja y al inventario al confirmar */}
              {impacto && <ImpactoCajaPreview impacto={impacto} articulosIniciales={vista.conteos.inventario} />}

              {!vista.cuadre && (
                <p role="alert" className="rounded-xl border border-amber-100 bg-amber-50 p-4 text-sm font-medium text-amber-800">
                  Lo que se leyó del libro y lo que se validó no coinciden en número de filas. No se puede confirmar así.
                </p>
              )}

              {hayErrores ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 flex items-start gap-3">
                  <AlertCircle className="h-5 w-5 shrink-0 text-red-500 mt-0.5" />
                  <div className="text-sm text-red-800">
                    <p className="font-bold">Se encontraron {vista.totalErrores} error(es) en el archivo</p>
                    <p className="mt-0.5 text-red-700">Corrige los errores detallados abajo y vuelve a subir el archivo. Con errores no se habilita la confirmación.</p>
                  </div>
                </div>
              ) : puedeConfirmar ? (
                vista.totalAdvertencias === 0 ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 flex flex-col items-center justify-center text-center">
                    <CheckCircle className="h-10 w-10 text-emerald-500 mb-3" />
                    <h4 className="text-lg font-bold text-emerald-800">¡Archivo Válido!</h4>
                    <p className="text-emerald-600 text-sm mt-1 font-medium">
                      {cargaOperativa
                        ? 'No se encontraron errores ni advertencias. Al confirmar se aplican los cambios del archivo.'
                        : 'Los créditos históricos quedarán en borrador, sin cobranza.'}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <p className="text-sm font-bold text-emerald-900">Listo para confirmar</p>
                    <p className="text-sm font-medium text-emerald-700">
                      {cargaOperativa
                        ? 'No hay errores bloqueantes, pero revisa las advertencias antes de confirmar.'
                        : 'Los créditos históricos quedarán en borrador, sin cobranza.'}
                    </p>
                  </div>
                )
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium text-slate-700">
                  El libro quedó validado, pero este entorno no habilita la carga de prueba (requiere Super Administrador
                  y un entorno aislado).
                </div>
              )}

              {/* Tablas paginadas con todos los errores y advertencias */}
              <TablaAvisosValidacion tipo="error" avisos={vista.errores} total={vista.totalErrores} />
              <TablaAvisosValidacion tipo="advertencia" avisos={vista.advertencias} total={vista.totalAdvertencias} />
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium text-slate-700">
              El libro se registró para revisión. Resuelve los casos pendientes y vuelve a validar antes de confirmar.
            </div>
          )}

          {error && <p role="alert" className="text-sm font-medium text-rose-700">{error}</p>}

          {progresoConfirmacion !== null && (
            <div className="space-y-1.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-slate-700">
                  {progresoConfirmacion < 20
                    ? 'Enviando datos para confirmación…'
                    : progresoConfirmacion < 50
                      ? 'Registrando inventario inicial…'
                      : progresoConfirmacion < 80
                        ? 'Guardando clientes, créditos y cuotas…'
                        : progresoConfirmacion < 100
                          ? 'Finalizando transacción…'
                          : '¡Carga confirmada!'}
                </span>
                <span className="tabular-nums text-teal-700">{progresoConfirmacion}%</span>
              </div>
              <div
                role="progressbar"
                aria-label="Progreso de confirmación"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progresoConfirmacion}
                className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ease-out ${
                    progresoConfirmacion === 100 ? 'bg-emerald-500' : 'bg-teal-700'
                  }`}
                  style={{ width: `${progresoConfirmacion}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          {puedeConfirmar && (
            <>
              {!cargaOperativa && <label className="grid min-w-0 flex-1 gap-1 text-sm font-semibold text-slate-700">
                Evidencia de autorización de prueba
                <input
                  type="text"
                  value={evidencia}
                  maxLength={500}
                  onChange={(e) => setEvidencia(e.target.value)}
                  className="min-h-10 min-w-0 rounded-md border border-slate-300 bg-white px-3 font-normal"
                />
              </label>}
              <button
                type="button"
                onClick={() => void confirmar()}
                disabled={procesando || (!cargaOperativa && evidencia.trim().length < 5)}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-teal-800 px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                {!procesando && <FileCheck2 size={16} aria-hidden="true" />}
                {procesando ? `Confirmando… ${progresoConfirmacion ?? 0}%` : 'Confirmar carga'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={cerrarModal}
            disabled={procesando}
            className="min-h-10 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body,
  ) : null;

  return (
    <section aria-labelledby="importacion-integral" className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="importacion-integral" className="flex items-center gap-2 text-base font-bold text-slate-900">
          <FileCheck2 size={18} className="text-teal-700" aria-hidden="true" />
          Importación integral
        </h2>
      </div>

      <ArchivoValidadorCard
        title="Sube tu libro integral"
        subtitle="La plantilla oficial, ya llena"
        maxSizeMB={8}
        loading={procesando}
        onValidate={validarLibro}
        onFileChange={manejarCambioArchivo}
        icon={<UploadCloud className="h-6 w-6" />}
        surface="plain"
      />

      {error && !modalAbierto && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      {confirmada && (
        <p role="status" className="mt-3 rounded-xl border border-teal-100 bg-teal-50 p-4 text-sm font-semibold text-teal-800">
          {cargaOperativa ? 'Importación confirmada.' : 'Carga de prueba confirmada. No se habilitó la cobranza histórica.'}
        </p>
      )}

      {(revision || cargaOperativa) && !confirmada && !modalAbierto && (
        <button type="button" className="mt-4 text-sm font-semibold text-teal-800 underline" onClick={() => setModalAbierto(true)}>
          Ver resultado de validación
        </button>
      )}

      {/* Las herramientas técnicas ya no son pasos obligatorios: viven aquí,
          plegadas, para no interrumpir el camino de cargar. */}
      <details className="group mt-4 border-t border-slate-100 pt-4">
        <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
          <ChevronRight aria-hidden="true" size={16} className="transition-transform group-open:rotate-90" />
          Herramientas técnicas
        </summary>
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <button
              type="button"
              disabled={procesando}
              onClick={() => void abrirExpedientes()}
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold"
            >
              <FolderOpen size={16} aria-hidden="true" /> Expedientes guardados
            </button>
            {expedientes && (expedientes.length ? (
              <>
                <div className="grid w-full min-w-0 grid-cols-1 gap-1 text-sm sm:max-w-80">
                  <span>Expediente</span>
                  <Selector
                    etiqueta="Expediente"
                    value={seleccionExpediente}
                    onChange={setSeleccionExpediente}
                    disabled={procesando}
                    opciones={expedientes.map(e => ({
                      value: e.id,
                      label: `${e.huellaCartera.slice(0, 10)} · Revisión ${e.revision} · ${new Date(e.actualizadoEn).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })}`,
                    }))}
                  />
                </div>
                <button
                  type="button"
                  disabled={procesando || !seleccionExpediente}
                  onClick={() => void abrirExpedienteTecnico(seleccionExpediente)}
                  className="min-h-10 rounded-md bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Abrir expediente
                </button>
                <button
                  type="button"
                  disabled={procesando || !seleccionExpediente}
                  onClick={() => void descargarConsolidadoTecnico(seleccionExpediente)}
                  className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50"
                >
                  <Download size={16} aria-hidden="true" /> Descargar expediente
                </button>
              </>
            ) : <p className="text-sm text-slate-600">No hay expedientes guardados.</p>)}
          </div>

          {revisionTecnica && borradorTecnico && (
            <>
              <p className="text-sm text-slate-600">
                Expediente {revisionTecnica.expediente.huellaCartera.slice(0, 10)} · Revisión {revisionTecnica.expediente.revision}
              </p>
              <RevisionHistorica
                key={revisionTecnica.expediente.id}
                resultado={revisionTecnica}
                decisiones={borradorTecnico}
                cambiar={setBorradorTecnico}
                ocupado={procesando || revisionTecnica.expediente.estado !== 'EN_REVISION'}
                guardar={() => void (async () => {
                  try {
                    const r = await importacionesService.guardarRevisionHistorica(
                      revisionTecnica.expediente.id, revisionTecnica.expediente.revision, borradorTecnico,
                    );
                    setRevisionTecnica(r);
                    setBorradorTecnico(r.decisiones);
                  } catch (e) {
                    setError(mensajeDeError(e, 'No se pudieron guardar las decisiones.'));
                  }
                })()}
              />
              {revisionTecnica.expediente.estado === 'IMPORTADO' && (
                <SimularAbonoHistorico key={revisionTecnica.expediente.id} expedienteId={revisionTecnica.expediente.id} />
              )}
              {revisionTecnica.decisiones.aprobadasEn && (
                <button
                  type="button"
                  className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700"
                  onClick={() => {
                    const url = URL.createObjectURL(archivoDecisiones(revisionTecnica.decisiones));
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = 'decisiones-historicas.json';
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  <Download size={16} aria-hidden="true" /> Descargar decisiones registradas
                </button>
              )}
            </>
          )}
        </div>
      </details>

      {modal}
    </section>
  );
}
