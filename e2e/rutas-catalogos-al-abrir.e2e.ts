import { createHmac, randomBytes } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('el listado de rutas no espera los catálogos del formulario', async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin
  const usuario = { id: 'fixture-rutas', nombres: 'Prueba', apellidos: 'Local', rol: 'SUPER_ADMINISTRADOR', permisos: [] }
  const claims = { sub: usuario.id, rol: usuario.rol, exp: Math.floor(Date.now() / 1000) + 600 }
  const formato = [{ alg: 'HS256', typ: 'JWT' }, claims]
    .map((parte) => Buffer.from(JSON.stringify(parte)).toString('base64url')).join('.')
  const token = formato + '.' + createHmac('sha256', randomBytes(32)).update(formato).digest('base64url')
  await context.addCookies([
    { name: 'token', value: token, url: origin },
    { name: 'user_role', value: usuario.rol, url: origin },
  ])
  await page.addInitScript(({ usuario, token }) => {
    localStorage.setItem('user', JSON.stringify(usuario))
    localStorage.setItem('token', token)
  }, { usuario, token })
  const catalogos = new Set<string>()
  await context.route('**/api-credisur/**', async (route) => {
    const { pathname } = new URL(route.request().url())
    if (/\/routes\/(cobradores|supervisores|coordinadores)$/.test(pathname)) {
      catalogos.add(pathname.split('/').at(-1)!)
      await route.fulfill({ json: [{ id: 'persona-local', nombre: 'Persona local' }] })
      return
    }
    if (pathname.endsWith('/routes')) {
      await route.fulfill({ json: { data: [{
        id: 'ruta-local', nombre: 'Ruta de prueba', codigo: 'RT-LOCAL',
        estado: 'ACTIVA', activa: true, zona: 'Centro', cobradorId: 'persona-local',
        cobrador: 'Persona local', clientesAsignados: 1, clientesNuevos: 0,
        metaDelDia: 100, cobranzaDelDia: 0, activadaHoy: true,
      }], meta: { total: 1, skip: 0, take: 1 } } })
      return
    }
    if (pathname.endsWith('/routes/daily-visits/batch')) {
      await route.fulfill({ json: {} })
      return
    }
    await route.fulfill({ json: [] })
  })
  await page.goto('/rutas')
  await expect(page.getByText('Ruta de prueba', { exact: true }).first()).toBeVisible()
  expect([...catalogos]).toEqual([])
  await page.getByRole('button', { name: 'Nueva Ruta' }).click()
  await expect.poll(() => [...catalogos].sort()).toEqual(['cobradores', 'coordinadores', 'supervisores'])
})
