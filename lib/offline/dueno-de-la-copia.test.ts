import { decidirSobreLaCopia, firmaDelAlcance } from './dueno-de-la-copia'

it('una revocación cambia el alcance de lectura aun sin cambiar de cuenta', () => {
  const antes = firmaDelAlcance({ rol: 'ADMIN', permisos: ['clientes', 'prestamos'] })
  expect(firmaDelAlcance({ rol: 'ADMIN', permisos: ['prestamos', 'clientes'] })).toBe(antes)
  expect(firmaDelAlcance({ rol: 'ADMIN', permisos: ['clientes'] })).not.toBe(antes)
  expect(firmaDelAlcance({ rol: 'COORDINADOR', permisos: ['clientes', 'prestamos'] })).not.toBe(antes)
})

/**
 * La copia local tiene un dueño, y lo que no es tuyo no se queda.
 *
 * ── El agujero que esto cierra ────────────────────────────────────────────
 *
 * Al cerrar sesión la copia no se borra: se programa una purga para 8 h
 * después, a propósito, para que quien vuelva no tenga que descargarlo todo.
 * Y la copia no guardaba de quién era. En un aparato compartido -lo normal en
 * este negocio- eso significaba:
 *
 *   el cobrador A sincroniza su ruta → cierra sesión → el cobrador B entra
 *   diez minutos después → la sincronización de B ve un cursor guardado, va
 *   en modo incremental y FUSIONA su delta sobre los 500 clientes de A.
 *
 * B acababa con la cartera de A en su teléfono y nada avisaba, porque para el
 * código era una copia válida con un cursor válido.
 */
describe('de quien es la copia local', () => {
  it('el mismo usuario sigue con su copia', () => {
    expect(decidirSobreLaCopia('u-1', 'u-1', true)).toBe('continuar')
  })

  it('OTRO usuario invalida la copia: es el caso del aparato compartido', () => {
    expect(decidirSobreLaCopia('u-1', 'u-2', true)).toBe('invalidar')
  })

  it('sin dueño y sin datos es un estreno, no hay nada que borrar', () => {
    expect(decidirSobreLaCopia(null, 'u-1', false)).toBe('estrenar')
  })

  it('sin dueño PERO con datos se invalida: no se sabe de quien son', () => {
    /*
     * El caso de la copia anterior a que esto existiera. Tratarlo como
     * estreno dejaría la cartera del dueño anterior en el aparato de quien
     * entre, una última vez. Cuesta una descarga completa y se cierra.
     */
    expect(decidirSobreLaCopia(null, 'u-1', true)).toBe('invalidar')
    expect(decidirSobreLaCopia(undefined, 'u-1', true)).toBe('invalidar')
    expect(decidirSobreLaCopia('', 'u-1', true)).toBe('invalidar')
  })

  it('sin usuario actual NO se borra nada', () => {
    /*
     * El contraste que evita el daño opuesto. Una llamada antes de que la
     * sesión esté leída tendría `usuarioActual` vacío; borrar ahí dejaría al
     * cobrador sin datos en la calle, que es peor que esperar.
     */
    expect(decidirSobreLaCopia('u-1', null, true)).toBe('continuar')
    expect(decidirSobreLaCopia('u-1', undefined, true)).toBe('continuar')
    expect(decidirSobreLaCopia('u-1', '', true)).toBe('continuar')
  })

  it('distingue por id, no por parecido', () => {
    /*
     * Un piso contra una comparación laxa: dos ids que empiezan igual son dos
     * personas distintas.
     */
    expect(decidirSobreLaCopia('u-1', 'u-10', true)).toBe('invalidar')
    expect(decidirSobreLaCopia('U-1', 'u-1', true)).toBe('invalidar')
  })
})
