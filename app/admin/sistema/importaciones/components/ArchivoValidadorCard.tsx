import React, { useEffect, useRef, useState, ChangeEvent, DragEvent } from 'react';
import { UploadCloud, CheckCircle2, FileSpreadsheet, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import Tooltip from '@/components/ui/Tooltip'

interface ArchivoValidadorCardProps {
  title: string;
  subtitle: string;
  maxSizeMB: number;
  loading: boolean;
  onValidate: (file: File) => void;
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
  const [progreso, setProgreso] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadingPrevioRef = useRef(false);

  useEffect(() => {
    if (loading) {
      loadingPrevioRef.current = true;
      setProgreso((actual) => (actual === null || actual === 100 ? 6 : actual));
      const timer = setInterval(() => {
        setProgreso((actual) => {
          const base = actual ?? 6;
          if (base >= 92) return 92;
          const incremento = Math.max(1, Math.round((92 - base) * 0.14));
          return Math.min(92, base + incremento);
        });
      }, 220);
      return () => clearInterval(timer);
    }

    if (loadingPrevioRef.current) {
      loadingPrevioRef.current = false;
      setProgreso(100);
      const resetTimer = setTimeout(() => setProgreso(null), 500);
      return () => clearTimeout(resetTimer);
    }
  }, [loading]);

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

  const handleValidateClick = () => {
    if (!selectedFile) {
      toast.error('Selecciona un archivo primero.');
      return;
    }
    onValidate(selectedFile);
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
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-all ${
            isDragging
              ? 'border-blue-400 bg-blue-50 shadow-inner'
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
            ref={fileInputRef}
            onChange={handleFileChange}
            className="sr-only"
          />
        </label>

        {selectedFile && (
          <div className="flex items-center gap-3 rounded-xl border border-emerald-100 bg-emerald-50/70 p-3">
            <div className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-white text-emerald-600 shadow-sm">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-slate-900">{selectedFile.name}</p>
              <p className="text-xs font-medium text-emerald-700">
                {formatFileSize(selectedFile.size)} · listo para validar · límite {maxSizeMB} MB
              </p>
            </div>
            <Tooltip texto="Quitar archivo">
              <button aria-label="Quitar archivo"
                type="button"
                onClick={clearSelectedFile}
                disabled={loading}
                className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-white hover:text-slate-700 disabled:opacity-50"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </Tooltip>
          </div>
        )}

        {progreso !== null && (
          <div className="space-y-1.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-slate-700">
                {progreso < 25
                  ? 'Subiendo archivo…'
                  : progreso < 70
                    ? 'Leyendo hojas del libro…'
                    : progreso < 100
                      ? 'Validando registros y saldos…'
                      : '¡Validación completada!'}
              </span>
              <span className="tabular-nums text-blue-700">{progreso}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Progreso de validación"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progreso}
              className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ease-out ${
                  progreso === 100 ? 'bg-emerald-500' : 'bg-blue-600'
                }`}
                style={{ width: `${progreso}%` }}
              />
            </div>
          </div>
        )}

        <button 
          type="button"
          onClick={handleValidateClick}
          disabled={!selectedFile || loading}
          className="w-full py-2.5 bg-slate-900 text-white rounded-xl font-bold text-sm hover:bg-slate-800 transition-all shadow-lg shadow-slate-900/20 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? (
             <div className="w-4 h-4 rounded-full border-2 border-slate-300 border-t-white animate-spin"></div>
          ) : (
             <CheckCircle2 className="h-4 w-4" />
          )}
          {loading ? `Validando… ${progreso ?? 0}%` : 'Validar archivo'}
        </button>
      </div>
    </section>
  );
};
