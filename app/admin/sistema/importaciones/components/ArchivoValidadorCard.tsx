import { ProgresoSubida, type AlSubir } from '@/components/ui/ProgresoSubida';
import React, { useRef, useState, ChangeEvent, DragEvent } from 'react';
import { UploadCloud, CheckCircle2, FileSpreadsheet, XCircle } from 'lucide-react';
import { toast } from 'sonner';

import Tooltip from '@/components/ui/Tooltip'

interface ArchivoValidadorCardProps {
  title: string;
  subtitle: string;
  maxSizeMB: number;
  loading: boolean;
  onValidate: (file: File, progreso: AlSubir) => Promise<boolean>;
  /**
   * Avisa a quien lo usa de que el archivo cambió (o se quitó, con `null`) para
   * que descarte la validación anterior. Sin esto, cambiar el archivo dejaba en
   * pantalla el resultado del archivo viejo, y se podía confirmar con datos que
   * ya no eran los del Excel elegido.
   */
  onFileChange?: (file: File | null) => void;
  icon?: React.ReactNode;
  surface?: 'card' | 'plain';
}

export const ArchivoValidadorCard: React.FC<ArchivoValidadorCardProps> = ({
  title,
  subtitle,
  maxSizeMB,
  loading,
  onValidate,
  onFileChange,
  icon = <CheckCircle2 className="h-6 w-6" />,
  surface = 'card',
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [progreso, setProgreso] = useState<Parameters<AlSubir>[0] | null>(null);
  const [estado, setEstado] = useState<'listo' | 'subiendo' | 'subido' | 'fallido'>('listo');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const clearSelectedFile = () => {
    setSelectedFile(null);
    onFileChange?.(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const formatFileSize = (size: number) => {
    if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    if (size >= 1024) return `${Math.round(size / 1024)} KB`;
    return `${size} B`;
  };

  const validateAndSetFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('Solo se permiten archivos .xlsx generados desde la plantilla oficial.');
      clearSelectedFile();
      return;
    }

    if (file.size > maxSizeMB * 1024 * 1024) {
      toast.error(`El archivo excede el límite de ${maxSizeMB}MB.`);
      clearSelectedFile();
      return;
    }

    setEstado('listo');
    setSelectedFile(file);
    onFileChange?.(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) validateAndSetFile(file);
    // Permitir volver a elegir el mismo archivo (algunos navegadores no disparan
    // `change` si el valor no cambia).
    e.target.value = '';
  };

  const handleDrag = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (loading) return;
    if (e.type === 'dragleave' && e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    setIsDragging(e.type === 'dragenter' || e.type === 'dragover');
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (loading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) validateAndSetFile(file);
  };

  const handleValidateClick = async () => {
    if (!selectedFile) {
      toast.error('Selecciona un archivo primero.');
      return;
    }
    setProgreso(null);
    setEstado('subiendo');
    const ok = await onValidate(selectedFile, setProgreso);
    setEstado(ok ? 'subido' : 'fallido');
  };

  return (
    <section className={`group transition-all duration-300 ${
      surface === 'card'
        ? 'bg-white p-6 rounded-2xl border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)]'
        : ''
    }`}>
      <div className="flex items-center gap-4 mb-6">
        <div className="p-3 bg-blue-50 text-blue-600 rounded-xl group-hover:scale-110 transition-transform duration-300">
          {icon}
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500 mt-1 font-medium">{subtitle}</p>
        </div>
      </div>

      <div className="space-y-4">
        <label
          onDragEnter={handleDrag}
          onDragOver={handleDrag}
          onDragLeave={handleDrag}
          onDrop={handleDrop}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-[border-color,background-color,scale] duration-150 motion-reduce:transition-none ${
            isDragging
              ? 'border-blue-500 bg-blue-50 shadow-inner motion-safe:scale-[1.015] motion-safe:[transition-delay:0ms,0ms,100ms]'
              : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 hover:bg-slate-50'
          } ${loading ? 'pointer-events-none opacity-70' : ''}`}
        >
          <UploadCloud className={`mb-2 h-9 w-9 transition-colors ${isDragging ? 'text-blue-500' : 'text-slate-400'}`} />
          <p className="text-sm font-bold text-slate-700">
            {isDragging ? 'Suelta el archivo aquí' : 'Arrastra el Excel aquí'}
          </p>
          <p className="mt-1 text-xs font-medium text-slate-500">
            o haz clic para seleccionar un archivo .xlsx
          </p>
          <input
            type="file"
            accept=".xlsx"
            disabled={loading}
            ref={fileInputRef}
            onChange={handleFileChange}
            className="sr-only"
          />
        </label>

        {selectedFile && (
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-white text-emerald-600 shadow-sm">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-slate-900">{selectedFile.name}</p>
              <p className="text-xs font-medium text-emerald-700">
                {formatFileSize(selectedFile.size)} · límite {maxSizeMB} MB
              </p>
            </div>
            <Tooltip texto="Quitar archivo">
              <button aria-label="Quitar archivo"
                type="button"
                onClick={clearSelectedFile}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold text-slate-500 transition-colors hover:bg-white hover:text-slate-700 disabled:opacity-50"
              >
                <XCircle className="h-4 w-4" />
                <span>Quitar</span>
              </button>
            </Tooltip>
          </div>
        )}

        {selectedFile && estado === 'subiendo' && (
          <ProgresoSubida evento={progreso} procesando="Archivo recibido. Validando el contenido…" />
        )}
        {selectedFile && estado === 'subido' && (
          <p role="status" className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
            <CheckCircle2 className="size-5" /> Archivo subido correctamente
          </p>
        )}
        {selectedFile && estado === 'fallido' && (
          <p role="alert" className="text-sm font-medium text-rose-700">
            No se pudo validar. Reintenta o selecciona otro archivo.
          </p>
        )}

        <button 
          type="button"
          onClick={handleValidateClick}
          disabled={!selectedFile || loading}
          className="w-full py-2.5 bg-accion text-white rounded-xl font-bold text-sm hover:bg-accion-fuerte transition-all shadow-lg shadow-accion/20 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? (
             <div className="w-4 h-4 rounded-full border-2 border-slate-300 border-t-white animate-spin"></div>
          ) : (
             <CheckCircle2 className="h-4 w-4" />
          )}
          {estado === 'subiendo' ? 'Validando…' : estado === 'fallido' ? 'Reintentar' : 'Validar archivo'}
        </button>
      </div>
    </section>
  );
};
