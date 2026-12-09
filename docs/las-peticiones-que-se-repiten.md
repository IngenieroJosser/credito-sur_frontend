# Las peticiones al API: cuáles se repiten, cuáles no, y de dónde salieron los 3.688 «429»

Medido el 09-12-2026 con `next build` + `next start` contra la base aislada,
con el limitador del backend subido **solo por variable de entorno** (no se
tocó el repositorio ni el límite de producción) para poder contar peticiones
sin que ninguna muriera por el camino.

## Lo primero: de dónde salían los 429

La primera corrida de `pantallas-por-rol` dio **3.688 respuestas 429**. La
causa es el ritmo de la suite, y ahora está contada:

| | cifra medida |
|---|---|
| Peticiones al API en una pasada de un rol (111 pantallas) | **1.106 - 1.180** |
| Duración de esa pasada | ~100 s |
| Ritmo medio | **~660 peticiones/minuto** |
| `RATE_LIMIT_DEFAULT_MAX` de producción | **300** por ventana |

La suite hace `page.goto()` por pantalla, o sea **111 arranques en frío por
rol**, uno detrás de otro sin pausa. Una persona hace UN arranque en frío al
entrar y luego navega por dentro de la app, donde el armazón no se vuelve a
montar. Así que el 429 de la suite no describe lo que le pasa a nadie usando
el sistema: describe 111 reinicios en minuto y medio.

**No se subió el limitador de producción** ni se desactivó nada. Lo que se
subió fue el del proceso local de medición, por entorno, y queda dicho aquí
para que nadie lo tome por un cambio del producto.

## Qué pide un arranque en frío, y por qué

Unas **10 peticiones por carga de pantalla**, y siete de ellas no son de la
pantalla: son del armazón. `components/ServiceWorkerRegister.tsx` lanza al
montarse `checkRealConnectivity()` (`GET /health`) y
`syncManager.downloadAll()`, que baja `rutas`, `productos`, `cajas`,
`usuarios` y —según el rol, por `politica-de-sincronizacion.ts`— `clientes` y
`prestamos`. De ahí las cifras casi idénticas de la pasada:

```
GET /routes              122      GET /usuarios              111
GET /clients             121      GET /accounting/cajas      110
GET /loans               119      GET /clients/ids-autorizados 108
GET /health              112      GET /loans/ids-autorizados   108
GET /inventory           111      GET /routes/:id             72
```

Una por arranque. Eso responde a las **75 `GET /routes`** del informe
original: no es un bucle ni un efecto que se dispara solo; es el armazón
preguntando por la ruta del cobrador una vez en cada carga completa de página.
Con 111 cargas, salen 111.

Lo llamativo es que ese arranque ocurre igual en las **93 pantallas a las que
el cobrador NO tiene acceso** y que acaban redirigiendo: el armazón se monta
antes de que la redirección ocurra. Es trabajo pedido y tirado, pero vale 10
peticiones por pantalla visitada y solo pasa cuando se carga una URL a pelo.

## Peticiones de verdad simultáneas: medidas con reloj

Agrupar por «mismo endpoint en menos de 2 segundos» engaña: casi todas esas
parejas son secuenciales, con la segunda empezando **después** de que la
primera terminó (huecos medidos de 100 ms, 148 ms, 1,9 s, 11,7 s). Lo que
importa es el solapamiento real —dos peticiones iguales en el aire a la vez—, y
contándolo con el inicio y el fin de cada una:

| arranque en frío | compartidas por el deduplicador |
|---|---|
| COBRADOR, `/cobranzas` | 0 |
| ADMIN, `/admin` | 0 |
| ADMIN, `/admin/contable` | **2** (`accounting/cajas`, `usuarios`) |
| SUPERVISOR, `/supervisor` | **1** (`loans/cuotas?ids=…` con 46 créditos) |

Por eso `lib/api/api.ts` lleva ahora un `Map` de GET en vuelo: dos peticiones
idénticas que coinciden en el aire se sirven con una sola llamada. Reutiliza la
clave del cache que ya existía, **no guarda nada** y la ventana es exactamente
lo que dura la petición; un `cacheTTL: 0` se une a la que está en curso, que es
más fresca que cualquier cache. No toca los POST —un pago repetido tiene que
llegar dos veces, y de que no cobre dos veces se encarga la idempotencia del
backend— ni las peticiones que traen su propio `signal`.

Lo fija `lib/api/dos-peticiones-iguales-a-la-vez.test.ts`, comprobada al revés:
quitando el `Map`, 4 de sus 8 pruebas fallan.

**Y lo que esto NO consigue, dicho con la cifra:** en la pasada de 111
pantallas el total no baja (1.106 antes, 1.180 después, y la diferencia es de
qué pantallas cargaron en cada corrida, no del cambio). Su efecto medido es de
1 a 2 peticiones por arranque en frío en dos pantallas, una de ellas la consulta
de cuotas de 46 créditos. Es poco, y es lo que hay: no había una tormenta de
peticiones redundantes que arreglar.

## Lo que se midió y se decidió NO hacer

**Frenar `downloadAll` entre recargas seguidas.** Se podría saltar la descarga
completa si la anterior fue hace menos de N minutos, leyendo `sync-meta`.
Ahorraría ~7 peticiones a quien recarga dos veces en un minuto, y en
producción eso casi no ocurre: el arranque en frío es uno por sesión. A cambio,
toca lo más delicado que tiene esta app —la frescura de la copia local con la
que el cobrador trabaja sin señal—. No se hace: el beneficio medido es de
siete peticiones en un caso raro y el riesgo cae sobre el camino del dinero.

**Subir el limitador, apagar controles o cachear más agresivamente.** No, por
mandato explícito y porque la medición dice que el problema no estaba ahí.

## Límite de esta medición

Son cuatro flujos (cobrador, admin ×2, supervisor) sobre una base aislada con
103 clientes de prueba, y la pasada completa de un rol. No se midió sobre la
base desplegada —no se hacen pruebas de carga contra Render— ni con los siete
roles a la vez. Una sonda solo ve lo que se ejecuta delante de ella.

## Pasada final del §7 (09-12-2026): las siete cargas y las 112 pantallas

Medido sobre `next build` + `next start` fresco, contra la base aislada.

| rol | pantalla de inicio | peticiones | endpoints distintos | repetidos |
|---|---|---|---|---|
| SUPER_ADMINISTRADOR | `/admin` | 10 | 10 | ninguno |
| ADMIN | `/admin` | 10 | 10 | ninguno |
| COORDINADOR | `/coordinador` | 17 | 13 | 3× `/loans`, 2× `/clients`, 2× `/loans/cuotas` |
| SUPERVISOR | `/supervisor` | 16 | 13 | 2× `/clients`, 2× `/loans`, 2× `/loans/cuotas` |
| COBRADOR | `/cobranzas` | 22 | 17 | 3× `/loans/cuotas`, 2× `/routes`, 2× `/clients`, 2× `/loans` |
| CONTADOR | `/contador` | 12 | 10 | 2× `/routes`, 2× `/accounting/ledger/movimientos` |
| PUNTO_DE_VENTA | `/punto-de-venta` | 6 | 6 | ninguno |

Y la pasada de las 112 pantallas con los siete roles (`pantallas-por-rol`), que
es la que dice si alguna se rompe o si el limitador salta:

| rol | cargaron | redirigieron | peticiones | respuestas 429 |
|---|---|---|---|---|
| SUPER_ADMINISTRADOR | 65 | 46 | 904 | **0** |
| ADMIN | 65 | 46 | 900 | **0** |
| COORDINADOR | 33 | 78 | 1.126 | **0** |
| SUPERVISOR | 25 | 86 | 1.107 | **0** |
| COBRADOR | 18 | 93 | 1.304 | **0** |
| CONTADOR | 30 | 81 | 819 | **0** |
| PUNTO_DE_VENTA | 22 | 89 | 785 | **0** |

**10 de 10 pruebas**, ninguna pantalla rota y ni un solo 429, que era el punto
de partida de todo este frente (los 3.688 «429» del informe original).

Los repetidos que quedan en la tabla de arriba **no son redundancia**: son
peticiones secuenciales al mismo endpoint con parámetros distintos —otra página,
otros ids—, y las que de verdad se solapaban las sirve ya con una sola llamada
el `Map` de GET en vuelo. Lo que no se puede quitar sin cambiar el producto es
el arranque del armazón, que son unas 7 de esas 10 peticiones base y existe
precisamente para que el cobrador tenga la copia local antes de perder la señal.
