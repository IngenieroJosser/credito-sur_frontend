import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  exigirBackendDePruebas,
  exigirEntornoDePruebasVerificado,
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
    expect(motivo).toMatch(/host de despliegue prohibido/)
  })

  it('lo que esta en la lista explicita se permite', () => {
    for (const url of [
      'http://127.0.0.1:3001',
      'http://localhost:3001/api-credisur',
      'http://host.docker.internal:3001',
      'http://[::1]:3001',
      'http://0.0.0.0:3001',
    ]) {
      expect(sePuedeProbarContra(url)).toEqual({ permitido: true })
    }
  })

  it('una direccion de LAN ya NO se permite por su aspecto', () => {
    /*
     * Esto cambió a propósito, y en contra de lo que esta misma prueba decía
     * antes. El argumento de entonces era que el servidor de contingencia de
     * la oficina vive en esa red y es un caso legítimo; es justo al revés:
     * que viva ahí es la razón para no permitirla, porque habla con la base de
     * VERDAD y desde el portátil de quien programa tiene el mismo aspecto que
     * un servidor de pruebas.
     *
     * Quien tenga un servidor de pruebas propio lo añade a mano, y aun así
     * tiene que pasar la comprobación de identidad de `/health`.
     */
    for (const url of [
      'http://192.168.1.50:3001',
      'http://10.0.0.5:3001',
      'http://172.20.1.3:3001',
    ]) {
      const veredicto = sePuedeProbarContra(url)
      expect(veredicto.permitido).toBe(false)
      expect(veredicto.motivo).toContain('E2E_DESTINOS_AUTORIZADOS')
      // Y el motivo tiene que explicar por qué, no solo decir que no.
      expect(veredicto.motivo).toMatch(/contingencia/)
    }
  })

  it('un destino añadido a mano entra en la lista', () => {
    const guardado = process.env.E2E_DESTINOS_AUTORIZADOS
    process.env.E2E_DESTINOS_AUTORIZADOS =
      'pruebas.interno:3001, http://192.168.1.50:3001'
    try {
      expect(sePuedeProbarContra('http://pruebas.interno:3001').permitido).toBe(
        true,
      )
      expect(sePuedeProbarContra('http://192.168.1.50:3001').permitido).toBe(
        true,
      )
      // Pero solo ese: el vecino de al lado sigue fuera.
      expect(sePuedeProbarContra('http://192.168.1.51:3001').permitido).toBe(
        false,
      )
    } finally {
      if (guardado === undefined) delete process.env.E2E_DESTINOS_AUTORIZADOS
      else process.env.E2E_DESTINOS_AUTORIZADOS = guardado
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
  })

  it('ni la lista explicita admite la plataforma de despliegue', () => {
    const previo = process.env.E2E_DESTINOS_AUTORIZADOS
    process.env.E2E_DESTINOS_AUTORIZADOS = 'credito-sur-backend.onrender.com'
    try {
      expect(sePuedeProbarContra('https://credito-sur-backend.onrender.com').permitido).toBe(false)
    } finally {
      if (previo === undefined) delete process.env.E2E_DESTINOS_AUTORIZADOS
      else process.env.E2E_DESTINOS_AUTORIZADOS = previo
    }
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

/**
 * La segunda llave: el backend tiene que DECIR que es de pruebas.
 *
 * La lista de destinos mira cómo está escrita la URL, y eso no dice nada de la
 * base que hay detrás: `127.0.0.1:3001` puede ser un túnel y una dirección de
 * LAN puede ser el servidor de contingencia. Lo único que lo demuestra es que
 * alguien haya declarado ese servidor con `CREDISUR_ENTORNO=pruebas`.
 *
 * El caso que más importa es el último: un backend que NO conoce el marcador
 * —uno viejo, o producción— tampoco pasa. El valor seguro tiene que ser el que
 * sale sin configurar nada.
 */
describe('la identidad del entorno se comprueba, no se supone', () => {
  const respuesta = (cuerpo: unknown, ok = true) => () =>
    Promise.resolve({ ok, json: () => Promise.resolve(cuerpo) })

  it('un backend declarado como pruebas deja correr', async () => {
    await expect(
      exigirEntornoDePruebasVerificado(
        'http://127.0.0.1:3001',
        respuesta({ entorno: 'pruebas', baseDeDatos: 'credito_sur_test' }),
      ),
    ).resolves.toBeUndefined()
  })

  it('pide /health bajo el prefijo de la API, sin duplicarlo', async () => {
    const pedidas: string[] = []
    const espia = (url: string) => {
      pedidas.push(url)
      return respuesta({ entorno: 'pruebas', baseDeDatos: 'credito_sur_test' })()
    }

    await exigirEntornoDePruebasVerificado('http://127.0.0.1:3001', espia)
    await exigirEntornoDePruebasVerificado(
      'http://127.0.0.1:3001/api-credisur',
      espia,
    )
    await exigirEntornoDePruebasVerificado('http://127.0.0.1:3001/', espia)

    expect(pedidas).toEqual([
      'http://127.0.0.1:3001/api-credisur/health',
      'http://127.0.0.1:3001/api-credisur/health',
      'http://127.0.0.1:3001/api-credisur/health',
    ])
  })

  it('un backend que no se declara corta, y dice contra que base iba', async () => {
    await expect(
      exigirEntornoDePruebasVerificado(
        'http://127.0.0.1:3001',
        respuesta({ entorno: null, baseDeDatos: 'credisur' }),
      ),
    ).rejects.toThrow(/no se declara entorno de pruebas/)
  })

  it('un backend que no conoce el marcador tampoco pasa', async () => {
    /*
     * El piso de verdad: si la ausencia del campo se interpretara como «bueno,
     * sera de pruebas», la guarda no serviria para nada el dia que alguien
     * despliegue una version anterior.
     */
    await expect(
      exigirEntornoDePruebasVerificado(
        'http://127.0.0.1:3001',
        respuesta({ ok: true, status: 'up' }),
      ),
    ).rejects.toThrow(/no se declara entorno de pruebas/)
  })

  it('otro valor de entorno no cuela', async () => {
    for (const entorno of ['produccion', 'PRUEBAS', 'pruebas-de-verdad', '']) {
      await expect(
        exigirEntornoDePruebasVerificado(
          'http://127.0.0.1:3001',
          respuesta({ entorno }),
        ),
      ).rejects.toThrow(/no se declara entorno de pruebas/)
    }
  })

  it('si no se puede preguntar, no se corre a ciegas', async () => {
    await expect(
      exigirEntornoDePruebasVerificado('http://127.0.0.1:3001', () =>
        Promise.reject(new Error('ECONNREFUSED')),
      ),
    ).rejects.toThrow(/No se pudo comprobar/)

    await expect(
      exigirEntornoDePruebasVerificado(
        'http://127.0.0.1:3001',
        respuesta({ entorno: 'pruebas' }, false),
      ),
    ).rejects.toThrow(/No se pudo comprobar/)
  })

  it('el antiguo permiso no salta la comprobacion de identidad', async () => {
    const guardado = process.env.E2E_PERMITIR_HOST_REMOTO
    process.env.E2E_PERMITIR_HOST_REMOTO = '1'
    try {
      await expect(
        exigirEntornoDePruebasVerificado('http://127.0.0.1:3001', () =>
          Promise.reject(new Error('ni se pregunta')),
        ),
      ).rejects.toThrow(/No se pudo comprobar/)
    } finally {
      if (guardado === undefined) delete process.env.E2E_PERMITIR_HOST_REMOTO
      else process.env.E2E_PERMITIR_HOST_REMOTO = guardado
    }
  })

  it('un marcador de pruebas no autoriza una base distinta', async () => {
    await expect(exigirEntornoDePruebasVerificado(
      'http://127.0.0.1:3001',
      respuesta({ entorno: 'pruebas', baseDeDatos: 'credisur' }),
    )).rejects.toThrow(/base autorizada/)
  })
})
