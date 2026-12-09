# Dos definiciones de la meta operativa, y un porcentaje que no cuadra

Revisión de diciembre de 2026. **No se ha cambiado ninguna cifra.** Lo que sigue
es la traza de los dos cálculos, la diferencia reproducida con casos concretos y
una propuesta. La corrección necesita una decisión de negocio, y hasta entonces
el comportamiento actual se conserva tal cual.

Las cifras de este documento están reproducidas en
`__tests__/dos-metas-la-del-servidor-y-la-del-navegador.test.ts`, que enfrenta
las dos fórmulas caso por caso.

## 1. Lo que muestra cada pantalla

`app/admin/reportes/operativos/page.tsx` (533 líneas) y
`app/supervisor/reportes/operativos/page.tsx` (345 líneas) son dos copias de la
misma pantalla —58 bloques repetidos, el segundo foco de duplicación del
frontend— y han divergido.

**El supervisor imprime las tres cifras del servidor sin tocarlas**
(`supervisor/.../page.tsx:43-51`): `totalRecaudo`, `totalMeta` y
`porcentajeGlobal` salen del cuerpo de la respuesta. Es internamente coherente:
el porcentaje es el que el servidor calculó con esa misma meta y ese mismo
recaudo.

**El admin recalcula la meta en el navegador** —una llamada extra por ruta
(`admin/.../page.tsx:127-135`)— y la suma para la tarjeta grande (`:185-189`),
pero **el porcentaje lo sigue tomando del servidor** (`:190-194`): solo cae a su
propio cálculo si el valor del servidor no es utilizable.

El recaudo **no** es el problema: los dos lo suman de `rendimientoRutas[].recaudado`
y el `rendimientoFiltrado` del admin es un `.map`, no un filtro, así que coincide
con el `totalRecaudo` del servidor hasta el peso. Lo que difiere es la **meta**.

## 2. Las dos fórmulas de la meta

Para cualquier periodo que no sea HOY:

| | Servidor (`reports.service.ts:1290-1348`) | Navegador (`lib/rutas-core.ts:1255`, vía `dashboard-operational-meta.ts:257`) |
|---|---|---|
| Base | `cuota.monto + cuota.montoInteresMora`, **bruto** | `montoNominal − montoPagado`, **neto de abonos** |
| Mora de periodos anteriores | la incluye entera, sin límite de antigüedad | la excluye: resta lo exigible hasta el día antes del inicio |
| Interés de mora | lo suma | no lo suma |
| Cuota vieja ya pagada, cobrada dentro del periodo | la incluye | la excluye (`isCuotaNoPagada`) |
| Prórroga | mira `fechaVencimiento` | mira la fecha efectiva, que puede caer fuera del periodo |

Las cinco reglas empujan en la misma dirección, así que **la meta del servidor es
siempre mayor o igual que la del navegador**. La prueba lo fija como invariante.

Con periodo HOY el servidor usa otra cosa todavía: `metaDelDia` del listado de
rutas (`reports.service.ts:1199`), y el navegador usa `resolveRutaDailySummary`.
Ese par no está medido aquí.

## 3. La diferencia, con un caso concreto

Un crédito con cinco cuotas en marzo de 2026 —una vencida de enero sin pagar, una
parcial con abono e interés de mora, una de febrero ya cobrada en marzo, una
prorrogada a abril y una pendiente del 25—:

- meta del servidor: **$874.000**
- meta del navegador: **$100.000**

Con un recaudo de $100.000, la pantalla de admin muestra, una al lado de la otra:

- «Recaudo Total» **$100.000** (`:243`)
- «Meta» **$100.000** (del navegador)
- «% eficiencia» **11 %** (`:251`, del servidor: 100.000/874.000)

Las dos primeras cifras dan el 100 %. **El porcentaje que se muestra se calcula
con una meta que no está en la pantalla.** Y la columna de eficiencia por ruta de
la tabla sí usa la meta del navegador (`:177-181`), así que la tabla y la tarjeta
grande de la misma pantalla no hablan de lo mismo.

## 4. Qué es defecto y qué es decisión

**Defecto, sin ambigüedad:** una pantalla que imprime recaudo, meta y porcentaje
no puede calcular el porcentaje con otra meta. No hay regla de negocio que pida
eso, y la propia pantalla ya calcula bien la eficiencia fila por fila.

**Decisión de negocio:** cuál de las dos metas es la buena. No es una cuestión de
código, son dos políticas de cobranza distintas:

- La del servidor mide **todo lo que se podría cobrar**, arrastrando la mora
  histórica completa. Una ruta con mora vieja tiene una meta enorme y una
  eficiencia baja permanente.
- La del navegador mide **lo que toca cobrar en el periodo**, descontando abonos
  y mora anterior. Una ruta al día tiene eficiencia cercana al 100 %.

Las dos son defendibles y miden cosas distintas. Elegir cambia la eficiencia que
se le lee a cada cobrador, y eso no es una decisión de organización del código.

## 5. Propuesta

1. **Decidir la definición** de meta operativa entre las dos de arriba. Es la
   única pregunta que hay que contestar.
2. **Dejarla en un solo sitio.** Si gana la del servidor, el recálculo del
   navegador se borra (y con él la llamada extra por ruta). Si gana la del
   navegador, la fórmula se lleva al backend y el navegador deja de calcular.
3. **Recién entonces unificar las dos pantallas**, que es lo que los 58 bloques
   duplicados piden. Unificar antes de decidir obliga a elegir a ciegas.
4. Mientras no haya decisión, el arreglo mínimo del defecto del punto 4 sería que
   el porcentaje de la tarjeta grande saliera de las dos cifras que la propia
   tarjeta muestra. **No se ha aplicado**, porque elegir el denominador es
   justamente lo que está pendiente de decidir y cambiaría un porcentaje que la
   gente de cartera lee hoy.

## 6. Límite de esta medición

La comparación es de fórmula contra fórmula, con cuotas construidas a mano, y es
exacta: las dos implementaciones están transcritas en la prueba con las líneas
citadas. Lo que **no** dice es de qué tamaño es la diferencia sobre los datos
reales; para eso haría falta pedir el reporte del mismo día por las dos vías y
comparar, **API contra API**, porque una sonda con el driver `pg` lee los
`timestamp without time zone` como hora local y corre las fechas cinco horas.
La base aislada de pruebas no sirve para esa medición: sus créditos sintéticos no
están en la ruta de su cliente, así que el reporte operativo sale hueco.
