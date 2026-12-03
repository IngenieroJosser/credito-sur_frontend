/**
 * Qué se baja automáticamente, por rol.
 *
 * ── Lo que había ──────────────────────────────────────────────────────────
 *
 * `downloadAll` bajaba los seis almacenes para los siete roles. Medido en el
 * navegador con una compilación de producción: un administrador que nunca sale
 * de la oficina se descargaba la cartera entera de la empresa al entrar, igual
 * que el cobrador que va a la calle.
 *
 * ── Lo que esta tabla NO hace ─────────────────────────────────────────────
 *
 * Quitar capacidades. Antes de decidir se rastreó quién LEE la copia local de
 * `clientes` y `prestamos`, y no es peso muerto para nadie: la leen la lista
 * de clientes (`ClientesFeature`), la de créditos (`ListadoPrestamos`), la
 * pantalla de cuentas vencidas y el modal de crear crédito, que son pantallas
 * COMPARTIDAS por varios roles. Si a un administrador se le quita la descarga,
 * al perder la señal esas listas le salen vacías en vez de viejas.
 *
 * Por eso aquí «no automático» significa **bajo demanda**, no «sin acceso
 * offline»: el botón de descargar de la cápsula offline pide la copia completa
 * (`completa: true`) y la tabla no lo estorba.
 *
 * ── Los almacenes pequeños van para todos ─────────────────────────────────
 *
 * `rutas`, `productos`, `cajas` y `usuarios` son decenas de filas. Lo que
 * pesa, medido, son `clientes` y `prestamos`: miles de filas y la deuda
 * completa de cada uno. Son los dos únicos que esta tabla gobierna.
 */

/** Los dos almacenes que de verdad cuestan. */
export const ALMACENES_PESADOS = ['clientes', 'prestamos'] as const
export type AlmacenPesado = (typeof ALMACENES_PESADOS)[number]

type Politica = {
  /** Si la copia pesada se baja sola al entrar. */
  automatica: boolean
  /** Por qué, para que la próxima persona no lo cambie a ciegas. */
  porque: string
}

const POLITICA: Record<string, Politica> = {
  COBRADOR: {
    automatica: true,
    porque: 'Trabaja en la calle y cobra sin señal: es el rol para el que existe lo offline.',
  },
  SUPERVISOR: {
    automatica: true,
    porque:
      'No es un rol de consulta: sale a cobrar en las rutas que lleva y el dinero entra a SU caja.',
  },
  COORDINADOR: {
    automatica: true,
    porque:
      'También registra pagos desde la vista de ruta, así que puede quedarse sin señal con dinero en mano.',
  },
  ADMIN: {
    automatica: false,
    porque: 'Trabaja en la oficina con conexión. La copia completa sigue disponible a petición.',
  },
  SUPER_ADMINISTRADOR: {
    automatica: false,
    porque: 'Consultas bajo demanda; no opera en campo.',
  },
  CONTADOR: {
    automatica: false,
    porque:
      'Lo que necesita son cajas y movimientos contables, que son almacenes pequeños y sí se bajan.',
  },
  PUNTO_DE_VENTA: {
    automatica: false,
    porque:
      'Lo suyo es catálogo e inventario (productos y cajas), que van en los almacenes pequeños.',
  },
}

/**
 * ¿Se baja sola la copia pesada para este rol?
 *
 * Un rol DESCONOCIDO baja todo. Es a propósito: si mañana se agrega un rol y
 * nadie actualiza esta tabla, el error debe ser «bajó más de lo necesario», no
 * «se quedó sin datos en la calle y nadie se enteró».
 */
export function bajaLaCopiaPesadaSola(rol?: string | null): boolean {
  if (!rol) return true
  const politica = POLITICA[String(rol).toUpperCase()]
  return politica ? politica.automatica : true
}

/** El motivo escrito, para el log. Vacío si el rol no está en la tabla. */
export function porqueDeLaPolitica(rol?: string | null): string {
  if (!rol) return ''
  return POLITICA[String(rol).toUpperCase()]?.porque ?? ''
}
