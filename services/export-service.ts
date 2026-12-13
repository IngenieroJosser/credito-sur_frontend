import axios, { AxiosError, AxiosResponse } from 'axios';
import { baseApi } from '@/lib/api/baseUrl';

const API_BASE = baseApi();

/**
 * axios lanza sus propios errores de red con texto en inglés («Network
 * Error», «timeout of 30000ms exceeded»). Sin esta traducción ese mensaje
 * llegaba tal cual a la pantalla vía `mensajeDeError`, que devuelve el
 * `message` de un Error tal cual.
 */
export const errorDeDescarga = (error: unknown): Error => {
  const err = error as AxiosError;
  if (!err || typeof err !== 'object') {
    return new Error('No se pudo descargar el archivo. Intente de nuevo.');
  }
  if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
    return new Error(
      'La descarga está tardando demasiado. Verifique su conexión e intente de nuevo.',
    );
  }
  if (!err.response) {
    return new Error(
      'No se pudo conectar con el servidor. Verifique su conexión a internet e intente de nuevo.',
    );
  }
  return new Error('No se pudo descargar el archivo. Intente de nuevo.');
};

/**
 * Lee el motivo de un error HTTP en una descarga (que llega como blob).
 *
 * Solo se acepta el `message` del JSON de error: el filtro global del
 * backend garantiza que ese texto ya es seguro. Un cuerpo en texto plano o
 * HTML (proxy, gateway, página de error del servidor) es arbitrario y no
 * se muestra — se usa el respaldo con el estado HTTP.
 */
export const mensajeDeErrorHttp = async (response: AxiosResponse<Blob>): Promise<string> => {
  const respaldo = `No se pudo descargar el archivo (HTTP ${response.status}). Intente de nuevo.`;
  try {
    const json = JSON.parse(await (response.data as Blob).text());
    const msg = json?.message;
    if (Array.isArray(msg)) {
      const limpios = msg.map((m) => String(m ?? '').trim()).filter(Boolean);
      if (limpios.length) return limpios.join(' · ');
    } else if (typeof msg === 'string' && msg.trim()) {
      return msg;
    }
    // `json.error` no se usa: Nest lo llena con «Bad Request»/«Too Many
    // Requests» en inglés, y el filtro global ya garantiza `message`.
  } catch {
    // ignore
  }
  return respaldo;
};

/**
 * Generic export service that downloads files from backend endpoints.
 * Handles authentication, blob response, and triggers browser download.
 * 
 * NOTE: The backend uses the global prefix 'api-credisur' only (no 'api/v1').
 * All endpoint paths must be relative to that prefix, e.g. 'loans/export'.
 */
export const exportService = {
  /**
   * Download a file from a backend GET export endpoint
   */
  async downloadFile(
    endpoint: string,
    params: Record<string, string> = {},
    fallbackFilename: string = 'export.pdf',
  ): Promise<void> {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;

    const queryString = new URLSearchParams(params).toString();
    const url = `${API_BASE}/${endpoint}${queryString ? `?${queryString}` : ''}`;

    let response: AxiosResponse<Blob>;
    try {
      response = await axios.get(url, {
        responseType: 'blob',
        validateStatus: () => true,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch (error) {
      throw errorDeDescarga(error);
    }

    if (response.status < 200 || response.status >= 300) {
      throw new Error(await mensajeDeErrorHttp(response));
    }

    // Tomar el nombre del archivo del header Content-Disposition o usar uno por defecto
    const contentDisposition = response.headers['content-disposition'];
    let filename = fallbackFilename;
    if (contentDisposition) {
      const match = contentDisposition.match(/filename="?([^";\n]+)"?/);
      if (match) filename = match[1];
    }

    // Disparar la descarga en el navegador
    // axios tipa las cabeceras como AxiosHeaderValue (puede no ser string),
    // y Blob solo acepta string: se coacciona explicitamente.
    const tipoContenido = response.headers['content-type'];
    const blob = new Blob([response.data], {
      type: typeof tipoContenido === 'string' ? tipoContenido : undefined,
    });
    const downloadUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(downloadUrl);
  },

  /**
   * Export loans list as Excel or PDF
   */
  async exportLoans(
    format: 'excel' | 'pdf',
    filters: { estado?: string; ruta?: string; search?: string; frecuencia?: string } = {},
  ): Promise<void> {
    const params: Record<string, string> = { format };
    if (filters.estado && filters.estado !== 'todos') params.estado = filters.estado;
    if (filters.ruta && filters.ruta !== 'todas') params.ruta = filters.ruta;
    if (filters.frecuencia && filters.frecuencia !== 'todos') params.frecuencia = filters.frecuencia;
    if (filters.search) params.search = filters.search;

    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile('loans/export', params, `listado-creditos.${ext}`);
  },

  /**
   * Download a file from a backend POST endpoint
   */
  async downloadFilePost(
    endpoint: string,
    body: Record<string, unknown> = {},
    fallbackFilename: string = 'export.pdf',
  ): Promise<void> {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;

    const url = `${API_BASE}/${endpoint}`;

    let response: AxiosResponse<Blob>;
    try {
      response = await axios.post(url, body, {
        responseType: 'blob',
        validateStatus: () => true,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json',
        },
      });
    } catch (error) {
      throw errorDeDescarga(error);
    }

    if (response.status < 200 || response.status >= 300) {
      throw new Error(await mensajeDeErrorHttp(response));
    }

    const contentDisposition = response.headers['content-disposition'];
    let filename = fallbackFilename;
    if (contentDisposition) {
      const match = contentDisposition.match(/filename="?([^";\n]+)"?/);
      if (match) filename = match[1];
    }

    // axios tipa las cabeceras como AxiosHeaderValue (puede no ser string),
    // y Blob solo acepta string: se coacciona explicitamente.
    const tipoContenido = response.headers['content-type'];
    const blob = new Blob([response.data], {
      type: typeof tipoContenido === 'string' ? tipoContenido : undefined,
    });
    const downloadUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(downloadUrl);
  },

  /**
   * Export operational report as Excel or PDF
   */
  async exportOperationalReport(
    format: 'excel' | 'pdf',
    filters: { period?: string; startDate?: string; endDate?: string } = {},
  ): Promise<void> {
    const params: Record<string, string> = { format };
    if (filters.period) params.period = filters.period;
    if (filters.startDate) params.startDate = filters.startDate;
    if (filters.endDate) params.endDate = filters.endDate;

    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile('reports/operational/export', params, `reporte-operativo.${ext}`);
  },

  async exportRutaCobrador(
    format: 'excel' | 'pdf',
    rutaId: string,
  ): Promise<void> {
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile(`routes/${rutaId}/export/${format}`, {}, `ruta_${rutaId}.${ext}`);
  },

  /**
   * Export cuentas en mora report as Excel or PDF
   */
  async exportMora(
    format: 'excel' | 'pdf',
    filters: { busqueda?: string; nivelRiesgo?: string; rutaId?: string } = {},
  ): Promise<void> {
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFilePost('reports/exportar-mora', {
      filtros: filters,
      formato: format,
    }, `cuentas-mora.${ext}`);
  },

  /**
   * Export cuentas vencidas report as Excel or PDF
   */
  async exportCuentasVencidas(
    format: 'excel' | 'pdf',
    filters: { busqueda?: string; nivelRiesgo?: string; rutaId?: string } = {},
  ): Promise<void> {
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFilePost('reports/cuentas-vencidas/exportar', {
      formato: format,
      filtros: filters,
    }, `cuentas-vencidas.${ext}`);
  },

  /**
   * Export financial report as Excel or PDF
   */
  async exportFinancialReport(
    format: 'excel' | 'pdf',
    filters: { startDate?: string; endDate?: string } = {},
  ): Promise<void> {
    const params: Record<string, string> = { format };
    if (filters.startDate) params.startDate = filters.startDate;
    if (filters.endDate) params.endDate = filters.endDate;
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile('reports/financial/export', params, `reporte-financiero.${ext}`);
  },

  /**
   * Export payment history as Excel or PDF
   */
  async exportPayments(
    format: 'excel' | 'pdf',
    filters: {
      startDate?: string
      endDate?: string
      rutaId?: string
      prestamoId?: string
      search?: string
      metodoPago?: string
    } = {},
  ): Promise<void> {
    const params: Record<string, string> = { format };
    if (filters.startDate) params.startDate = filters.startDate;
    if (filters.endDate) params.endDate = filters.endDate;
    if (filters.rutaId) params.rutaId = filters.rutaId;
    if (filters.prestamoId) params.prestamoId = filters.prestamoId;
    if (filters.search?.trim()) params.search = filters.search.trim();
    if (filters.metodoPago) params.metodoPago = filters.metodoPago;
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile('payments/export', params, `historial-pagos.${ext}`);
  },

  /**
   * Export accounting report as Excel or PDF
   */
  async exportAccounting(
    format: 'excel' | 'pdf',
  ): Promise<void> {
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile('accounting/export', { format }, `reporte-contable.${ext}`);
  },

  /**
   * Export audit log as Excel or PDF
   */
  async exportAudit(
    format: 'excel' | 'pdf',
    filters: { startDate?: string; endDate?: string } = {},
  ): Promise<void> {
    const params: Record<string, string> = { format };
    if (filters.startDate) params.startDate = filters.startDate;
    if (filters.endDate) params.endDate = filters.endDate;
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile('audit/export', params, `auditoria.${ext}`);
  },

  /**
   * Download article credit contract PDF
   * Endpoint: GET /api-credisur/loans/:id/contrato
   */
  async exportContrato(loanId: string): Promise<void> {
    await this.downloadFile(`loans/${loanId}/contrato`, {}, `contrato.pdf`);
  },

  /**
   * Exportar listado de clientes en Excel o PDF.
   * Endpoint: GET /api-credisur/clients/export?format=excel|pdf
   */
  async exportClientes(
    format: 'excel' | 'pdf',
    filters: { nivelRiesgo?: string; ruta?: string; search?: string; frecuencia?: string } = {},
  ): Promise<void> {
    const params: Record<string, string> = { format };
    if (filters.nivelRiesgo && filters.nivelRiesgo !== 'all') params.nivelRiesgo = filters.nivelRiesgo;
    if (filters.ruta) params.ruta = filters.ruta;
    if (filters.search) params.search = filters.search;
    if (filters.frecuencia && filters.frecuencia !== 'all') params.frecuencia = filters.frecuencia;
    const ext = format === 'excel' ? 'xlsx' : 'pdf';
    await this.downloadFile('clients/export', params, `clientes.${ext}`);
  },

};
