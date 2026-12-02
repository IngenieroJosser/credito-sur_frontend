import type { OfflineCliente } from './offlineDb'

/**
 * Pasar un cliente recién bajado a la forma que guarda IndexedDB.
 *
 * ── Por qué existe este archivo ───────────────────────────────────────────
 *
 * Porque los dos endpoints no devuelven lo mismo, y el mapeo estaba escrito
 * como si sí:
 *
 *     montoTotal: c.montoTotal || 0,
 *     montoMora:  c.montoMora  || 0,
 *     rutaId:     c.rutaId || undefined,
 *
 * El listado completo trae esos tres campos. El delta (`?desde=`) NO: su
 * `select` es escueto a propósito, para no reventar la memoria del servidor
 * en cada sincronización. Así que cada cliente que llegaba por un delta se
 * guardaba con `montoTotal: 0`, `montoMora: 0` y sin ruta.
 *
 * Y como se guarda con `put`, que reemplaza el registro ENTERO, eso
 * sobrescribía los valores buenos que había dejado la descarga completa. Dos
 * daños distintos:
 *
 *   - La plata se ponía a cero. «$ 0» no se lee como «no se sabe», se lee
 *     como «no debe nada».
 *   - El cliente desaparecía de la jornada del cobrador, porque la pantalla
 *     sin conexión filtra su copia por `rutaId`
 *     (`offlineClientes.filter(c => c.rutaId === miRuta.id)`). Justo cuando
 *     no hay red para volver a bajarlo todo.
 *
 * ── La regla ──────────────────────────────────────────────────────────────
 *
 * Un campo que el servidor no mandó NO se escribe. No se pone a cero, no se
 * pone a `undefined`: no se incluye en el objeto. Así la fusión de
 * `saveManyConBorrados` conserva lo que ya había, y un `0` en la copia local
 * significa de verdad cero.
 *
 * `rutaId` es la excepción deliberada: cuando el servidor lo manda en `null`
 * —cliente sin asignación activa en esta ruta— sí hay que borrarlo, porque
 * eso es «ya no es de tu jornada». Null es un dato, ausente no.
 */

/** Lo que puede traer una fila de cliente, venga del listado o del delta. */
export type FilaDeClienteDescargado = {
  id?: string | null
  codigo?: string | null
  dni?: string | null
  nombres?: string | null
  apellidos?: string | null
  telefono?: string | null
  direccion?: string | null
  correo?: string | null
  nivelRiesgo?: string | null
  rutaId?: string | null
  prestamosActivos?: number | null
  montoTotal?: number | null
  montoMora?: number | null
}

/** Las claves numéricas, que son las que el delta no trae. */
const CLAVES_NUMERICAS = ['prestamosActivos', 'montoTotal', 'montoMora'] as const

/**
 * El registro a guardar, con SOLO las claves que la fila traía.
 *
 * `Partial` no es un descuido: es el contrato. Quien lo guarda tiene que
 * fusionarlo con lo que ya hubiera, no reemplazarlo.
 */
export function mapearClienteDescargado(
  fila: FilaDeClienteDescargado,
): Partial<OfflineCliente> & { id: string } {
  const registro: Partial<OfflineCliente> & { id: string } = {
    id: String(fila.id ?? ''),
    // Los de texto sí llegan en los dos endpoints, así que su valor por
    // omisión es seguro: una cadena vacía es una cadena vacía.
    codigo: fila.codigo || '',
    dni: fila.dni || '',
    nombres: fila.nombres || '',
    apellidos: fila.apellidos || '',
    telefono: fila.telefono || '',
    direccion: fila.direccion ?? null,
    correo: fila.correo ?? null,
    nivelRiesgo: fila.nivelRiesgo || 'MEDIO',
  }

  /*
   * `rutaId`: presente aunque venga en `null`. Un `null` del servidor dice
   * «este cliente ya no tiene asignación activa», y eso hay que aplicarlo;
   * ausente dice «no te he hablado de la ruta», y entonces se conserva.
   */
  if ('rutaId' in fila) {
    registro.rutaId = fila.rutaId ?? undefined
  }

  /*
   * Los importes y el recuento: solo si vienen con un número de verdad. Un
   * `null` aquí no se puede distinguir de «no lo sé», así que se omite y
   * manda lo que ya hubiera guardado.
   */
  for (const clave of CLAVES_NUMERICAS) {
    const valor = fila[clave]
    if (typeof valor === 'number' && Number.isFinite(valor)) {
      registro[clave] = valor
    }
  }

  return registro
}

/**
 * Fusionar un registro bajado con el que ya estaba guardado.
 *
 * Vive aquí, y no en el almacén, para que se pueda probar sin IndexedDB.
 * `previo` ausente = cliente nuevo, se guarda tal cual.
 */
export function fusionarCliente(
  previo: OfflineCliente | undefined,
  nuevo: Partial<OfflineCliente> & { id: string },
): Partial<OfflineCliente> & { id: string } {
  if (!previo) return nuevo
  return { ...previo, ...nuevo }
}
