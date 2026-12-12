/**
 * Quién puede elegir la FECHA EFECTIVA de una operación.
 *
 * ── Por qué hace falta elegirla ─────────────────────────────────────────────
 *
 * En Credisur hay operaciones que se hacen un día y se registran al siguiente:
 * el dinero se recibió el lunes y la oficina lo anota el martes. Son dos fechas
 * distintas y las dos importan.
 *
 *   fecha efectiva  `Pago.fechaPago`    el día en que se recibió el dinero.
 *                                       Es la que usan los reportes, el
 *                                       dashboard y el recaudo del día, y la
 *                                       que decide qué cuotas eran exigibles.
 *   fecha de registro `Pago.creadoEn`   el día en que alguien lo teclo. No se
 *                                       toca nunca: es la pista de auditoría.
 *   última modificación `Pago.actualizadoEn`
 *   quién lo registró  queda en la auditoría (`REGISTRAR_PAGO`), con el actor
 *                      real, que puede no ser el cobrador acreditado.
 *
 * ── Por qué el cobrador no la elige ─────────────────────────────────────────
 *
 * Porque no le hace falta y porque sería la forma más fácil de mover dinero de
 * un cierre de caja a otro. Al cobrador sin señal se le ESTAMPA la fecha del
 * momento en que recibió el dinero (`pagos-service.ts`, al encolar), así que su
 * operación del lunes sincronizada el miércoles sigue siendo del lunes sin que
 * él teclee nada.
 *
 * ── Lo que decide de verdad es el backend ───────────────────────────────────
 *
 * `payments.service.ts` → `validarFechaEfectiva` rechaza, para cualquier rol,
 * la fecha posterior a hoy y la anterior al inicio del crédito. Esta lista solo
 * evita ofrecer un campo a quien no debe usarlo; no es la validación.
 */
export const ROLES_QUE_ELIGEN_FECHA_EFECTIVA = [
  'SUPER_ADMINISTRADOR',
  'ADMIN',
  'COORDINADOR',
  'SUPERVISOR',
] as const

export const puedeElegirFechaEfectiva = (
  rol: string | null | undefined,
): boolean =>
  !!rol &&
  (ROLES_QUE_ELIGEN_FECHA_EFECTIVA as readonly string[]).includes(
    String(rol).toUpperCase(),
  )
