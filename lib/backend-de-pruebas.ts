/**
 * Las pruebas no pueden hablar con el backend de producción.
 *
 * ── Cómo puede pasar sin que nadie lo decida ──────────────────────────────
 *
 * `lib/api/baseUrl.ts` cae al backend público cuando no hay
 * `NEXT_PUBLIC_BASE_URL` y `NODE_ENV` es `production`:
 *
 *     const POR_DEFECTO =
 *       process.env.NODE_ENV === 'production'
 *         ? 'https://credito-sur-backend.onrender.com'
 *         : 'http://127.0.0.1:3001'
 *
 * Esa variable vive en `.env.local`, que está en `.gitignore`. Y lo offline
 * hay que probarlo con `build` + `start` —el service worker está deshabilitado
 * en desarrollo—, o sea justo con `NODE_ENV=production`. Así que en cualquier
 * máquina recién clonada, correr las pruebas de PWA apunta a producción sin
 * que nada lo avise.
 *
 * No es hipotético: `jornada-simultanea.e2e.ts` entra con los siete roles a la
 * vez («siete autenticaciones concurrentes», lo dice el propio archivo), y
 * `caos-dinero.e2e.ts` registra pagos. Siete inicios de sesión simultáneos son
 * exactamente lo que medimos que dejaba el contenedor de Render a nueve megas
 * de su límite de memoria; y registrar pagos de prueba contra la base real es
 * alterar dinero de verdad.
 *
 * ── Qué hace ──────────────────────────────────────────────────────────────
 *
 * Corta antes de la primera prueba si el backend configurado es un host
 * público. Prefiere el falso positivo: si alguien levanta su propio backend en
 * un dominio, tendrá que decirlo con `E2E_PERMITIR_HOST_REMOTO=1`, y ese es el
 * tipo de decisión que conviene escribir a mano.
 *
 * ── Por qué hay que LEER los archivos `.env`, y no solo `process.env` ─────
 *
 * Medido el 2026-12-03: con `NEXT_PUBLIC_BASE_URL=http://127.0.0.1:3001` en
 * `.env.local` —que es exactamente la configuración que documenta el propio
 * repo— esta guarda cortaba la suite entera diciendo «No hay
 * NEXT_PUBLIC_BASE_URL configurada». La variable estaba; lo que no la veía era
 * esta guarda: `globalSetup` de Playwright corre en Node pelado, y los
 * archivos `.env` los carga NEXT, en el proceso hijo. Así que mirar solo
 * `process.env` fallaba por los dos lados: falso positivo en el caso legítimo,
 * y ciego en el único caso peligroso que ha ocurrido de verdad —la URL de
 * Render escrita en ese mismo archivo, que tampoco habría visto—.
 */

import * as fs from 'fs';
import * as path from 'path';

/** Los archivos que Next lee, del que más manda al que menos. */
const ARCHIVOS_ENV = [
  '.env.local',
  '.env.development.local',
  '.env.development',
  '.env',
];

/**
 * El valor efectivo de una variable: primero el entorno del proceso, luego los
 * archivos en el orden en que Next los aplica. Devuelve también DE DÓNDE sale,
 * porque un mensaje que no dice el archivo no sirve para arreglarlo.
 */
export function valorEfectivo(
  clave: string,
  raiz: string = process.cwd(),
): { valor: string; donde: string } | null {
  const delProceso = process.env[clave];
  if (delProceso) return { valor: delProceso, donde: 'el entorno' };

  for (const archivo of ARCHIVOS_ENV) {
    const completo = path.join(raiz, archivo);
    if (!fs.existsSync(completo)) continue;
    for (const linea of fs
      .readFileSync(completo, 'utf8')
      .split(String.fromCharCode(10))) {
      const limpia = linea.trim();
      if (!limpia || limpia.startsWith('#')) continue;
      const corte = limpia.indexOf('=');
      if (corte < 1) continue;
      if (limpia.slice(0, corte).trim() !== clave) continue;
      const valor = limpia
        .slice(corte + 1)
        .trim()
        .replace(/^["']|["']$/g, '');
      if (valor) return { valor, donde: archivo };
    }
  }
  return null;
}

/** Hosts que nunca son un entorno de pruebas. */
const PROHIBIDOS = [/\.onrender\.com$/i, /\.vercel\.app$/i];

/** Lo que sí es local. */
const PERMITIDOS = [
  /^localhost$/i,
  /^127\.0\.0\.1$/,
  /^\[::1\]$/,
  /^0\.0\.0\.0$/,
  /^host\.docker\.internal$/i,
  // La LAN de la oficina: el servidor de contingencia es un caso legítimo.
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
];

export type Veredicto = {
  /** Si se puede correr contra ese backend. */
  permitido: boolean;
  /** Por qué no, para decírselo a quien lanza las pruebas. */
  motivo?: string;
};

/**
 * Decide si un backend es aceptable para las pruebas.
 *
 * Va aparte de la comprobación que corta para poder probarla: una guarda que
 * solo se ejerce lanzando Playwright no se puede comprobar al revés.
 */
export function sePuedeProbarContra(
  url: string | undefined,
  permitirRemoto = false,
): Veredicto {
  // Sin URL configurada manda `POR_DEFECTO`, que en producción es Render.
  if (!url || url.trim() === '') {
    return {
      permitido: false,
      motivo:
        'No hay NEXT_PUBLIC_BASE_URL configurada. Con NODE_ENV=production, ' +
        'lib/api/baseUrl.ts cae al backend publico de Render. Apunta la ' +
        'variable a tu backend local (por ejemplo http://127.0.0.1:3001) en ' +
        '.env.local antes de correr las pruebas.',
    };
  }

  let host: string;
  try {
    host = new URL(url.includes('://') ? url : `http://${url}`).hostname;
  } catch {
    return {
      permitido: false,
      motivo: `NEXT_PUBLIC_BASE_URL no es una URL valida: "${url}".`,
    };
  }

  if (PERMITIDOS.some((patron) => patron.test(host))) {
    return { permitido: true };
  }

  if (PROHIBIDOS.some((patron) => patron.test(host))) {
    if (permitirRemoto) return { permitido: true };
    return {
      permitido: false,
      motivo:
        `El backend configurado es ${host}, que es un host de despliegue. ` +
        'Estas pruebas entran con los siete roles a la vez y registran pagos: ' +
        'contra la base real eso altera dinero de verdad y son siete ' +
        'autenticaciones concurrentes, que es lo que llevaba al contenedor al ' +
        'limite de memoria. Si de verdad quieres correr contra ese host, ' +
        'E2E_PERMITIR_HOST_REMOTO=1.',
    };
  }

  // Un host que no es ni claramente local ni claramente de despliegue.
  if (permitirRemoto) return { permitido: true };
  return {
    permitido: false,
    motivo:
      `El backend configurado es ${host}, que no parece local. Si es tu ` +
      'servidor de pruebas, E2E_PERMITIR_HOST_REMOTO=1.',
  };
}

/** Cortar si el backend configurado no sirve para pruebas. */
export function exigirBackendDePruebas(raiz: string = process.cwd()): void {
  const encontrado = valorEfectivo('NEXT_PUBLIC_BASE_URL', raiz);
  const veredicto = sePuedeProbarContra(
    encontrado?.valor,
    process.env.E2E_PERMITIR_HOST_REMOTO === '1',
  );

  if (!veredicto.permitido) {
    // Decir en qué archivo está el valor: sin eso hay que buscarlo a mano
    // entre cuatro archivos, tres de los cuales suelen no existir.
    const donde = encontrado ? ` (el valor sale de ${encontrado.donde})` : '';
    throw new Error(
      `[e2e] No se corre contra este backend.\n\n${veredicto.motivo}${donde}\n`,
    );
  }
}
