import { formatFechaBogota } from '@/lib/format-date'
import React, { useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle, ChevronLeft, ChevronRight, FileSpreadsheet, Table2 } from 'lucide-react';
import { ResultadoValidacion } from '@/types/importaciones';
import { formatCurrency } from '@/lib/utils';
import ImpactoCajaPreview from './ImpactoCajaPreview';
import Tooltip from '@/components/ui/Tooltip'

interface ValidationResultProps {
  resultado: ResultadoValidacion;
  onClose: () => void;
}

// Una fecha viaja como ISO (2026-08-07T00:00:00.000Z). Se lee día/mes/año
// directo del texto para no correr un día por la zona horaria.
const ISO_FECHA = /^(\d{4})-(\d{2})-(\d{2})T/;

const formatValor = (valor: unknown, esMoneda = false): string => {
  if (valor === null || valor === undefined || valor === '') return '-';
  if (valor instanceof Date) return formatFechaBogota(valor);
  if (typeof valor === 'string') {
    const m = ISO_FECHA.exec(valor);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return valor;
  }
  if (esMoneda && typeof valor === 'number') return formatCurrency(valor);
  if (typeof valor === 'object') return JSON.stringify(valor);
  return String(valor);
};

// Los mensajes traen la clave técnica de la columna (fecha_ultimo_pago). Aquí se
// muestra con el nombre que la persona ve en la plantilla, sin guiones bajos.
const CAMPO_LABELS: Record<string, string> = {
  cc: 'Cédula',
  cc_cliente: 'Cédula del cliente',
  dni: 'Cédula',
  numero_prestamo: 'Número de préstamo',
  codigo_importacion_credito: 'Código de importación (crédito)',
  codigo_importacion_cliente: 'Código de importación (cliente)',
  fecha_credito: 'Fecha del crédito',
  fecha_primer_cobro: 'Fecha del primer cobro',
  fecha_ultimo_pago: 'Fecha del último pago',
  descontar_dinero_de_caja: 'Descontar dinero de caja',
  total_abonado: 'Total abonado',
  precio_total_pactado: 'Precio total pactado',
  saldo_informado: 'Saldo informado por cartera',
  abono_adicional: 'Abono adicional',
  cuotas_pagadas: 'Cuotas pagadas',
  cantidad_cuotas: 'Cantidad de cuotas',
  cuota_inicial: 'Cuota inicial',
  tipo_carga: 'Tipo de carga',
  tipo_credito: 'Tipo de crédito',
  tipo_prestamo: 'Tipo de préstamo',
  tipo_amortizacion: 'Tipo de amortización',
  tasa_interes: 'Tasa de interés',
  tasa_interes_mora: 'Tasa de interés por mora',
  plazo_meses: 'Plazo (meses)',
  frecuencia_pago: 'Frecuencia de pago',
  nivel_riesgo: 'Nivel de riesgo',
  ruta_codigo: 'Código de ruta',
  producto_codigo: 'Código de producto',
  codigo_producto: 'Código de producto',
  precio_contado: 'Precio de contado',
  stock_minimo: 'Stock mínimo',
  opciones_plazo: 'Opciones de plazo',
};

const humanizarCampo = (campo: string): string => {
  if (!campo) return '-';
  if (CAMPO_LABELS[campo]) return CAMPO_LABELS[campo];
  const texto = campo.replace(/_/g, ' ').trim();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

type PreviewColumn = {
  key: string;
  label: string;
  // Columnas en pesos: se muestran con el formato $ 1.234.567 en vez del número pelado.
  money?: boolean;
};

type PreviewSection = {
  title: string;
  countLabel: string;
  rows: Record<string, unknown>[];
  columns: PreviewColumn[];
};

const getPreviewSections = (resultado: ResultadoValidacion): PreviewSection[] => {
  if (resultado.tipo === 'clientes-creditos') {
    const creditos = resultado.creditos ?? [];
    const haySaldoInformado = creditos.some((credito) => typeof credito.saldoInformado === 'number');
    return [
      {
        title: 'Clientes',
        countLabel: 'clientes leídos',
        rows: resultado.clientes ?? [],
        columns: [
          { key: 'fila', label: 'Fila' },
          { key: 'codigoImp', label: 'Código' },
          { key: 'cc', label: 'CC' },
          { key: 'nombres', label: 'Nombres' },
          { key: 'apellidos', label: 'Apellidos' },
          { key: 'telefono', label: 'Teléfono' },
          { key: 'rutaCodigo', label: 'Ruta' },
        ],
      },
      {
        title: 'Créditos',
        countLabel: 'créditos leídos',
        rows: creditos,
        columns: [
          { key: 'hoja', label: 'Hoja' },
          { key: 'fila', label: 'Fila' },
          { key: 'codigoImp', label: 'Código' },
          { key: 'numeroPrestamo', label: 'Préstamo' },
          { key: 'ccCliente', label: 'CC cliente' },
          { key: 'tipoPrestamo', label: 'Tipo' },
          { key: 'monto', label: 'Capital / financiado', money: true },
          { key: 'cantidadCuotas', label: 'Cuotas' },
          { key: 'cuotasPagadas', label: 'Pagadas' },
          { key: 'totalAbonado', label: 'Abonado', money: true },
          { key: 'saldoPendiente', label: 'Saldo calculado', money: true },
          ...(haySaldoInformado ? [{ key: 'saldoInformado', label: 'Saldo de cartera', money: true }] : []),
          { key: 'tipoCarga', label: 'Carga' },
          { key: 'descontarCaja', label: 'Caja' },
        ],
      },
    ];
  }

  return [
    {
      title: 'Artículos',
      countLabel: 'artículos leídos',
      rows: resultado.articulos ?? [],
      columns: [
        { key: 'fila', label: 'Fila' },
        { key: 'codigo', label: 'Código' },
        { key: 'nombre', label: 'Nombre' },
        { key: 'categoria', label: 'Categoría' },
        { key: 'costo', label: 'Costo', money: true },
        { key: 'precioContado', label: 'Contado', money: true },
        { key: 'opcionesPrecio', label: 'Opciones' },
        { key: 'stock', label: 'Stock' },
        { key: 'stockMinimo', label: 'Mínimo' },
        { key: 'activo', label: 'Activo' },
      ],
    },
    {
      title: 'Precios',
      countLabel: 'precios leídos',
      // El precio de contado se guarda como una opción de 0 meses.
      rows: (resultado.precios ?? []).map((precio) => ({
        ...precio,
        meses: Number(precio.meses) === 0 ? 'Contado' : precio.meses,
      })) as Record<string, unknown>[],
      columns: [
        { key: 'fila', label: 'Fila' },
        { key: 'codigoProducto', label: 'Producto' },
        { key: 'meses', label: 'Plazo' },
        { key: 'precio', label: 'Precio', money: true },
        { key: 'utilidad', label: 'Utilidad', money: true },
        { key: 'activo', label: 'Activo' },
      ],
    },
  ];
};

export interface FilaAvisoValidacion {
  hoja: string;
  fila: number;
  campo: string;
  mensaje: string;
  valor?: unknown;
}

export const TablaAvisosValidacion: React.FC<{
  tipo: 'error' | 'advertencia';
  avisos: FilaAvisoValidacion[];
  total?: number;
}> = ({ tipo, avisos, total }) => {
  const [page, setPage] = useState(1);
  const itemsPerPage = 10;
  const totalItems = avisos.length;
  const totalMostrado = total ?? totalItems;
  if (totalItems === 0) return null;

  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const safePage = Math.min(page, totalPages);
  const paginated = avisos.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);
  const esError = tipo === 'error';

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        {esError ? (
          <AlertCircle className="h-5 w-5 text-red-500" />
        ) : (
          <AlertTriangle className="h-5 w-5 text-yellow-500" />
        )}
        <h4 className="text-lg font-bold text-slate-800">
          {esError ? 'Errores' : 'Advertencias'} ({totalMostrado})
        </h4>
      </div>
      <div className={`border ${esError ? 'border-red-100' : 'border-yellow-100'} rounded-xl overflow-hidden`}>
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className={`${esError ? 'bg-red-50 text-red-800' : 'bg-yellow-50 text-yellow-800'} font-bold sticky top-0 shadow-sm z-10`}>
              <tr>
                <th className="px-4 py-3">Hoja</th>
                <th className="px-4 py-3">Fila</th>
                <th className="px-4 py-3">Campo</th>
                <th className="px-4 py-3">Mensaje</th>
                <th className="px-4 py-3">Valor</th>
              </tr>
            </thead>
            <tbody className={`divide-y ${esError ? 'divide-red-50' : 'divide-yellow-50'} bg-white`}>
              {paginated.map((item, idx) => (
                <tr key={idx} className={`${esError ? 'hover:bg-red-50/50' : 'hover:bg-yellow-50/50'} transition-colors`}>
                  <td className="px-4 py-3 font-medium text-slate-700">{item.hoja}</td>
                  <td className="px-4 py-3 font-bold text-slate-900">{item.fila > 0 ? item.fila : '-'}</td>
                  <td className={`px-4 py-3 font-medium ${esError ? 'text-red-600' : 'text-yellow-600'}`}>{humanizarCampo(item.campo)}</td>
                  <td className="px-4 py-3 text-slate-600">{item.mensaje}</td>
                  <td className="px-4 py-3 text-slate-500 font-mono text-xs">{formatValor(item.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between bg-slate-50 px-4 py-2 border-t border-slate-200">
            <span className="text-sm text-slate-500 font-medium">
              Mostrando {(safePage - 1) * itemsPerPage + 1} a {Math.min(safePage * itemsPerPage, totalItems)} de {totalItems}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                aria-label="Página anterior"
                onClick={() => setPage(Math.max(1, safePage - 1))}
                disabled={safePage === 1}
                className="shrink-0 p-1 rounded-md hover:bg-slate-200 disabled:opacity-50 transition-colors"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="Página siguiente"
                onClick={() => setPage(Math.min(totalPages, safePage + 1))}
                disabled={safePage === totalPages}
                className="shrink-0 p-1 rounded-md hover:bg-slate-200 disabled:opacity-50 transition-colors"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const ValidationResult: React.FC<ValidationResultProps> = ({ resultado, onClose }) => {
  const totalErrores = resultado.errores.length;
  const totalWarnings = resultado.advertencias.length;
  const previewSections = getPreviewSections(resultado).filter((section) => section.rows.length > 0);

  const renderPreviewSection = (section: PreviewSection) => {
    const rows = section.rows.slice(0, 5);

    return (
      <div key={section.title} className="rounded-xl border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between gap-3 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <Table2 className="h-4 w-4 text-blue-500" />
            <h5 className="text-sm font-bold text-slate-800">{section.title}</h5>
          </div>
          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-600 border border-slate-200">
            {section.rows.length} {section.countLabel}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-white text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr>
                {section.columns.map((column) => (
                  <th key={column.key} className="px-4 py-3">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, idx) => (
                <tr key={`${section.title}-${idx}`} className="hover:bg-slate-50/70 transition-colors">
                  {section.columns.map((column) => (
                    <td key={column.key} className="px-4 py-3 text-slate-700">
                      <span className="line-clamp-2 break-words">{formatValor(row[column.key], column.money)}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {section.rows.length > rows.length && (
          <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-500">
            Mostrando las primeras {rows.length} filas de esta sección.
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-300">
      <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-600">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <h3 className="font-bold text-lg text-slate-900">Resultado de Validación</h3>
        </div>
        <button onClick={onClose} className="rounded-lg px-2 py-1 text-xl leading-none text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 transition-colors">
          <span className="sr-only">Cerrar</span>
          &times;
        </button>
      </div>

      <div className="p-6 space-y-8">
        {/* Resumen Global */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-slate-50 rounded-xl p-4 border border-slate-100 flex flex-col items-center justify-center text-center">
            <span className="text-3xl font-black text-slate-700">{resultado.resumen.totalFilas}</span>
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider mt-1">Total Filas</span>
          </div>
          <div className="bg-emerald-50 rounded-xl p-4 border border-emerald-100 flex flex-col items-center justify-center text-center">
            <span className="text-3xl font-black text-emerald-600">{resultado.resumen.filasValidas}</span>
            <span className="text-xs font-bold text-emerald-600 uppercase tracking-wider mt-1">Válidas</span>
          </div>
          <div className="bg-red-50 rounded-xl p-4 border border-red-100 flex flex-col items-center justify-center text-center">
            <span className="text-3xl font-black text-red-600">{resultado.resumen.filasConError}</span>
            <span className="text-xs font-bold text-red-600 uppercase tracking-wider mt-1">Con Error</span>
          </div>
          <div className="bg-yellow-50 rounded-xl p-4 border border-yellow-100 flex flex-col items-center justify-center text-center">
            <span className="text-3xl font-black text-yellow-600">{resultado.resumen.advertencias}</span>
            <span className="text-xs font-bold text-yellow-600 uppercase tracking-wider mt-1">Advertencias</span>
          </div>
        </div>

        {/* Qué le va a pasar a la caja y al inventario al confirmar */}
        {resultado.impactoCaja && (
          <ImpactoCajaPreview impacto={resultado.impactoCaja} />
        )}

        {/* Resumen por Hoja */}
        <div>
          <h4 className="text-sm font-bold text-slate-800 mb-3 uppercase tracking-wider">Resumen por Hoja</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Object.entries(resultado.resumen.porHoja).map(([hoja, stats]) => (
              <div key={hoja} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg border border-slate-100">
                <span className="font-bold text-sm text-slate-700">{hoja}</span>
                <div className="flex gap-3 text-xs font-medium">
                  <Tooltip texto="Válidas">
                    <span className="text-emerald-600">{stats.filasValidas} ✓</span>
                  </Tooltip>
                  <Tooltip texto="Con Error"><span className="text-red-600">{stats.filasConError} ✗</span></Tooltip>
                </div>
              </div>
            ))}
          </div>
        </div>

        {previewSections.length > 0 && (
          <div>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h4 className="text-sm font-bold text-slate-800 uppercase tracking-wider">Vista previa</h4>
              <span className="text-xs font-medium text-slate-500">
                Datos interpretados por la validación
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4">
              {previewSections.map(renderPreviewSection)}
            </div>
          </div>
        )}

        {totalErrores === 0 && totalWarnings === 0 && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 flex flex-col items-center justify-center text-center">
            <CheckCircle className="h-10 w-10 text-emerald-500 mb-3" />
            <h4 className="text-lg font-bold text-emerald-800">¡Archivo Válido!</h4>
            <p className="text-emerald-600 text-sm mt-1 font-medium">No se encontraron errores ni advertencias en el documento.</p>
          </div>
        )}

        {/* Errores */}
        <TablaAvisosValidacion tipo="error" avisos={resultado.errores} />

        {/* Advertencias */}
        <TablaAvisosValidacion tipo="advertencia" avisos={resultado.advertencias} />
      </div>
    </div>
  );
};
