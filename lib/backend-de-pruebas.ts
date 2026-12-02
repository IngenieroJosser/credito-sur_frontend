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
 */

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
export function exigirBackendDePruebas(): void {
  const veredicto = sePuedeProbarContra(
    process.env.NEXT_PUBLIC_BASE_URL,
    process.env.E2E_PERMITIR_HOST_REMOTO === '1',
  );

  if (!veredicto.permitido) {
    throw new Error(
      `[e2e] No se corre contra este backend.\n\n${veredicto.motivo}\n`,
    );
  }
}
