import { abrirVentana, avanzarVentana, idsReconciliables } from './cursor-cartera'

const corte = '2026-10-08T13:00:00.000Z'
const marca = '2026-10-08T12:00:00.000Z'

it('retoma el desempate exacto y solapa solamente al abrir otra ventana', () => {
  expect(abrirVentana({ desde: marca, id: 'cli-100', hasta: corte })).toEqual({
    desde: marca, id: 'cli-100', hasta: corte,
  })
  expect(abrirVentana({ desde: corte, id: '' })).toEqual({
    desde: '2026-10-08T12:59:00.000Z', id: '',
  })
})

it('avanza en dos filas con la misma fecha y rechaza una respuesta atrasada', () => {
  const a = { id: 'cli-a', actualizadoEn: marca }
  const b = { id: 'cli-b', actualizadoEn: marca }
  const cursor = avanzarVentana(abrirVentana(), corte, [a], 1)
  expect(avanzarVentana(cursor, corte, [b], 1)).toEqual({ desde: marca, id: b.id, hasta: corte })
  expect(() => avanzarVentana(cursor, corte, [a], 1)).toThrow()
  expect(() => avanzarVentana(cursor, marca, [], 1)).toThrow()
})

it('no calcula altas ni bajas con un manifiesto incompleto', () => {
  expect(idsReconciliables({ ids: ['cli-a', 'cli-b'], total: 2 })).toEqual(new Set(['cli-a', 'cli-b']))
  expect(idsReconciliables({ ids: ['cli-a', 'cli-a'], total: 2 })).toBeNull()
  expect(idsReconciliables({ ids: [], total: 1 })).toBeNull()
})
