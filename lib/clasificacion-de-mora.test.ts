import {
  UMBRALES_DE_MORA,
  bandaDeMora,
  claveDeBandaParaBackend,
  nivelDeMora,
  nivelDeMoraDeCliente,
} from './clasificacion-de-mora'

/**
 * La escala de mora del frontend es la misma que la del backend.
 *
 * ── Qué había ─────────────────────────────────────────────────────────────
 *
 * Los mismos cuatro cortes escritos a mano en CUATRO sitios: el SQL de las
 * estadísticas del backend, un `calcularNivelMora` dentro de
 * `ClientesFeature`, el filtro del listado y el respaldo local de las
 * tarjetas. Ninguna comprobación los relacionaba, así que la pregunta «¿el
 * alto riesgo empieza a los cinco días o a los ocho?» no tenía respuesta.
 *
 *     días    banda fina     agrupación
 *     ────────────────────────────────────
 *     ≤ 0     mínimo         sin mora
 *     1 – 2   leve           riesgo medio
 *     3 – 4   precaución     riesgo medio
 *     5 – 7   moderado       alto riesgo
 *     ≥ 8     crítico        alto riesgo
 *
 * Las dos cifras eran correctas: «alto riesgo desde 5» es `moderado` +
 * `crítico`, y «crítico desde 8» es la banda fina.
 *
 * ── El límite, dicho ─────────────────────────────────────────────────────
 *
 * Son dos repositorios: esta tabla está duplicada a la fuerza. Si alguien
 * mueve un corte en el backend, esta prueba NO se enterará. Lo que sí evita
 * es que vuelva a haber una copia escondida dentro de un componente, y que la
 * tabla cambie sin que nadie lo vea.
 */
describe('la clasificacion de mora del frontend', () => {
  it('cada tramo cae en la banda que le toca', () => {
    const esperado: Array<[number, string]> = [
      [-2, 'minimo'],
      [0, 'minimo'],
      [1, 'leve'],
      [2, 'leve'],
      [3, 'precaucion'],
      [4, 'precaucion'],
      [5, 'moderado'],
      [7, 'moderado'],
      [8, 'critico'],
      [150, 'critico'],
    ]
    for (const [dias, nivel] of esperado) {
      expect(nivelDeMora(dias)).toBe(nivel)
    }
  })

  it('los umbrales son los del backend', () => {
    /*
     * Escritos aquí como literales a propósito: es el punto donde hay que
     * mirar si alguna vez las dos escalas se separan.
     */
    expect(UMBRALES_DE_MORA).toEqual({
      leve: 1,
      precaucion: 3,
      moderado: 5,
      critico: 8,
    })
  })

  it('la agrupación gruesa es la suma de las finas', () => {
    for (let dias = 0; dias <= 150; dias += 1) {
      const nivel = nivelDeMora(dias)!
      const banda = bandaDeMora(dias)
      if (nivel === 'minimo') expect(banda).toBe('sinMora')
      else if (nivel === 'leve' || nivel === 'precaucion') {
        expect(banda).toBe('riesgoMedio')
      } else expect(banda).toBe('altoRiesgo')
    }
  })

  it('«no se sabe» no se convierte en «al dia»', () => {
    expect(nivelDeMora(null)).toBeNull()
    expect(nivelDeMora(undefined)).toBeNull()
    expect(nivelDeMora(NaN)).toBeNull()
    expect(bandaDeMora(null)).toBeNull()
    // Y el cero sí es «al día».
    expect(nivelDeMora(0)).toBe('minimo')
  })

  describe('la banda de un cliente', () => {
    it('manda la que envió el servidor', () => {
      /*
       * Esto es lo que impide volver a tener dos clasificaciones. Si el
       * servidor dice `critico`, el frontend no recalcula: aunque los días
       * que tenga a mano digan otra cosa -porque la copia local esté vieja-
       * la pantalla muestra lo que el servidor clasificó.
       */
      expect(
        nivelDeMoraDeCliente({ nivelMora: 'critico', diasMora: 0 }),
      ).toBe('critico')
    })

    it('cae a la escala local cuando el servidor no la manda', () => {
      /*
       * El caso de la copia sin conexión: se bajó antes de que el backend
       * empezara a mandar el campo, y el cobrador sin señal tiene que ver la
       * banda igual.
       */
      expect(nivelDeMoraDeCliente({ diasMora: 6 })).toBe('moderado')
      expect(nivelDeMoraDeCliente({ nivelMora: null, diasMora: 9 })).toBe(
        'critico',
      )
    })

    it('un valor raro del servidor no se muestra tal cual', () => {
      /*
       * Si el backend mandara una banda que esta escala no conoce, pintarla
       * directamente dejaría un distintivo sin color y sin texto. Se cae a
       * los días, que es un dato que sí se entiende.
       */
      expect(
        nivelDeMoraDeCliente({ nivelMora: 'ESTADO_NUEVO', diasMora: 2 }),
      ).toBe('leve')
    })

    it('sin servidor y sin dias, sigue siendo «no se sabe»', () => {
      expect(nivelDeMoraDeCliente({})).toBeNull()
      expect(nivelDeMoraDeCliente({ nivelMora: null, diasMora: null })).toBeNull()
    })
  })

  describe('la traduccion para el backend', () => {
    it('traduce las etiquetas de pantalla', () => {
      expect(claveDeBandaParaBackend('AL_DIA')).toBe('minimo')
      expect(claveDeBandaParaBackend('LEVE')).toBe('leve')
      expect(claveDeBandaParaBackend('PRECAUCION')).toBe('precaucion')
      expect(claveDeBandaParaBackend('MODERADO')).toBe('moderado')
      expect(claveDeBandaParaBackend('CRITICO')).toBe('critico')
    })

    it('NO traduce lo que no es una banda de mora', () => {
      /*
       * Importa que estas dos se queden fuera. `LISTA_NEGRA` es una decisión
       * del negocio sobre el cliente y viaja por `nivelRiesgo`; `PENDIENTE`
       * es un estado de aprobación. Colarlas como banda de mora mezclaría
       * tres escalas distintas en un solo filtro.
       */
      expect(claveDeBandaParaBackend('LISTA_NEGRA')).toBeNull()
      expect(claveDeBandaParaBackend('PENDIENTE')).toBeNull()
      expect(claveDeBandaParaBackend('all')).toBeNull()
      expect(claveDeBandaParaBackend('')).toBeNull()
      expect(claveDeBandaParaBackend(null)).toBeNull()
    })
  })
})
