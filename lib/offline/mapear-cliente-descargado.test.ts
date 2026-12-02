import type { OfflineCliente } from './offlineDb'
import {
  fusionarCliente,
  mapearClienteDescargado,
} from './mapear-cliente-descargado'

/**
 * Un delta no puede borrar lo que no sabe.
 *
 * ── El defecto que esto fija ──────────────────────────────────────────────
 *
 * El listado completo de clientes trae `rutaId`, `montoTotal`, `montoMora` y
 * `prestamosActivos`. El delta (`?desde=`) no: su `select` es escueto para no
 * reventar la memoria del servidor en cada sincronización.
 *
 * El mapeo los rellenaba con `|| 0` y `|| undefined`, y el almacén guarda con
 * `put`, que reemplaza el registro entero. Resultado medido leyendo el código
 * de las dos puntas: tras cualquier sincronización incremental, cada cliente
 * tocado quedaba con «$ 0» de deuda y sin ruta.
 *
 * Lo segundo es lo peor: la pantalla del cobrador sin conexión arma la jornada
 * con `offlineClientes.filter(c => c.rutaId === miRuta.id)`, así que esos
 * clientes DESAPARECÍAN de su lista, y sin red no hay forma de volver a
 * bajarlos.
 */
describe('mapear un cliente bajado', () => {
  const completo: OfflineCliente = {
    id: 'c-1',
    codigo: 'C1',
    dni: '123',
    nombres: 'Ana',
    apellidos: 'Pérez',
    telefono: '3001234567',
    direccion: 'Calle 1',
    correo: null,
    nivelRiesgo: 'VERDE',
    rutaId: 'ruta-9',
    prestamosActivos: 2,
    montoTotal: 1_200_000,
    montoMora: 57_143,
  }

  it('del listado completo guarda los importes tal cual', () => {
    const r = mapearClienteDescargado({
      id: 'c-1',
      codigo: 'C1',
      dni: '123',
      nombres: 'Ana',
      apellidos: 'Pérez',
      telefono: '3001234567',
      nivelRiesgo: 'VERDE',
      rutaId: 'ruta-9',
      prestamosActivos: 2,
      montoTotal: 1_200_000,
      montoMora: 57_143,
    })

    expect(r.montoTotal).toBe(1_200_000)
    expect(r.montoMora).toBe(57_143)
    expect(r.prestamosActivos).toBe(2)
    expect(r.rutaId).toBe('ruta-9')
  })

  it('un delta sin importes NO los incluye, en vez de ponerlos a cero', () => {
    /*
     * La comprobación central. Con `|| 0`, estas tres claves valían 0 y la
     * fusión las escribía encima de los valores buenos.
     */
    const r = mapearClienteDescargado({
      id: 'c-1',
      codigo: 'C1',
      dni: '123',
      nombres: 'Ana María',
      apellidos: 'Pérez',
      telefono: '3001234567',
      nivelRiesgo: 'VERDE',
      rutaId: 'ruta-9',
    })

    expect('montoTotal' in r).toBe(false)
    expect('montoMora' in r).toBe(false)
    expect('prestamosActivos' in r).toBe(false)
  })

  it('fusionado sobre lo guardado, la plata sobrevive al delta', () => {
    const delta = mapearClienteDescargado({
      id: 'c-1',
      codigo: 'C1',
      dni: '123',
      nombres: 'Ana María',
      apellidos: 'Pérez',
      telefono: '3009999999',
      nivelRiesgo: 'ROJO',
      rutaId: 'ruta-9',
    })

    const guardado = fusionarCliente(completo, delta)

    // Lo que el delta sí dijo, cambia.
    expect(guardado.nombres).toBe('Ana María')
    expect(guardado.telefono).toBe('3009999999')
    expect(guardado.nivelRiesgo).toBe('ROJO')
    // Lo que no dijo, se conserva. Esto es lo que se rompía.
    expect(guardado.montoTotal).toBe(1_200_000)
    expect(guardado.montoMora).toBe(57_143)
    expect(guardado.prestamosActivos).toBe(2)
  })

  it('y la ruta sobrevive, que es lo que lo sacaba de la jornada', () => {
    const delta = mapearClienteDescargado({
      id: 'c-1',
      codigo: 'C1',
      dni: '123',
      nombres: 'Ana',
      apellidos: 'Pérez',
      telefono: '3001234567',
      nivelRiesgo: 'VERDE',
      // Un servidor viejo, sin el `rutaId` del delta: la clave no viene.
    })

    expect('rutaId' in delta).toBe(false)
    expect(fusionarCliente(completo, delta).rutaId).toBe('ruta-9')
  })

  it('pero un «null» del servidor SÍ quita la ruta', () => {
    /*
     * El contraste necesario. Si conservar lo ausente también conservara lo
     * explícitamente vaciado, un cliente movido a otra ruta se quedaría en la
     * jornada del cobrador anterior para siempre.
     */
    const delta = mapearClienteDescargado({
      id: 'c-1',
      codigo: 'C1',
      dni: '123',
      nombres: 'Ana',
      apellidos: 'Pérez',
      telefono: '3001234567',
      nivelRiesgo: 'VERDE',
      rutaId: null,
    })

    expect('rutaId' in delta).toBe(true)
    expect(fusionarCliente(completo, delta).rutaId).toBeUndefined()
  })

  it('un cero de verdad sí se guarda', () => {
    /*
     * El otro lado de la regla: omitir lo ausente no puede acabar ignorando
     * un cero legítimo. Un cliente que acabó de pagar debe cero, y eso hay
     * que escribirlo encima del saldo viejo.
     */
    const delta = mapearClienteDescargado({
      id: 'c-1',
      codigo: 'C1',
      dni: '123',
      nombres: 'Ana',
      apellidos: 'Pérez',
      telefono: '3001234567',
      nivelRiesgo: 'VERDE',
      montoMora: 0,
      montoTotal: 0,
      prestamosActivos: 0,
    })

    const guardado = fusionarCliente(completo, delta)
    expect(guardado.montoMora).toBe(0)
    expect(guardado.montoTotal).toBe(0)
    expect(guardado.prestamosActivos).toBe(0)
  })

  it('un cliente nuevo se guarda sin inventarle importes', () => {
    const delta = mapearClienteDescargado({
      id: 'c-9',
      codigo: 'C9',
      dni: '999',
      nombres: 'Nuevo',
      apellidos: 'Cliente',
      telefono: '3000000000',
      nivelRiesgo: 'VERDE',
      rutaId: 'ruta-1',
    })

    const guardado = fusionarCliente(undefined, delta)

    /*
     * Sin previo no hay nada que conservar, y tampoco hay que inventar: la
     * pantalla tiene que poder distinguir «no se sabe» de «cero».
     */
    expect(guardado.montoMora).toBeUndefined()
    expect(guardado.rutaId).toBe('ruta-1')
  })

  it('un NaN o un null numérico no se cuelan como importe', () => {
    const delta = mapearClienteDescargado({
      id: 'c-1',
      codigo: 'C1',
      dni: '123',
      nombres: 'Ana',
      apellidos: 'Pérez',
      telefono: '3001234567',
      nivelRiesgo: 'VERDE',
      montoMora: Number.NaN,
      montoTotal: null,
    })

    expect('montoMora' in delta).toBe(false)
    expect('montoTotal' in delta).toBe(false)
    expect(fusionarCliente(completo, delta).montoMora).toBe(57_143)
  })
})
