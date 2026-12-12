# Sin red, la jornada del cobrador no traía a todos los clientes

**Arreglado el 09-12-2026.** Lo que sigue es el hallazgo, la causa medida, el
arreglo y la diferencia que queda —con su motivo—, porque la cifra de la tabla
de abajo volverá a mirarse.

## Lo medido antes del arreglo

Mismo cobrador, misma ruta, mismo día, misma sesión, sobre `next build` +
`next start` contra la base aislada. Se entra con señal, se corta la red y se
recarga (arranque en frío, que es el caso real):

| | con señal | sin red |
|---|---|---|
| Tarjetas en **Mi Ruta** (la jornada) | **23-25** | **3** |
| Clientes de la ruta en la copia local | — | 114 |
| Créditos operativos en la copia | — | 98 |
| Cuotas en la copia | — | 1.010 |

Los datos estaban en el teléfono; el que los perdía era el cálculo.

## La causa, medida

La reconstrucción sin red elegía la cuota del día con
`cuotas.find(q => q.estado !== 'PAGADA')`: un `find` sobre **el orden en que
IndexedDB devuelve las filas**, que no es el cronológico. Sonda sobre los 98
créditos de la ruta:

| | apuntan a una cuota futura | a hoy o antes |
|---|---|---|
| con el `find` sin ordenar | **95** | 3 |
| con la primera sin pagar por fecha | 56 | **42** |

Y una visita con fecha futura la saca `isVisitaExigibleHoy`, con razón. Así que
39 clientes a los que sí les tocaba desaparecían por el orden en que una base
de datos devolvió unas filas.

El segundo defecto era más silencioso: sin cuota, la fecha de la visita se
rellenaba con la cadena `'Offline'`, y la regla compara fechas **como texto**
—`'Offline' > '2026-12-09'` es cierto—, así que esos clientes también se iban
al futuro.

## El arreglo

La reconstrucción salió del `catch` de `VistaCobrador.tsx` a
`lib/offline/reconstruir-jornada.ts`, donde se puede probar y comparar con el
servidor. La referencia canónica es el backend:

- la obligación del día es la **cuota exigible**: la primera sin pagar por
  fecha de vencimiento, desempate por `numeroCuota`;
- el monto que se pide es **lo que queda** de esa cuota, no su valor nominal
  —la misma regla que con señal, `map-daily-visits-to-visitas.ts:152-154`—;
- el estado lo decide `shouldMarkVisitaAsPagado`, la misma regla que el resto
  de la ruta: un abono parcial no deja la visita en «pagado»;
- los pagos que siguen en la cola cuentan como recaudo del día, porque tras un
  arranque en frío son lo único que se sabe;
- **no** se decide ahí quién sale en la lista: eso lo sigue haciendo
  `debeMostrarseEnListaDeRuta`, igual que con señal;
- **no** se meten todos los clientes de IndexedDB: solo los de la ruta del
  cobrador y solo con un crédito operativo en la copia.

Lo fijan 23 pruebas en `__tests__/lib/offline/reconstruir-jornada.test.ts`,
comprobadas al revés: devolviendo `cuotaExigible` al `find` sin ordenar, 4
fallan.

## Lo medido después, y la diferencia que queda

Misma corrida, mismo día (09-12-2026):

| | cifra |
|---|---|
| Obligaciones del día según el backend (`GET /routes/:id/daily-visits`) | **44** |
| de ellas, con recaudo ya registrado hoy (cuota `PARCIAL`) | 17 |
| de ellas, sin recaudo hoy | 27 |
| Tarjetas con señal | **28-29** |
| Tarjetas sin red (antes 3) | **45-46** |

O sea: **con señal** la pantalla pinta las obligaciones del día **menos las
que ya se cobraron hoy** (27 de 44); **sin red** pinta el conjunto completo.

Esa diferencia tiene una causa concreta y no se puede cerrar con los datos que
hay en el teléfono: mientras una cuota está `PARCIAL`, el backend deja su
`fechaPago` en `null` —comprobado en las 18 cuotas `PARCIAL` de la copia, todas
con `montoPagado` > 0 y `fechaPago: null`—, así que la copia local sabe *cuánto*
se abonó pero no *qué día*. Contar ese abono como recaudo de hoy escondería a
un cliente que quizá sí hay que visitar, que es justo el fallo que acabamos de
arreglar. Por eso el abono se declara en `montoPagado` de la visita —y rebaja
el monto que se pide— pero **no** entra en `recaudadoDelDia`.

La diferencia sobra, no falta: sin red el cobrador ve a alguien a quien la
oficina ya le cobró, nunca deja de ver a alguien que debe. Y la pantalla avisa
de que está en modo local.

Cerrarla del todo pide que la copia local lleve los pagos del día (un almacén
de pagos, o `fechaPago` en las cuotas parciales desde el backend): es trabajo
de datos, no de esta pantalla, y queda anotado como riesgo residual.

## Lo que sigue comprobado

- la app arranca sin red tras un F5 (`e2e/sin-senal.e2e.ts`);
- la jornada activada con señal sigue dejando cobrar tras el arranque en frío
  (`e2e/la-jornada-activada-vale-sin-senal.e2e.ts`), y esa prueba imprime las
  dos cifras en cada corrida para que esta diferencia no se pierda de vista;
- un pago hecho sin red sube al volver la señal y baja el saldo exactamente una
  cuota (`e2e/el-pago-sin-senal-sube-al-volver.e2e.ts`).

Nota de medición: esa prueba recarga **dos veces** con señal antes de cortar la
red. La segunda es necesaria y no es adorno: tras cada `next build` el service
worker es nuevo, y si la primera recarga corre antes de que tome el control su
respuesta no entra a la caché; al recargar sin red el navegador recibe entonces
el documento de reserva de next-pwa (`document: '/contingencia'` en
`next.config.ts`) y la prueba falla por la caché, no por el producto.
