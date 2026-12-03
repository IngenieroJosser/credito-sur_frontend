/**
 * Borrar de la copia local lo que dejó de estar autorizado.
 *
 * ── El caso que esto cubre ────────────────────────────────────────────────
 *
 * El delta (`?desde=`) sabe decir dos cosas: «esto cambió» y «esto se borró».
 * Hay un tercer caso que no cubre, y es de aislamiento: **un registro puede
 * dejar de estar autorizado sin haber sido borrado**. Un cliente que se
 * reasigna a otra ruta sale del alcance del cobrador anterior, deja de
 * aparecer en su delta —porque ya no está en su scope— y nunca se borra, así
 * que su nombre, su dirección, su teléfono y su deuda se quedan en ese
 * teléfono indefinidamente.
 *
 * Tampoco sirve que el servidor avise de las bajas: al cambiar el cobrador de
 * una ruta, las filas de asignación pasan a apuntar al NUEVO cobrador, así que
 * del anterior no queda rastro que consultar. La comprobación fiable es al
 * revés: el dispositivo pregunta qué le corresponde (`GET
 * /clients/ids-autorizados`) y borra todo lo demás.
 *
 * ── Lo que esto NO toca ───────────────────────────────────────────────────
 *
 * La cola de operaciones pendientes. Un pago registrado sin señal vive en
 * `offlineQueue`, no en estos almacenes, y aquí no se escribe sobre ella:
 * podar nunca puede costar dinero sin enviar.
 */

export type RespuestaIdsAutorizados = {
  ids?: unknown
  total?: unknown
  generadoEn?: unknown
}

export type ResultadoPoda = {
  podados: number
  prestamosPodados: number
  /** Cuando no se podó, POR QUÉ. Que quede dicho en el log, no en silencio. */
  motivo?: string
}

type Dependencias = {
  /** Pide la lista autorizada. Devuelve `null` si no se pudo. */
  pedirIds: () => Promise<RespuestaIdsAutorizados | null>
  idsLocales: () => Promise<string[]>
  /** Los créditos locales, con el cliente al que pertenecen. */
  prestamosLocales: () => Promise<{ id: string; clienteId?: string | null }[]>
  borrar: (store: 'clientes' | 'prestamos', ids: string[]) => Promise<void>
  registrar?: (mensaje: string) => void
}

export async function podarLoNoAutorizado(deps: Dependencias): Promise<ResultadoPoda> {
  const log = deps.registrar ?? (() => {})
  const nada = (motivo: string): ResultadoPoda => {
    log(`[Offline Sync] Poda omitida: ${motivo}`)
    return { podados: 0, prestamosPodados: 0, motivo }
  }

  const respuesta = await deps.pedirIds()
  if (!respuesta) return nada('no se pudo pedir la lista autorizada')

  /*
   * La respuesta tiene que ser reconocible. Una lista vacía SÍ es una orden
   * válida —a quien le quitaron la ruta no le corresponde ningún cliente—,
   * pero un objeto sin `ids`, o con un `total` que no cuadra, es una respuesta
   * estropeada, y con eso no se borra nada.
   */
  const ids = respuesta.ids
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) {
    return nada('la lista autorizada no vino como lista de ids')
  }
  if (!Number.isSafeInteger(respuesta.total) || respuesta.total !== ids.length || new Set(ids).size !== ids.length) {
    return nada(
      'la lista autorizada no cuadra con su total o tiene duplicados',
    )
  }

  const autorizados = new Set(ids as string[])
  const sobran = (await deps.idsLocales()).filter((id) => !autorizados.has(id))
  const prestamos = (await deps.prestamosLocales())
    .filter((p) => p.clienteId && !autorizados.has(p.clienteId))
    .map((p) => p.id)

  // Primero los créditos: si se corta en medio, queda un cliente sin crédito
  // (incómodo) en vez de un crédito huérfano apuntando a un cliente que ya no
  // está (que es lo que rompe las pantallas).
  if (prestamos.length > 0) await deps.borrar('prestamos', prestamos)
  if (sobran.length > 0) await deps.borrar('clientes', sobran)
  if (sobran.length === 0 && prestamos.length === 0) return { podados: 0, prestamosPodados: 0 }

  log(
    `[Offline Sync] Poda: ${sobran.length} clientes y ${prestamos.length} créditos que ya no están autorizados se quitaron de la copia local.`,
  )
  return { podados: sobran.length, prestamosPodados: prestamos.length }
}
