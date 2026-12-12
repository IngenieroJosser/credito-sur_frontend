import * as fs from 'fs'
import * as path from 'path'

import { sinComentarios } from '@/lib/testing/sin-comentarios'

/**
 * Cuando cobra otro, la pantalla lo dice.
 *
 * ── Lo que pasa, medido ─────────────────────────────────────────────────────
 *
 * Un cliente puede ser visitado por su cobrador o por el supervisor de la ruta
 * —que también sale a cobrar—. Si cobra el supervisor,
 * `payments.service.ts` pisa el `cobradorId` del pago con el id del
 * supervisor. Lo hace en dos sitios, de forma explícita, descartando el
 * `cobradorId` que la propia pantalla del supervisor calcula y envía:
 *
 *     if (rolActor === RolUsuario.SUPERVISOR && actor?.id) {
 *       cobradorIdVal = actor.id;
 *     }
 *
 * Y tiene su razón: el efectivo entra a la caja del supervisor, no a la del
 * cobrador.
 *
 * **La meta de la ruta no se pierde.** El recaudo del día se calcula
 * filtrando por `prestamo.rutaId` y por la asignación del cliente a la ruta,
 * NO por `cobradorId` (`routes.service.ts`). Así que el avance de la ruta
 * cuenta ese pago igual. Lo que no lo cuenta es el informe por cobrador, y eso
 * es correcto: el dinero lo tiene el supervisor.
 *
 * ── Lo que faltaba ──────────────────────────────────────────────────────────
 *
 * Decirlo. El cobrador veía al cliente ya pagado, sin rastro de quién había
 * pasado por ahí, y su cifra por cobrador no cuadraba con el avance de su
 * ruta sin ninguna explicación en pantalla.
 *
 * Esta prueba vigila que el dato siga viajando y que la tarjeta lo enseñe.
 */

const RAIZ = path.join(__dirname, '..')

describe('el dato de quién cobró viaja hasta la pantalla', () => {
  it('el mapeador de visitas lo conserva', () => {
    const fuente = sinComentarios(
      fs.readFileSync(path.join(RAIZ, 'lib', 'ruta-visitas-mapper.ts'), 'utf8'),
    )

    expect(fuente).toContain('cobradoPor')
  })

  it('y el tipo de la visita lo declara', () => {
    /*
     * Declarado y no leído con un `as any`: en este proyecto lo que no está
     * declarado se pierde en silencio, y ya pasó con otros campos.
     */
    const fuente = fs.readFileSync(path.join(RAIZ, 'lib', 'types', 'cobranza.ts'), 'utf8')

    expect(fuente).toMatch(/cobradoPor\?:\s*\{[^}]*nombre/)
  })

  it('la tarjeta solo lo dice cuando NO es el cobrador de la ruta', () => {
    // Si lo dijera siempre, sería ruido en el 99% de las visitas.
    const fuente = sinComentarios(
      fs.readFileSync(
        path.join(RAIZ, 'components', 'dashboards', 'shared', 'CobradorElements.tsx'),
        'utf8',
      ),
    )

    expect(fuente).toMatch(/visita\.cobradoPor\.id !== visita\?\.cobradorId/)
    expect(fuente).toContain('lo cobró')
  })
})

// La acreditación del recaudo se verifica en payments/quien-cobro-se-dice.spec.ts
// del backend. Aquí se comprueba cómo se comunica en la interfaz.
describe('el pago recibido en la oficina se dice', () => {
  it('y la ayuda de la tarjeta explica los DOS casos, no solo el del supervisor', () => {
    const ayuda = fs.readFileSync(
      path.join(RAIZ, 'lib', 'ayudas', 'textos-de-ayuda.ts'),
      'utf8',
    )
    const texto = ayuda.split('cobradoPorOtro:')[1]?.slice(0, 600) || ''

    expect(texto).toContain('supervisor')
    expect(texto).toContain('oficina')
  })

  it('la oficina registra desde el modal y conserva la URL anterior', () => {
    const lista = sinComentarios(
      fs.readFileSync(path.join(RAIZ, 'components', 'clientes', 'ClientesFeature.tsx'), 'utf8'),
    )

    expect(lista).toMatch(/setClienteParaCobro\(cliente\)/)
    expect(lista).toMatch(/<PagoOficinaModal/)
    expect(lista).toMatch(/cobraEnOficina/)

    expect(
      fs.existsSync(
        path.join(RAIZ, 'app', 'admin', 'pagos', 'registrar', '[clienteId]', 'page.tsx'),
      ),
    ).toBe(true)
  })
})
