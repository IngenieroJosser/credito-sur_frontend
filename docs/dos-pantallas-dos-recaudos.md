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

---

## 8. Resuelto: qué se decidió y qué se cambió

**Decisión de negocio, tomada el 8 de diciembre de 2026.** Manda la regla que el
proyecto ya tenía decidida para la jornada. El caso de las cinco cuotas da
**meta 730.000**, **recaudo 100.000** y **eficiencia 13,6986 %**, que se presenta
como 14 % si se conserva el redondeo entero.

### Lo que la verificación previa encontró, y cambió la implementación

El encargo pedía comprobar, antes de implementar, que extender la regla diaria
al período fuera semánticamente correcto y no duplicara entre jornadas. Lo es,
pero no de la forma obvia, y eso se midió:

- **Sumar jornadas duplica, por 12,7.** Las 31 jornadas de marzo del caso suman
  **9.300.000** para una obligación de 730.000. La causa: `computeCuotaObjetivo`
  toma **una sola cuota por crédito**, la vencida impaga más antigua, así que la
  meta del día sale **300.000 todos los días del mes**. La meta del día no
  significa «lo que vencía hoy», significa «lo más viejo que me debe». Por eso
  la del período se calcula de **una pasada por cuota**, no acumulando días.
- **Un período de un día no es la jornada.** Al 25 de marzo: regla del día
  300.000, regla del período 450.000. Una cuota contra todas las vencidas.
- **Los períodos no son aditivos:** enero 300.000 + febrero 480.000 + marzo
  730.000 + abril 570.000 = **2.080.000** sobre un nominal de 850.000. No es un
  defecto —una cuota impaga sigue siendo cobrable en cada período— pero **nunca
  se pueden sumar metas de períodos** para sacar un total.
- **Registrar un pago no encoge la meta**, que era lo que había que garantizar:
  la cuota de febrero cobrada el 5 de marzo sigue aportando sus 180.000 brutos.

### Lo que se implementó

|                                  | antes                     | ahora                                                  |
| -------------------------------- | ------------------------- | ------------------------------------------------------ |
| Definición                       | dos: servidor y navegador | una: `credito-sur_backend/src/reports/meta-recaudo.ts` |
| Interés de mora                  | sumado a la meta          | **no** se suma                                         |
| Pagado antes del período         | no se descontaba          | se descuenta, desde `DetallePago`                      |
| Cuota `PRORROGADA` vencida antes | desaparecía de la meta    | entra                                                  |
| Fecha que decide el período      | `fechaVencimiento`        | la **efectiva** (la prórroga manda)                    |
| Eficiencia con meta cero         | `0 %`                     | `null` → «Sin meta»                                    |
| Eficiencia sobre el 100 %        | recortada a 100 %         | se dice tal cual                                       |
| Redondeo                         | en el servidor, a entero  | en la presentación, un decimal                         |
| Promedio de efectividad          | `                         |                                                        | 0` por cada ruta sin meta | solo las rutas aplicables |

Y se **borró** `lib/dashboard-operational-meta.ts` (307 líneas): era el cálculo
del navegador y ya no tenía consumidores. Una prueba comprueba que el archivo no
existe y que ninguna de las tres pantallas lo importa, para que no vuelva.

### Lo que NO se tocó, y por qué

- **La meta de la jornada del cobrador** (`computeMetaOperativaVisita`,
  `avanceDiario`). Es otra cifra, de otra API, y cambiarla alteraría lo que ve
  el cobrador. Sigue dando 300.000 donde la del período da 450.000, y eso es
  correcto: responden a preguntas distintas.
- **Los cortes de color 90/70 de `RutaStatsCards`.** Las tres pantallas de
  reporte usaban 80/60 por triplicado y eso sí se unificó, en
  `lib/eficiencia-de-recaudo.ts`. Los de las tarjetas de ruta son otra cifra.

### Límite de lo comprobado

Lo pagado antes del período sale de `DetallePago`, que es exacto. Si una cuota
tiene `montoPagado > 0` y ningún detalle, se cae al `fechaPago` de la cuota, que
guarda **una sola fecha** y no sabe partir un abono entre dos períodos. **No se
pudo medir con qué frecuencia pasa**: las bases locales están sin esquema y la
desplegada no se sondea. El sentido del error es el seguro: si faltan detalles,
lo pagado antes se subestima y la meta sale más alta, nunca artificialmente más
baja.

Una cuota `PAGADA` sin `fechaPago` tampoco entra: no se sabe cuándo se cobró y
se trata como cobrada en el pasado, igual que antes del cambio.
