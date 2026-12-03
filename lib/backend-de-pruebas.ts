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
 * no autorizado. Un dominio propio exige autorización explícita e identidad
 * verificable en /health.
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

export const MODOS_NEXT_E2E = ['development', 'production'] as const;

/**
 * El valor efectivo de una variable: primero el entorno del proceso, luego los
 * archivos en el orden en que Next los aplica. Devuelve también DE DÓNDE sale,
 * porque un mensaje que no dice el archivo no sirve para arreglarlo.
 */
export function valorEfectivo(
  clave: string,
  raiz: string = process.cwd(),
  modo: (typeof MODOS_NEXT_E2E)[number] = 'development',
): { valor: string; donde: string } | null {
  const delProceso = process.env[clave];
  if (delProceso) return { valor: delProceso, donde: 'el entorno' };

  for (const archivo of [`.env.${modo}.local`, '.env.local', `.env.${modo}`, '.env']) {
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

/*
 * ── Lista explícita, y la LAN fuera de ella ───────────────────────────────
 *
 * Antes esto permitía `10.x`, `192.168.x` y `172.16-31.x` «porque el servidor
 * de contingencia de la oficina es un caso legítimo». Es justo al revés: que
 * el servidor de contingencia viva en esa red es la razón para NO permitirla,
 * porque habla con la base de verdad y desde el portátil de quien programa
 * tiene exactamente el mismo aspecto que un servidor de pruebas.
 *
 * Una dirección no demuestra de quién es la base. Así que quedan dos llaves,
 * y hacen falta las dos:
 *
 *   1. el destino está en esta lista, o añadido a mano en
 *      `E2E_DESTINOS_AUTORIZADOS` (orígenes separados por comas);
 *   2. el backend se identifica como entorno de pruebas, que es lo que
 *      comprueba `exigirEntornoDePruebasVerificado` contra `/health`.
 *
 * La primera es barata y se puede equivocar; la segunda no depende de cómo se
 * escriba la URL, sino de que alguien haya declarado ese servidor como de
 * pruebas con `CREDISUR_ENTORNO=pruebas`, que en producción no existe.
 */
const AUTORIZADOS_POR_OMISION = [
  'localhost',
  '127.0.0.1',
  '[::1]',
  '::1',
  '0.0.0.0',
  // Desde dentro de un contenedor, la máquina anfitriona: es el mismo equipo.
  'host.docker.internal',
];

/** Lo que alguien añadió a mano, por si hay un servidor de pruebas propio. */
function autorizadosAMano(): string[] {
  return (process.env.E2E_DESTINOS_AUTORIZADOS ?? '')
    .split(',')
    .map((trozo) => trozo.trim().toLowerCase())
    .filter(Boolean)
    .map((destino) => {
      // Se acepta tanto `pruebas.interno:3001` como la URL entera.
      try {
        return new URL(
          destino.includes('://') ? destino : `http://${destino}`,
        ).origin;
      } catch {
        return '';
      }
    }).filter(Boolean);
}

/** Los destinos autorizados ahora mismo, para poder enseñarlos en un mensaje. */
export function destinosAutorizados(): string[] {
  return [...AUTORIZADOS_POR_OMISION, ...autorizadosAMano()];
}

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

  let destino: URL;
  try {
    destino = new URL(url.includes('://') ? url : `http://${url}`);
    if (!['http:', 'https:'].includes(destino.protocol) || destino.username || destino.password) {
      throw new Error('URL no admitida');
    }
  } catch {
    return {
      permitido: false,
      motivo: `NEXT_PUBLIC_BASE_URL no es una URL valida: "${url}".`,
    };
  }

  const host = destino.hostname.toLowerCase();
  if (PROHIBIDOS.some((patron) => patron.test(host))) {
    return {
      permitido: false,
      motivo: `El backend configurado es ${host}, que es un host de despliegue prohibido. Las pruebas registran pagos de prueba.`,
    };
  }
  if (destinosAutorizados().some((entrada) => entrada === host || entrada === destino.origin)) {
    return { permitido: true };
  }

  // Un host que no está en la lista. Aquí caen también las direcciones de LAN,
  // a propósito: ver el comentario de AUTORIZADOS_POR_OMISION.
  return {
    permitido: false,
    motivo:
      `El backend configurado es ${host}, que no está en la lista de destinos ` +
      `autorizados (${destinosAutorizados().join(', ')}). Una dirección de ` +
      'red privada no demuestra que la base sea de pruebas: el servidor de ' +
      'contingencia de la oficina está en esa misma red y habla con la base ' +
      'de verdad. Si ese servidor SÍ es de pruebas, añádelo a mano en ' +
      'E2E_DESTINOS_AUTORIZADOS y declara el backend con ' +
      'CREDISUR_ENTORNO=pruebas, que es lo que se comprueba luego contra ' +
      '/health.',
  };
}

/**
 * La segunda llave: que el backend diga que es de pruebas.
 *
 * ── Por qué no basta con la lista ─────────────────────────────────────────
 *
 * La lista mira cómo está escrita la URL, y eso no dice nada de la base que
 * hay detrás: `127.0.0.1:3001` puede ser un túnel, y una dirección de LAN
 * puede ser el servidor de contingencia. Lo único que lo demuestra es que
 * alguien haya declarado ese servidor como de pruebas —`CREDISUR_ENTORNO=pruebas`,
 * que en producción no existe— y que el propio servidor lo diga.
 *
 * Por omisión el campo es `null`, así que un backend viejo que no conozca el
 * marcador tampoco pasa. Es a propósito: el valor seguro tiene que ser el que
 * sale sin configurar nada, porque si no la guarda se pierde en el primer
 * despliegue.
 */
export async function exigirEntornoDePruebasVerificado(
  baseApi: string,
  pedir: (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>,
): Promise<void> {
  const permitido = sePuedeProbarContra(baseApi);
  if (!permitido.permitido) throw new Error(permitido.motivo);

  const raiz = baseApi.replace(/\/+$/, '');
  const url = `${raiz}${raiz.endsWith('/api-credisur') ? '' : '/api-credisur'}/health`;

  let cuerpo: unknown;
  try {
    const respuesta = await pedir(url);
    if (!respuesta.ok) throw new Error('respuesta no ok');
    cuerpo = await respuesta.json();
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    throw new Error(
      `[e2e] No se pudo comprobar qué entorno es ${url} (${detalle}).\n\n` +
        'Las pruebas no corren contra un backend que no se identifica: si no ' +
        'se sabe de quién es la base, no se le escriben pagos. Levanta el ' +
        'backend de pruebas con CREDISUR_ENTORNO=pruebas.\n',
    );
  }

  const entorno = (cuerpo as { entorno?: unknown } | null)?.entorno;
  const base = (cuerpo as { baseDeDatos?: unknown } | null)?.baseDeDatos;
  if (entorno !== 'pruebas') {
    throw new Error(
      `[e2e] ${url} no se declara entorno de pruebas (entorno=${JSON.stringify(entorno ?? null)}` +
        `${base ? `, base=${String(base)}` : ''}).\n\n` +
        'Estas pruebas registran pagos, cierran rutas y recolectan dinero. ' +
        'Para que corran, ese backend tiene que arrancar con ' +
        'CREDISUR_ENTORNO=pruebas, y eso en producción no está puesto.\n',
    );
  }
  const bases = ['credito_sur_test', 'fase3_pruebas',
    ...(process.env.E2E_BASES_AUTORIZADAS ?? '').split(',').map((nombre) => nombre.trim()).filter(Boolean)];
  if (typeof base !== 'string' || !bases.includes(base)) {
    throw new Error('[e2e] El entorno no identifica una base autorizada para pruebas. Revisa E2E_BASES_AUTORIZADAS.');
  }
}

/** Cortar si el backend configurado no sirve para pruebas. */
export function exigirBackendDePruebas(raiz: string = process.cwd()): void {
  const encontrado = valorEfectivo('NEXT_PUBLIC_BASE_URL', raiz);
  const veredicto = sePuedeProbarContra(encontrado?.valor);

  if (!veredicto.permitido) {
    // Decir en qué archivo está el valor: sin eso hay que buscarlo a mano
    // entre cuatro archivos, tres de los cuales suelen no existir.
    const donde = encontrado ? ` (el valor sale de ${encontrado.donde})` : '';
    throw new Error(
      `[e2e] No se corre contra este backend.\n\n${veredicto.motivo}${donde}\n`,
    );
  }
}
