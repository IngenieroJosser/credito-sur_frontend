import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  exigirBackendDePruebas,
  sePuedeProbarContra,
  valorEfectivo,
} from './backend-de-pruebas'

/**
 * Las pruebas no pueden hablar con el backend de producción.
 *
 * ── Por qué esta guarda existe ────────────────────────────────────────────
 *
 * `lib/api/baseUrl.ts` cae al backend público cuando falta
 * `NEXT_PUBLIC_BASE_URL` y `NODE_ENV` es `production`. Esa variable vive en
 * `.env.local`, que está en `.gitignore`. Y lo offline hay que probarlo con
 * `build` + `start` —el service worker está deshabilitado en desarrollo—, o
 * sea justo con `NODE_ENV=production`.
 *
 * Así que en una máquina recién clonada, correr las pruebas de PWA apunta a
 * producción sin que nada lo avise. Y `jornada-simultanea.e2e.ts` entra con
 * los siete roles a la vez —«siete autenticaciones concurrentes», lo dice el
 * propio archivo— mientras `caos-dinero.e2e.ts` registra pagos.
 *
 * Siete inicios de sesión simultáneos son exactamente lo que medimos que
 * dejaba el contenedor de Render a nueve megas de su límite de 512 MB.
 */
describe('no apuntar a produccion', () => {
  it('sin variable configurada, no se corre', () => {
    /*
     * Este es el caso peligroso, porque es el que NO se nota: nadie escribió
     * «apunta a Render», simplemente falta el archivo.
     */
    const veredicto = sePuedeProbarContra(undefined)

    expect(veredicto.permitido).toBe(false)
    // Y el motivo tiene que decir qué hacer, no solo que no.
    expect(veredicto.motivo).toContain('NEXT_PUBLIC_BASE_URL')
    expect(veredicto.motivo).toContain('127.0.0.1')
  })

  it('un host de despliegue se rechaza', () => {
    for (const url of [
      'https://credito-sur-backend.onrender.com',
      'https://credito-sur-backend.onrender.com/api-credisur',
      'https://algo.vercel.app',
    ]) {
      expect(sePuedeProbarContra(url).permitido).toBe(false)
    }
  })

  it('el motivo dice lo que estas pruebas le harian a esa base', () => {
    const { motivo } = sePuedeProbarContra(
      'https://credito-sur-backend.onrender.com',
    )

    // Lo que importa que lea quien lanzó las pruebas por costumbre.
    expect(motivo).toMatch(/pagos/)
    expect(motivo).toMatch(/E2E_PERMITIR_HOST_REMOTO/)
  })

  it('lo local se permite', () => {
    for (const url of [
      'http://127.0.0.1:3001',
      'http://localhost:3001/api-credisur',
      'http://host.docker.internal:3001',
      // La LAN de la oficina: el servidor de contingencia es legitimo.
      'http://192.168.1.50:3001',
      'http://10.0.0.5:3001',
      'http://172.20.1.3:3001',
    ]) {
      expect(sePuedeProbarContra(url)).toEqual({ permitido: true })
    }
  })

  it('un host que no parece local tampoco pasa solo', () => {
    /*
     * Prefiere el falso positivo. Un dominio propio de pruebas es posible,
     * pero correr contra algo que no se sabe qué es merece una decision
     * escrita a mano.
     */
    expect(sePuedeProbarContra('https://pruebas.ejemplo.com').permitido).toBe(
      false,
    )
    expect(
      sePuedeProbarContra('https://pruebas.ejemplo.com', true).permitido,
    ).toBe(true)
  })

  it('el permiso explicito abre incluso el host de despliegue', () => {
    expect(
      sePuedeProbarContra('https://credito-sur-backend.onrender.com', true)
        .permitido,
    ).toBe(true)
  })

  it('una URL ilegible no se cuela por el hueco', () => {
    /*
     * El piso: si `new URL` lanzara y la guarda lo tragara devolviendo
     * `permitido: true`, una variable mal escrita abriria la puerta en vez de
     * cerrarla.
     */
    expect(sePuedeProbarContra('esto no es una url ::://').permitido).toBe(
      false,
    )
    expect(sePuedeProbarContra('   ').permitido).toBe(false)
  })
})

/**
 * La guarda tiene que LEER los archivos `.env`.
 *
 * Medido el 2026-12-03: con `NEXT_PUBLIC_BASE_URL=http://127.0.0.1:3001` en
 * `.env.local` —la configuración que documenta el propio repo— la suite entera
 * se cortaba con «No hay NEXT_PUBLIC_BASE_URL configurada». La variable
 * estaba; quien no la veía era la guarda: `globalSetup` de Playwright corre en
 * Node pelado, y los archivos `.env` los carga Next en el proceso hijo.
 *
 * Y el mismo hueco dejaba pasar el único caso que ha ocurrido de verdad: la
 * URL de Render escrita en ese mismo archivo, que tampoco habría visto. O sea
 * que fallaba por los dos lados: cortaba lo bueno y dejaba pasar lo malo.
 */
describe('el valor sale de los archivos .env, no solo del entorno', () => {
  const guardado = { ...process.env }

  function carpetaConEnv(contenido: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backend-pruebas-'))
    fs.writeFileSync(path.join(dir, '.env.local'), contenido, 'utf8')
    return dir
  }

  afterEach(() => {
    process.env = { ...guardado }
  })

  it('un backend local escrito en .env.local deja correr', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    const dir = carpetaConEnv(
      '# el backend corre en el 3001\nNEXT_PUBLIC_BASE_URL=http://127.0.0.1:3001\n',
    )
    expect(() => exigirBackendDePruebas(dir)).not.toThrow()
  })

  it('el de produccion escrito en .env.local corta, y el motivo dice el archivo', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    const dir = carpetaConEnv(
      'NEXT_PUBLIC_BASE_URL=https://credito-sur-backend.onrender.com\n',
    )
    expect(() => exigirBackendDePruebas(dir)).toThrow(/onrender\.com/)
    expect(() => exigirBackendDePruebas(dir)).toThrow(/\.env\.local/)
  })

  it('sin variable en ninguna parte sigue cortando', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'backend-pruebas-'))
    expect(() => exigirBackendDePruebas(vacia)).toThrow(/NEXT_PUBLIC_BASE_URL/)
  })

  it('el entorno del proceso manda sobre el archivo, como en Next', () => {
    const dir = carpetaConEnv(
      'NEXT_PUBLIC_BASE_URL=https://credito-sur-backend.onrender.com\n',
    )
    process.env.NEXT_PUBLIC_BASE_URL = 'http://127.0.0.1:3001'
    expect(valorEfectivo('NEXT_PUBLIC_BASE_URL', dir)).toEqual({
      valor: 'http://127.0.0.1:3001',
      donde: 'el entorno',
    })
    expect(() => exigirBackendDePruebas(dir)).not.toThrow()
  })

  it('ignora comentarios y comillas, y respeta el orden de los archivos', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    const dir = carpetaConEnv(
      '#NEXT_PUBLIC_BASE_URL=https://trampa.onrender.com\nNEXT_PUBLIC_BASE_URL="http://localhost:3001"\n',
    )
    // `.env` existe tambien, y manda menos que `.env.local`.
    fs.writeFileSync(
      path.join(dir, '.env'),
      'NEXT_PUBLIC_BASE_URL=https://credito-sur-backend.onrender.com\n',
      'utf8',
    )
    expect(valorEfectivo('NEXT_PUBLIC_BASE_URL', dir)).toEqual({
      valor: 'http://localhost:3001',
      donde: '.env.local',
    })
    expect(() => exigirBackendDePruebas(dir)).not.toThrow()
  })
})
