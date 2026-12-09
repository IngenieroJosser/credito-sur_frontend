import { mensajeDeError } from '@/lib/mensaje-de-error';
import { logger } from '@/lib/logger'
// app/lib/api/api.ts
import { AxiosRequestConfig, Method, AxiosError } from "axios";
import { apiClient } from "./apiClient";
import {
  getCacheKey,
  getCached,
  setCache,
  invalidateCache,
} from "./apiCache";

export type ApiRequestConfig = AxiosRequestConfig & {
  cacheTTL?: number;
  timeout?: number;
};

export interface ApiError {
  statusCode: number;
  message: string;
  error?: unknown;
  isConflict?: boolean;
}

/**
 * Si el fallo es uno de los que lanza `apiRequest`.
 *
 * `ApiError` estaba declarado y exportado desde el principio, pero NADIE fuera de
 * este fichero lo importaba: los 43 `catch (error)` del proyecto leian sus
 * campos a mano. Con esto se puede escribir `catch (error)` y preguntar por
 * `isConflict` o `statusCode` sabiendo que existen.
 *
 * No todo fallo es un `ApiError` —hay Error normales, fallos de axios que no pasan
 * por aqui y cosas lanzadas desde el navegador—, asi que para el mensaje y el
 * estado en general siguen sirviendo `mensajeDeError` y `estadoDeError`. Esto es
 * para lo que solo tiene sentido en NUESTRO error, como `isConflict`.
 */
export function esApiError(error: unknown): error is ApiError {
  if (!error || typeof error !== 'object') return false;
  const posible = error as Partial<ApiError>;
  return (
    typeof posible.statusCode === 'number' && typeof posible.message === 'string'
  );
}

const CONFLICT_ERROR_MESSAGE =
  "Este registro fue actualizado por otra persona. Recarga la información antes de guardar.";
const FORBIDDEN_ERROR_MESSAGE = "No tienes permisos para realizar esta acción.";
const RATE_LIMIT_ERROR_MESSAGE = "Demasiadas solicitudes. Espera un momento e intenta de nuevo.";

export const normalizeApiErrorMessage = (message: unknown, fallback = "No se pudo completar la solicitud."): string => {
  if (Array.isArray(message)) {
    return message
      .map((item) => normalizeApiErrorMessage(item, ""))
      .filter(Boolean)
      .join(". ");
  }

  if (typeof message === "string" && message.trim()) {
    return message.trim();
  }

  if (message && typeof message === "object") {
    const nestedMessage = (message as { message?: unknown }).message;
    if (nestedMessage) return normalizeApiErrorMessage(nestedMessage, fallback);
  }

  return fallback;
};

/**
 * Las peticiones GET que están en el aire, por clave de cache.
 *
 * ── Por qué ───────────────────────────────────────────────────────────────
 *
 * Medido el 09-12-2026 en el navegador, con `next build` + `next start`, con
 * un cobrador entrando a su jornada: el arranque en frío de `/cobranzas` hace
 * 25 peticiones al API y CINCO endpoints se piden dos veces con menos de dos
 * segundos de diferencia —`/routes`, `/clients`, `/loans`, `/loans/cuotas` y
 * `/routes/:id/activacion-hoy`—. No es un error de nadie en particular: la
 * pantalla pide sus datos mientras `syncManager.downloadAll()` baja la copia
 * local, y los dos piden lo mismo a la vez. `/clients` y `/loans` son las dos
 * respuestas más grandes que hay, así que se pedían dos veces las dos.
 *
 * El cache ya existía y no lo evita: es asíncrono (IndexedDB) y las dos
 * peticiones fallan el cache antes de que la primera guarde nada; y la
 * descarga pasa `cacheTTL: 0` a propósito, para no leerlo.
 *
 * ── Lo que esto NO hace ───────────────────────────────────────────────────
 *
 * No guarda nada ni devuelve información vieja: lo único que comparte son dos
 * llamadas al MISMO endpoint que están en el aire al mismo tiempo. La ventana
 * es exactamente lo que dura la petición. Un `cacheTTL: 0` sigue sin leer
 * cache: se une a la petición en curso, que es más fresca que cualquier cache.
 *
 * Tampoco toca nada que no sea un GET —un POST repetido tiene que llegar dos
 * veces, y de que no cobre dos veces se encarga la idempotencia del backend—,
 * ni comparte peticiones que traen su propio `signal`: quien puede abortar su
 * petición no debe quedar atado a la de otro.
 */
const peticionesGetEnVuelo = new Map<string, Promise<unknown>>()

export const apiRequest = async <T>(
  method: Method,
  endpoint: string,
  data?: unknown,
  config?: ApiRequestConfig
): Promise<T> => {
  const puedeCompartirse =
    method.toUpperCase() === 'GET' && !config?.signal && typeof window !== 'undefined'
  if (!puedeCompartirse) return ejecutarPeticion<T>(method, endpoint, data, config)

  const urlNormalizada = endpoint.startsWith('/') ? endpoint.substring(1) : endpoint
  const clave = getCacheKey(
    method,
    urlNormalizada,
    config?.params as Record<string, unknown> | undefined,
  )

  const enVuelo = peticionesGetEnVuelo.get(clave)
  if (enVuelo) return enVuelo as Promise<T>

  const promesa = ejecutarPeticion<T>(method, endpoint, data, config).finally(() => {
    peticionesGetEnVuelo.delete(clave)
  })
  peticionesGetEnVuelo.set(clave, promesa)
  return promesa
}

const ejecutarPeticion = async <T>(
  method: Method,
  endpoint: string,
  data?: unknown,
  config?: ApiRequestConfig
): Promise<T> => {
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("token")
      : null;

  const url = endpoint.startsWith("/") ? endpoint.substring(1) : endpoint;
  const isGET = method.toUpperCase() === "GET";
  // Incluir params en la clave de cache para que distintos filtros sean caches distintos
  const cacheKey = getCacheKey(method, url, isGET ? (config?.params as Record<string, unknown> | undefined) : undefined);

  const requestedCacheTTL = config?.cacheTTL;

  // 1. CACHE HIT (ahora asíncrono)
  if (isGET && requestedCacheTTL !== 0) {
    const cached = await getCached<T>(cacheKey);
    if (cached) return cached;
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(token && { Authorization: `Bearer ${token}` }),
  };

  if (!(data instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  // Separar cacheTTL del config y manejar timeout
  const { cacheTTL, timeout = 30000, ...axiosConfig } = config || {};

  try {
    const response = await apiClient.request<T>({
      method,
      url,
      data,
      headers,
      timeout,
      ...axiosConfig,
    });

    // 2. CACHE STORE / INVALIDATE (ahora asíncrono)
    if (isGET) {
      if (cacheTTL !== 0) await setCache(cacheKey, response.data, cacheTTL);
    } else {
      await invalidateCache();
      
      // Feedback visual global en la cola de sync para operaciones que no son GET
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) {
        try {
          const { logSyncActivity } = await import('@/lib/offline/offlineQueue');
          const description = `${method.toUpperCase()} ${url.split('?')[0]}`;
          logSyncActivity(description);
        } catch {
          // Ignorar si falla el log
        }
      }
    }

    return response.data;
  } catch (error) {
    const err = error as AxiosError<{ message?: string } & Record<string, unknown>>;

    // Manejo específico de timeout
    if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
      const timeoutError: ApiError = {
        statusCode: 408,
        message: "La solicitud está tardando demasiado. Por favor, verifique su conexión.",
        error: "Request timeout"
      };
      logger.warn('[API] Timeout', {
        method: method?.toString?.() || method,
        url,
        timeout,
        error: timeoutError,
        errorSerialized: JSON.stringify(timeoutError),
        axios: {
          code: err.code,
          message: err.message,
          baseURL: err.config?.baseURL,
        },
      });
      throw timeoutError;
    }

    // Manejo específico de error de red
    if (!err.response) {
      // Detectar diferentes tipos de errores de red
      let errorMessage = "Error de conexión con el servidor. Verifique su conexión a internet.";
      
      if (err.code === 'ERR_NETWORK' || err.message?.includes('Network Error')) {
        errorMessage = "No se pudo conectar con el servidor. Verifique que el backend esté corriendo y accesible.";
      } else if (err.code === 'ECONNREFUSED') {
        errorMessage = "El servidor rechazó la conexión. Verifique que el backend esté corriendo en el puerto correcto.";
      } else if (err.code === 'ETIMEDOUT') {
        errorMessage = "La conexión con el servidor está tardando demasiado. Verifique su conexión a internet.";
      }
      
      const networkError: ApiError = {
        statusCode: 0,
        message: errorMessage,
        error: err.message || err.code || 'Network Error'
      };

      if (process.env.NODE_ENV !== 'production') {
        logger.warn('[API] Error de red completo:', {
          code: err.code,
          message: err.message,
          config: {
            url: err.config?.url,
            baseURL: err.config?.baseURL,
            method: err.config?.method,
          },
          error: networkError,
        });
      }
      
      throw networkError;
    }

    // 3. MANEJO CENTRALIZADO DE ERRORES HTTP
    const status = err.response.status;
    
    // Extraer mensaje del error
    let errorMessage = normalizeApiErrorMessage(err.response.data?.message, `Error ${status}`);
    
    // Mensajes específicos por código de error
    if (status === 400) {
      errorMessage = normalizeApiErrorMessage(err.response.data?.message, "Error de validación en la solicitud");
    } else if (status === 401) {
      // Verificar si es por token expirado o por falta de permisos
      if (typeof window !== 'undefined') {
        const token = localStorage.getItem('token');
        // Importamos dinámicamente para evitar ciclos de dependencia
        const { isTokenExpired } = await import('@/lib/auth/offlineAuth');
        if (!token || isTokenExpired(token)) {
          // Token expirado: limpiamos la sesión y redirigimos al login
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          window.location.href = '/login?expired=1';
          throw { statusCode: 401, message: 'Sesión expirada. Redirigiendo al login...' };
        }
        // Token válido pero sin permisos (403-like via 401): no redirigir
        logger.warn('[API] 401 por permisos insuficientes — token vigente, no se redirige.');
      }
      errorMessage = FORBIDDEN_ERROR_MESSAGE;
    } else if (status === 403) {
      errorMessage = FORBIDDEN_ERROR_MESSAGE;
    } else if (status === 409) {
      errorMessage = normalizeApiErrorMessage(err.response.data?.message, CONFLICT_ERROR_MESSAGE);
    } else if (status === 429) {
      errorMessage = normalizeApiErrorMessage(err.response.data?.message, RATE_LIMIT_ERROR_MESSAGE);
    } else if (status === 404) {
      errorMessage = normalizeApiErrorMessage(err.response.data?.message, "Recurso no encontrado");
    } else if (status === 500) {
      errorMessage = "Error interno del servidor";
    }

    const apiError: ApiError = {
      statusCode: status,
      message: errorMessage,
      error: err.response.data,
      isConflict: status === 409,
    };

    throw apiError;
  }
};

// Función auxiliar para formatear errores para el estado del componente
// `unknown`: lo que llega es lo que capturo un `catch`, que puede ser cualquier cosa.
// Las lecturas van por `ErrorDeApi`, que describe lo que esta funcion mira de verdad.
type ErrorDeApi = { message?: string; statusCode?: number }

export const formatErrorForComponent = (error: unknown): string => {
  if (typeof error === 'string') return error;
  const err = (error || {}) as ErrorDeApi;
  
  if (err.message) {
    return err.message;
  }
  
  if (err.statusCode) {
    switch (err.statusCode) {
      case 400:
        return normalizeApiErrorMessage(err.message, "Error de validación en la solicitud. Por favor, revise los datos.");
      case 403:
        return err.message || FORBIDDEN_ERROR_MESSAGE;
      case 404:
        return "Endpoint no encontrado. Verifique la URL de la API.";
      case 408:
        return "La solicitud está tardando demasiado. Por favor, verifique su conexión.";
      case 409:
        return err.message || CONFLICT_ERROR_MESSAGE;
      case 429:
        return err.message || RATE_LIMIT_ERROR_MESSAGE;
      case 500:
        return "Error interno del servidor. Por favor, intente más tarde.";
      default:
        return `Error ${err.statusCode}: ${mensajeDeError(error, 'Error desconocido')}`;
    }
  }
  
  return "No se pudo completar la solicitud. Por favor, intente más tarde.";
};
