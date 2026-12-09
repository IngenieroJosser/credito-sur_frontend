# La meta de recaudo: dos definiciones, y la que el sistema ya tiene decidida

Revisión de diciembre de 2026. **No se ha cambiado ninguna fórmula de recaudo,
meta ni eficiencia.** Este documento traza las dos definiciones que conviven,
las seis reglas en que se separan, los ejemplos numéricos que lo reproducen, y
una propuesta fundamentada en una decisión que el propio sistema ya documenta.

Todas las cifras están reproducidas en
`__tests__/dos-metas-la-del-servidor-y-la-del-navegador.test.ts` (8 pruebas).
Las dos implementaciones están transcritas ahí con sus líneas citadas, así que
la copia se puede comprobar.

---

## 1. Lo primero: el recaudo NO es el problema

Se revisó antes de buscar más lejos, porque era la hipótesis de partida:

- Las dos pantallas suman el recaudo de `rendimientoRutas[].recaudado`, que el
  servidor calcula en un solo sitio (`reports.service.ts:1335-1339`, agrupando
  `Pago.montoTotal` por `prestamo.rutaId`).
- El `rendimientoFiltrado` del admin (`admin/reportes/operativos/page.tsx:174`)
  es un `.map`, **no un filtro**: recorre todas las rutas que vinieron y no
  descarta ninguna.

Por tanto el recaudo total del admin coincide con el del servidor hasta el
peso, y el del supervisor también. **Lo que difiere es la meta.**

## 2. Las dos definiciones, y quién usa cada una

|                                                                     | Define la meta                               | Muestra el %        |
| ------------------------------------------------------------------- | -------------------------------------------- | ------------------- |
| **Supervisor** (`supervisor/reportes/operativos/page.tsx:43-51`)    | el servidor                                  | el del servidor     |
| **Admin** (`admin/reportes/operativos/page.tsx:127-135`, `185-194`) | **el navegador**, recalculando ruta por ruta | **el del servidor** |

La fila del admin es la que no cierra: imprime la meta del navegador y, al
lado, el porcentaje que el servidor calculó con la suya.

### Fuentes de datos

|         | Servidor                                                              | Navegador                                                                                             |
| ------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Cuotas  | `prisma.cuota.findMany` directo (`reports.service.ts:1292-1324`)      | `prestamosService.obtenerCuotasDeVarios` por lote (`dashboard-operational-meta.ts:193`)               |
| Pagos   | `prisma.pago.findMany` del rango (`:1276-1291`)                       | `GET /payments?limit=5000` y `buildRecaudosHoyMapByPrestamoId` (`:132-143`), **solo con periodo HOY** |
| Rutas   | `prisma.ruta.findMany` con `filtroRutaDirectoPorActor` (`:1259-1274`) | `rutasService.obtenerRutaPorId`, una llamada por ruta (`:154`)                                        |
| Visitas | —                                                                     | `rutasService.obtenerVisitasDelDia`, **solo con periodo HOY** (`:160`)                                |

### Ámbito de autorización

El mismo en los dos casos, y conviene decirlo porque era una sospecha
razonable: el servidor filtra las rutas por el actor
(`filtroRutaDirectoPorActor`, `reports.service.ts:1264`), y el navegador
recalcula **solo sobre los `id` que esa respuesta ya trajo**
(`admin/.../page.tsx:129`). El supervisor no ve rutas ajenas por ninguno de los
dos caminos. La divergencia no es de alcance, es de fórmula.

### Periodo

El servidor usa `calculateDateRange(period, startDate, endDate)`; el navegador,
`getBogotaRangeByPeriod` (`rutas-core.ts:448`) con el mismo juego de periodos
(`HOY`/`SEM`/`MES`/`AÑO`). **Con periodo HOY el servidor no usa esta fórmula en
absoluto**: toma `metaDelDia` del listado de rutas
(`reports.service.ts:1199`), y el navegador toma `resolveRutaDailySummary`
(`dashboard-operational-meta.ts:168`). Ese par es otro y **no está medido
aquí**; todo lo que sigue es para SEM, MES y AÑO.

---

## 3. Las seis reglas en que se separan

### Regla 1 — La mora de periodos anteriores

|                          |                                                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Servidor**             | `reports.service.ts:1305-1308`: segunda rama del `OR`, `estado IN (PENDIENTE, PARCIAL, VENCIDA) AND fechaVencimiento < inicio`. **Sin límite de antigüedad.**                                  |
| **Navegador**            | `dashboard-operational-meta.ts:257-264`: `exigibleHasta(fin) − exigibleHasta(día anterior al inicio)`. La resta **elimina** todo lo anterior al periodo.                                       |
| Incluye                  | Servidor: toda cuota impagada vencida antes del periodo, de cualquier fecha. Navegador: ninguna.                                                                                               |
| Excluye                  | Servidor: nada por antigüedad. Navegador: todo lo vencido antes del inicio.                                                                                                                    |
| Reprogramaciones         | No intervienen en esta regla.                                                                                                                                                                  |
| Justificación encontrada | Ninguna escrita en el código, en ninguno de los dos lados.                                                                                                                                     |
| Consecuencia             | Es la diferencia **más grande en pesos**. Una ruta con mora histórica tiene, para el servidor, una meta enorme y una eficiencia baja permanente; para el navegador, una meta de tamaño normal. |
| Ejemplo                  | Cuota de enero por 300.000 sin pagar + cuota del 10 de marzo por 200.000. Servidor **500.000**, navegador **200.000**.                                                                         |

### Regla 2 — Los abonos parciales

|                          |                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Servidor**             | `reports.service.ts:1346-1347`: `Number(cuota.monto) + Number(cuota.montoInteresMora)`. **No resta `montoPagado`.**                                                                                                                                                                                                                                       |
| **Navegador**            | `rutas-core.ts:1275-1280`: `montoNominal ?? monto` menos `montoPagado`, con piso en 0.                                                                                                                                                                                                                                                                    |
| Pagos y abonos           | Servidor: ninguno descontado. Navegador: todos, sin importar cuándo se hicieron.                                                                                                                                                                                                                                                                          |
| Justificación encontrada | **Sí, y es la clave de la propuesta.** Está en `routes.service.ts:3253-3259`, y dice que la meta es «lo que había que cobrarle ANTES de cobrar», porque si no «cada abono le iría achicando la meta al cobrador y su efectividad saldría inflada». Pero esa regla habla de lo cobrado **en el periodo que se mide**, no de abonos de periodos anteriores. |
| Consecuencia             | Servidor: la meta no baja con los abonos, en ningún caso. Navegador: baja con todos, incluidos los de hace meses.                                                                                                                                                                                                                                         |
| Ejemplo                  | Cuota del 10 de marzo por 200.000 con 150.000 abonados. Servidor **200.000**, navegador **50.000**.                                                                                                                                                                                                                                                       |

### Regla 3 — El interés de mora

|                          |                                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Servidor**             | Lo **suma**: `+ Number(cuota.montoInteresMora                                                                                                                            |     | 0)` (`:1347`), y lo trae en el `select` (`:1321`). |
| **Navegador**            | No lo mira: su base es `montoNominal ?? monto` (`rutas-core.ts:1275`).                                                                                                   |
| Justificación encontrada | Ninguna escrita. Y la pantalla del cobrador **tampoco lo suma**: `computeCuotaObjetivo` usa `montoCuota ?? monto` menos `montoPagado` (`proyeccion-visitas.ts:359-371`). |
| Consecuencia             | La meta del servidor crece con la mora acumulada; la eficiencia del cobrador baja por un recargo que no estaba en su cuota.                                              |
| Ejemplo                  | Cuota del 10 de marzo por 200.000 con 24.000 de mora. Servidor **224.000**, navegador **200.000**.                                                                       |

### Regla 4 — Una cuota vieja ya pagada, cobrada dentro del periodo

|                          |                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Servidor**             | `:1309-1316`: tercera rama del `OR`, `estado = PAGADA AND fechaVencimiento < inicio AND fechaPago ENTRE inicio Y fin`. **La incluye.**                         |
| **Navegador**            | `isCuotaNoPagada` (`rutas-core.ts:1169-1173`) descarta `PAGADA`. **La excluye.**                                                                               |
| Tratamiento de vencidas  | Servidor: una cuota vieja cobrada en el periodo sigue siendo meta del periodo. Navegador: ya no hay nada que cobrar, así que no es meta.                       |
| Justificación encontrada | Ninguna escrita, pero es **coherente** con la regla citada en el punto 2: si se cobró dentro del periodo, formaba parte de lo que había que cobrar en él.      |
| Consecuencia             | Sin esta rama, cobrar mora atrasada subiría el recaudo sin subir la meta y la eficiencia pasaría del 100 %. Con ella, el servidor es internamente consistente. |
| Ejemplo                  | Cuota vencida el 10 de febrero por 180.000, cobrada el 5 de marzo. Servidor **180.000**, navegador **0**.                                                      |

### Regla 5 — Cualquier cuota que venza dentro del periodo, en cualquier estado

|                          |                                                                                                                                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Servidor**             | `:1299-1303`: primera rama del `OR`, **solo** `fechaVencimiento ENTRE inicio Y fin`, **sin filtro de estado**. `EstadoCuota` tiene cinco valores —`PENDIENTE`, `PAGADA`, `PARCIAL`, `VENCIDA`, `PRORROGADA` (`schema.prisma:981-987`)— y los cinco pasan. |
| **Navegador**            | Solo las no pagadas.                                                                                                                                                                                                                                      |
| Justificación encontrada | Ninguna escrita, pero es la rama que **revela la política**: la meta del servidor es «lo que vencía en el periodo», pagado o no; la del navegador es «lo que se sigue debiendo».                                                                          |
| Consecuencia             | Es la raíz de las reglas 2 y 4: no son tres decisiones sueltas, son una sola política aplicada con coherencia.                                                                                                                                            |
| Ejemplo                  | Cuota del 10 de marzo por 200.000, pagada el 10 de marzo. Servidor **200.000**, navegador **0**.                                                                                                                                                          |

### Regla 6 — Las reprogramaciones

|                          |                                                                                                                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Servidor**             | Compara contra `fechaVencimiento` (`:1300`, `:1307`, `:1311`). **Ignora la prórroga.**                                                                                                                                                    |
| **Navegador**            | `resolveFechaEfectivaCuota` (`rutas-core.ts:702-714`) prefiere `fechaVencimientoProrroga` cuando el estado es `PRORROGADA`. **La prórroga mueve la cuota de periodo.**                                                                    |
| Justificación encontrada | **La pantalla del cobrador le da la razón al navegador**: `computeCuotaObjetivo` usa `getCuotaFechaEfectivaKeyRuta` (`proyeccion-visitas.ts:291-297`, `:370`). Reprogramar una cuota es, por definición, cambiar cuándo hay que cobrarla. |
| Consecuencia             | Para el servidor, una cuota reprogramada a abril sigue siendo meta de marzo: el cobrador tiene en su meta algo que acordó no cobrar todavía.                                                                                              |
| Ejemplo                  | Cuota del 10 de marzo por 200.000, prorrogada al 20 de abril. Servidor **200.000**, navegador **0**.                                                                                                                                      |

---

## 4. El caso de los $100.000 y el 11 %

Un crédito con cinco cuotas, en el periodo de marzo de 2026:

| Cuota | Vence  | Estado     |   Monto |               Abonado |   Mora | Prórroga |
| ----- | ------ | ---------- | ------: | --------------------: | -----: | -------- |
| c1    | 15 ene | VENCIDA    | 300.000 |                     0 |      0 | —        |
| c2    | 10 mar | PARCIAL    | 200.000 | 150.000 _(el 11 mar)_ | 24.000 | —        |
| c3    | 10 feb | PAGADA     | 180.000 |  180.000 _(el 5 mar)_ |      0 | —        |
| c4    | 20 mar | PRORROGADA | 120.000 |                     0 |      0 | 20 abr   |
| c5    | 25 mar | PENDIENTE  |  50.000 |                     0 |      0 | —        |

**Meta del servidor = 874.000**

    c1  300.000   (regla 1: mora anterior, entera)
    c2  224.000   (reglas 2 y 3: bruto 200.000 + 24.000 de mora)
    c3  180.000   (regla 4: pagada vieja, cobrada dentro)
    c4  120.000   (regla 6: ignora la prórroga)
    c5   50.000
        =======
        874.000

**Meta del navegador = 100.000**

    c1        0   (regla 1: anterior al periodo, se resta)
    c2   50.000   (regla 2: 200.000 − 150.000)
    c3        0   (regla 4: pagada)
    c4        0   (regla 6: la prórroga la manda a abril)
    c5   50.000
        =======
        100.000

**Con un recaudo de 100.000, la pantalla del admin muestra tres cifras juntas:**

| Lo que se lee            | De dónde sale                                     |        Valor |
| ------------------------ | ------------------------------------------------- | -----------: |
| «Recaudo Total» (`:243`) | suma del servidor                                 | **$100.000** |
| «Meta»                   | suma del navegador (`:189`)                       | **$100.000** |
| «% eficiencia» (`:251`)  | `data.porcentajeGlobal` del servidor (`:190-194`) |     **11 %** |

El 11 % es `round(100.000 / 874.000 × 100)`. Las dos cifras impresas a su
izquierda dan el 100 %. Y la columna de eficiencia por ruta de la tabla de
abajo (`:177-181`) sí usa la meta del navegador, así que **la tabla y la
tarjeta grande de la misma pantalla no hablan de la misma meta**.

En la pantalla del supervisor las tres cifras son del servidor, así que ahí
cuadran entre sí: muestra meta 874.000 y 11 %. Es internamente consistente, y
**distinta** de lo que ve el admin para la misma ruta y el mismo día.

---

## 5. Qué es defecto y qué es decisión

**Defecto, sin ambigüedad.** Una pantalla que imprime recaudo, meta y
porcentaje no puede calcular el porcentaje con otra meta. No hay regla de
negocio que pida eso, y la propia pantalla ya calcula bien la eficiencia fila
por fila. Lo que no se puede arreglar sin decidir es **qué meta** gana, porque
el denominador tiene que ser una de las dos.

**Decisión de negocio.** Las dos definiciones miden cosas distintas y las dos
son defendibles:

- La del **servidor** mide _lo que vencía_: todo lo que tocaba cobrar, pagado o
  no, arrastrando la mora histórica. Mide la cartera.
- La del **navegador** mide _lo que se sigue debiendo_ en el periodo. Mide el
  trabajo que queda.

Elegir cambia la eficiencia que se le lee a cada cobrador, y eso no es una
decisión de organización del código.

---

## 6. Propuesta, fundamentada en una regla que ya existe

No hace falta inventar la definición: **el sistema ya la tiene escrita**, en
`credito-sur_backend/src/routes/routes.service.ts:3253-3259`, sobre
`computeMetaOperativaVisita`, que es la meta que el cobrador ve en su pantalla
todos los días:

> «Meta del día de una visita: lo que había que cobrarle **ANTES** de cobrar. Es
> `pendiente exigible + lo ya recaudado hoy`, no solo el pendiente. Si se tomara
> solo el pendiente, cada abono le iría achicando la meta al cobrador y su
> efectividad (recaudo / meta) saldría inflada.»

Sus cuatro decisiones, leídas de `computePendienteOperativoPrestamo` y
`computeCuotaObjetivo` (`proyeccion-visitas.ts:359-371`):

1. la base es `montoCuota ?? monto` **menos** `montoPagado`;
2. se vuelve a sumar **lo recaudado dentro del periodo que se mide**;
3. manda la fecha **efectiva**, así que una prórroga mueve la cuota de periodo;
4. **no** se suma interés de mora, y es acumulativa hasta la fecha, así que la
   mora de periodos anteriores **entra**.

Aplicada al periodo en vez de al día, esa regla resuelve las seis diferencias
sin que nadie tenga que opinar:

| Regla                          | Qué dice la regla ya decidida                                                | A quién le da la razón                                                     |
| ------------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1. Mora anterior               | entra (es acumulativa hasta la fecha)                                        | servidor                                                                   |
| 2. Abonos                      | se restan los de **antes** del periodo; los de **dentro** se vuelven a sumar | ninguno de los dos: el servidor no resta ninguno, el navegador resta todos |
| 3. Interés de mora             | no se suma                                                                   | navegador                                                                  |
| 4. Pagada vieja cobrada dentro | entra (lo cobrado dentro se vuelve a sumar)                                  | servidor                                                                   |
| 5. Pagada que vence dentro     | entra, por lo mismo                                                          | servidor                                                                   |
| 6. Prórroga                    | manda la fecha efectiva                                                      | navegador                                                                  |

Sobre el caso del punto 4, esa regla da **730.000** y una eficiencia del
**14 %** — comprobado en la prueba, no calculado a mano:

    c1  300.000   mora de enero, acumulativa
    c2  200.000   200.000 − 0 abonado antes del periodo (los 150.000 son del 11 de marzo)
    c3  180.000   se cobró dentro del periodo
    c4        0   la fecha efectiva es el 20 de abril
    c5   50.000
        =======
        730.000

### Qué habría que hacer si se acepta

1. **Llevar la fórmula al backend** y dejarla en un solo sitio. La del día ya
   está ahí; lo que falta es la versión por periodo.
2. **Borrar el recálculo del navegador**, y con él la llamada extra por ruta
   que hoy hace la pantalla del admin.
3. **Unificar las dos pantallas** de reportes operativos (58 bloques
   duplicados). Hacerlo antes de decidir obliga a elegir a ciegas.
4. Añadir a la caracterización el par de periodo **HOY** (`metaDelDia` contra
   `resolveRutaDailySummary`), que es el único que queda sin medir.

### Si no se acepta

Entonces hay que elegir una de las dos definiciones actuales, y el arreglo
mínimo del defecto del punto 5 es que el porcentaje de la tarjeta grande salga
de las dos cifras que la propia tarjeta muestra. **No se ha aplicado**, porque
elegir el denominador es exactamente lo que está pendiente de decidir.

---

## 7. Límite de esta medición

La comparación es de fórmula contra fórmula, con cuotas construidas a mano, y
es exacta: las dos implementaciones están transcritas en la prueba con sus
líneas citadas. Lo que **no** dice es de qué tamaño es la diferencia sobre los
datos reales. Para eso hay que pedir el reporte del mismo día por las dos vías
y comparar **API contra API**, porque una sonda con el driver `pg` lee los
`timestamp without time zone` como hora local y corre las fechas cinco horas.
La base aislada de pruebas no sirve: sus créditos sintéticos no están en la
ruta de su cliente, así que el reporte operativo sale hueco.
