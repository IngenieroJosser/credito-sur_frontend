/**
 * ============================================================
 * UTILIDAD DE CONECTIVIDAD REAL
 * ============================================================
 *
 * Problema: navigator.onLine solo detecta si la interfaz de red
 * está activa (cable/WiFi conectado), NO si hay internet real.
 * Si el router tiene WiFi pero no internet, onLine = true.
 *
 * Solución: hacer un HEAD al backend real para confirmar conectividad.
 *
 * Cache de 10s para evitar over-fetching.
 */

import { conPrefijoApi, raizBackend } from '@/lib/api/baseUrl';

// Este archivo acepta ademas dos nombres de variable que no lee nadie mas y
// que no estan en .env.local. Se conservan por si estuvieran puestas en el
// panel de Vercel, que desde aqui no se ve; si no lo estan, manda la
// configuracion comun.
const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_BACKEND_URL ||
  raizBackend();

const PING_ENDPOINT = `${conPrefijoApi(API_URL)}/health`;
const PING_TIMEOUT_MS = 4000;
const CACHE_DURATION_MS = 10_000; // No re-pinguear más de 1 vez cada 10s

let lastCheckAt = 0;
let lastResult: boolean =
  typeof navigator !== 'undefined' ? navigator.onLine : true;

/**
 * El ping que está en el aire ahora mismo, si hay uno.
 *
 * ── Por qué hace falta, medido ────────────────────────────────────────────
 *
 * La caché de 10 segundos se marcaba DESPUÉS del `await`, así que no servía
 * para las llamadas concurrentes: tres componentes que montan en el mismo tick
 * leen `lastCheckAt` antes de que ninguna haya contestado, las tres ven la
 * caché vencida y las tres piden.
 *
 * Medido con Playwright sobre un `build` de producción, contando las
 * peticiones de la pantalla de inicio de los SIETE roles: `GET /health` sale
 * **3 veces en cada uno**, siempre tres. No es una intermitencia.
 *
 * Y el cupo importa: el límite es de 300 peticiones por minuto y POR IP
 * (`rate-limit.guard.ts`), que en una oficina es la IP de todos. Dos de cada
 * tres de esos pings se gastaban en preguntar lo mismo.
 *
 * Compartir la promesa en vuelo da la MISMA respuesta a quien llegue mientras
 * está en el aire: no cambia ningún resultado, solo deja de preguntarlo tres
 * veces.
 */
let pingEnVuelo: Promise<boolean> | null = null;

/**
 * Verifica conectividad real con internet (no solo onLine).
 * Cachea el resultado 10 segundos para evitar exceso de requests.
 */
export async function checkRealConnectivity(): Promise<boolean> {
  if (typeof window === 'undefined') return true;

  // Si el navegador ya sabe que no hay red, no hacemos el fetch: evita el
  // "Failed to load resource: ERR_INTERNET_DISCONNECTED" que ensucia la
  // consola en cada chequeo mientras estamos offline.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    lastCheckAt = Date.now();
    lastResult = false;
    return false;
  }

  // Cache: si el check es reciente, devolver el último resultado
  const now = Date.now();
  if (now - lastCheckAt < CACHE_DURATION_MS) {
    return lastResult;
  }

  // Ya hay uno preguntando: se espera su respuesta en vez de abrir otro.
  if (pingEnVuelo) return pingEnVuelo;

  pingEnVuelo = pingear().finally(() => {
    pingEnVuelo = null;
  });
  return pingEnVuelo;
}

async function pingear(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);

    const response = await fetch(PING_ENDPOINT, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });

    clearTimeout(timeoutId);
    lastCheckAt = Date.now();
    lastResult = response.ok;
    return lastResult;
  } catch {
    // AbortError (timeout) o NetworkError → sin internet real
    lastCheckAt = Date.now();
    lastResult = false;
    return false;
  }
}

/**
 * Fuerza un re-check ignorando el cache.
 * Usar solo cuando queremos confirmación inmediata (ej: al reconectar).
 */
export async function checkRealConnectivityForce(): Promise<boolean> {
  lastCheckAt = 0; // Invalidar cache
  /*
   * También el ping en vuelo: quien fuerza un re-chequeo al reconectar quiere
   * una respuesta nueva, no la del ping que empezó cuando no había red.
   */
  pingEnVuelo = null;
  return checkRealConnectivity();
}

/**
 * Registrar resultado externo para actualizar el cache
 * (cuando ya sabemos que estamos offline por otro medio).
 */
export function setConnectivityResult(online: boolean): void {
  lastResult = online;
  lastCheckAt = Date.now();
}
