import { operacionesDeUsuario } from './offlineQueue'

it('oculta la cola ajena sin retirar ninguna operación pendiente', () => {
  const cola = [
    { userId: 'cobrador-a', id: 'pago-a' },
    { userId: 'cobrador-b', id: 'pago-b' },
  ]
  expect(operacionesDeUsuario(cola, 'cobrador-b')).toEqual([cola[1]])
  expect(operacionesDeUsuario(cola, null)).toEqual([])
  expect(operacionesDeUsuario(cola, 'cobrador-a')).toEqual([cola[0]])
  expect(cola).toHaveLength(2)
})
