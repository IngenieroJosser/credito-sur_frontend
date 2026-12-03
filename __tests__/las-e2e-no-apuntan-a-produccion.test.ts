import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { CLAVES_DE_API, exigirQueTodoSeaLocal } from '../e2e/solo-en-local'

/**
 * La guarda que impide que las pruebas E2E escriban en produccion.
 *
 * Vive en `e2e/`, que Jest ignora (`testPathIgnorePatterns`), asi que la
 * prueba de la guarda tiene que estar aqui. Y hace falta: la guarda es lo
 * unico que separa un `npm run e2e` con el `.env.local` equivocado de unos
 * pagos escritos en la base de la financiera.
 *
 * Lo que mas importa es el tercer caso: la URL de produccion en `.env.local`.
 * Ese archivo lo lee Next en el proceso hijo, no la configuracion de
 * Playwright, asi que una guarda que solo mirara `process.env` lo dejaria
 * pasar -y es el unico camino por el que esto ha pasado de verdad-.
 */

const LOCAL = 'http://localhost:3000'

function carpetaConEnv(contenido: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guarda-e2e-'))
  fs.writeFileSync(path.join(dir, '.env.local'), contenido, 'utf8')
  return dir
}

function carpetaVacia(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'guarda-e2e-'))
}

describe('las pruebas E2E no pueden apuntar a produccion', () => {
  const guardado = { ...process.env }

  beforeEach(() => {
    for (const clave of CLAVES_DE_API) delete process.env[clave]
    delete process.env.E2E_DESTINOS_AUTORIZADOS
  })

  afterEach(() => {
    process.env = { ...guardado }
  })

  it('con todo en local, deja correr', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    expect(() => exigirQueTodoSeaLocal(LOCAL, carpetaVacia())).not.toThrow()
  })

  it('acepta las cuatro formas de decir «esta maquina»', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    for (const url of [
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://[::1]:3000',
      'http://0.0.0.0:3000',
    ]) {
      expect(() => exigirQueTodoSeaLocal(url, carpetaVacia())).not.toThrow()
    }
  })

  it('para la app apuntada a un servidor remoto', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    expect(() => exigirQueTodoSeaLocal('https://credisur.example.com', carpetaVacia())).toThrow(
      /no estan autorizadas/,
    )
  })

  it('para la API de produccion escrita en .env.local, y dice el archivo', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL
    const dir = carpetaConEnv(
      '# comentario\nNEXT_PUBLIC_BASE_URL=https://credito-sur-backend.onrender.com/api-credisur\n',
    )
    try {
      exigirQueTodoSeaLocal(LOCAL, dir)
      throw new Error('tenia que haber lanzado')
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e)
      expect(mensaje).toContain('no estan autorizadas')
      expect(mensaje).toContain('NEXT_PUBLIC_BASE_URL')
      expect(mensaje).toContain('.env.local')
      expect(mensaje).toContain('onrender.com')
    }
  })

  it('vigila las cuatro variables con que el navegador elige la API', () => {
    for (const clave of [
      'NEXT_PUBLIC_BASE_URL',
      'NEXT_PUBLIC_API_URL',
      'NEXT_PUBLIC_BACKEND_URL',
      'NEXT_PUBLIC_LOCAL_URL',
    ]) {
      const dir = carpetaConEnv(`${clave}=https://ajeno.example.com\n`)
      expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).toThrow(new RegExp(clave))
    }
  })

  it('el entorno del proceso manda sobre el archivo', () => {
    // Como en Next: lo que se pasa en la linea de comandos pisa al archivo.
    const dir = carpetaConEnv('NEXT_PUBLIC_BASE_URL=https://produccion.example.com\n')
    process.env.NEXT_PUBLIC_BASE_URL = 'http://localhost:3001/api-credisur'
    expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).not.toThrow()
  })

  it('protege también la URL que se incrusta en next build', () => {
    const dir = carpetaConEnv('NEXT_PUBLIC_BASE_URL=http://localhost:3001\n')
    fs.writeFileSync(path.join(dir, '.env.production.local'),
      'NEXT_PUBLIC_BASE_URL=https://credito-sur-backend.onrender.com\n')
    expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).toThrow(/\.env\.production\.local/)
  })

  it('una URL ilegible no se declara segura', () => {
    const dir = carpetaConEnv('NEXT_PUBLIC_BASE_URL=esto-no-es-una-url\n')
    delete process.env.NEXT_PUBLIC_BASE_URL
    expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).toThrow(/no estan autorizadas/)
  })

  it('el antiguo permiso remoto no autoriza destinos', () => {
    const dir = carpetaConEnv('NEXT_PUBLIC_BASE_URL=https://pruebas.example.com\n')
    process.env.E2E_PERMITIR_HOST_REMOTO = 'si'
    expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).toThrow()
    process.env.E2E_PERMITIR_HOST_REMOTO = '1'
    expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).toThrow()
  })

  it('usa la lista explicita de lib/backend-de-pruebas, con la LAN FUERA', () => {
    /*
     * Esta prueba decia lo contrario hace un rato, y el cambio es deliberado:
     * una direccion privada de LAN no demuestra que un servidor sea de
     * pruebas, porque la infraestructura de contingencia esta en esa misma
     * red y habla con la base de verdad.
     *
     * El sitio donde vive la lista es `AUTORIZADOS_POR_OMISION` en
     * lib/backend-de-pruebas.ts, y vale para las dos guardas a la vez. Quien
     * tenga un servidor de pruebas propio lo añade con
     * `E2E_DESTINOS_AUTORIZADOS`, y aun asi tiene que pasar la comprobacion
     * de identidad contra `/health`.
     */
    delete process.env.NEXT_PUBLIC_BASE_URL
    for (const lan of ['http://192.168.1.50:3001', 'http://10.0.0.5:3001']) {
      const dir = carpetaConEnv(`NEXT_PUBLIC_BASE_URL=${lan}\n`)
      expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).toThrow(/no estan autorizadas/)
    }

    // Y lo que esa regla prohibe sigue prohibido por aqui.
    const render = carpetaConEnv(
      'NEXT_PUBLIC_BASE_URL=https://credito-sur-backend.onrender.com\n',
    )
    expect(() => exigirQueTodoSeaLocal(LOCAL, render)).toThrow(/onrender/)

    // Y añadido a mano, entra: la lista es explicita, no adivinada.
    process.env.E2E_DESTINOS_AUTORIZADOS = 'http://192.168.1.50:3001'
    try {
      const dir = carpetaConEnv('NEXT_PUBLIC_BASE_URL=http://192.168.1.50:3001\n')
      expect(() => exigirQueTodoSeaLocal(LOCAL, dir)).not.toThrow()
    } finally {
      delete process.env.E2E_DESTINOS_AUTORIZADOS
    }
  })
})
