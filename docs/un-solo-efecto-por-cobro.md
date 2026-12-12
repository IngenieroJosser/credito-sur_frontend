# Un cobro, un solo efecto financiero

Matriz de garantías de la sincronización sin señal, **medida** el 09-12-2026
contra la base aislada `credisur_e2e_fase4` (contenedor `credisur-aislada`,
puerto 55483), con el backend en 3001 y el frontend de producción
(`next build` + `next start`) en 3100.

La garantía que se persigue **no es «una sola petición HTTP»**: es **un solo
efecto financiero por operación lógica**. Un reintento que repite la petición
con la misma clave de idempotencia es correcto y necesario —es como se
recupera un cobro cuya respuesta se perdió—; lo que no puede pasar es que el
dinero entre dos veces, ni que una operación legítima se quede sin reintento.

## El mecanismo

Dos candados en `lib/offline/syncManager.ts`, puestos el 09-12-2026 al medir
que **un solo clic del cobrador producía dos `POST /payments`**:

- un mutex de módulo (`subidaEnCurso`), que resuelve el caso de los tres
  llamadores de `processQueue` dentro de la misma pestaña;
- un Web Lock (`navigator.locks.request('credisur-subida', { ifAvailable: true })`),
  que es **por origen**, así que cubre varias pestañas del mismo navegador.

La clave de idempotencia la pone la cola al encolar y **no cambia entre
reintentos**: es lo que permite reintentar sin cobrar dos veces.

## La matriz

| Escenario | Peticiones HTTP | Clave de idempotencia | Pagos persistidos | Cuotas aplicadas | Saldo del crédito | Movimientos contables | Operación pendiente | Conflictos de sincronización | Recuperación |
|---|---|---|---|---|---|---|---|---|---|
| **Control** (un cobro normal) | 1 | 1, la de la cola | 1 | +1 | −20.000 | 1 asiento | se borra al completarse | 0 nuevos | n/a |
| **Doble clic** (dos `processQueue` a la vez) | 2 → `201` + `409` | la **misma** en las dos | **1** | +0 por la segunda | **−20.000** (una sola vez) | **1** asiento | se borra | 0 nuevos | n/a |
| **Pérdida de conexión antes del envío** | 0 | reservada en la cola | 0 | 0 | sin cambio | 0 | queda `pending` | 0 | al volver la red sube y aplica |
| **Pérdida de conexión durante el envío** | 1 fallida + 1 reintento | la **misma** en las dos | 1 | +1 | −una cuota | 1 asiento | `failed` → `pending` → se borra | 0 | el reintento la recupera |
| **Respuesta HTTP perdida tras persistir** | 2 → `201` + `201` | la **misma** | **1** | **+1** | **−20.000** | **1** asiento | se borra | 0 nuevos | el segundo `201` devuelve el pago ya hecho |
| **Reintentos legítimos** (×3) | 3 → `201`,`201`,`201` | la **misma** | **1** | **+1** | **−20.000** | **1** asiento | se borra | 0 nuevos | sí |
| **Varias pestañas** | 1 (la pestaña que toma el candado) | la de la cola | 1 | +1 | −una cuota | 1 | se borra | 0 | la pestaña que no entró **vuelve a entrar** cuando se suelta el candado |
| **Recarga con operaciones pendientes** | 1, después de la recarga | la de la cola, que sobrevive en IndexedDB | 1 | +1 | **−una cuota exacta** | 1 | sobrevive la recarga y se borra al subir | 0 | sí |

Las cuatro primeras filas de dinero (control, doble clic, respuesta perdida y
reintentos ×3) se midieron con peticiones directas al backend y consultas SQL a
la base aislada: un crédito de 20.000 de cuota, una misma clave de idempotencia
y el conteo de pagos, cuotas, saldo y asientos antes y después. Las de pestañas
y recarga, con Playwright sobre el frontend de producción.

## Las pruebas que lo fijan

- `__tests__/lib/offline/el-candado-no-bloquea-reintentos.test.ts` (5 pruebas).
  Dos `processQueue()` simultáneos → **una** petición; un elemento `failed` con
  `retries: 1` **sí** se reintenta; tras un `Network Error` el reintento lleva
  la **misma** clave; dos llamadas consecutivas sí envían dos peticiones (el
  candado se suelta); sin conexión no se envía nada y no se gasta un reintento.
  Comprobada al revés: con `if (false && subidaEnCurso)` la prueba de
  concurrencia falla con «Expected 1 / Received 2».
- `e2e/caos-dinero.e2e.ts` → «la respuesta perdida tras persistir: el reintento
  no cobra otra vez» (8/8 en la suite).
- `e2e/sin-senal-varias-pestanas.e2e.ts` → el candado es exclusivo entre
  pestañas **y se suelta**; y una recarga con el pago pendiente no pierde el
  dinero (con centinela `__antesDeRecargar`, para que una recarga que no ocurre
  haga fallar la prueba).
- `e2e/el-pago-sin-senal-sube-al-volver.e2e.ts` → el ciclo completo sin señal,
  comprobando que el saldo baja **exactamente una cuota** y que no aparece
  ningún conflicto nuevo.

## Límites de esta medición

- Todo está medido en Chromium. El Web Lock es el cerrojo entre pestañas; en un
  navegador sin `navigator.locks` el código cae al mutex de módulo, que **no**
  cubre varias pestañas. Queda como riesgo residual para navegadores viejos.
- El 409 del doble clic lo devuelve la idempotencia del backend; es la segunda
  barrera, y sigue en pie aunque el candado del navegador falle.
- La matriz mide el cobro (`POST /payments`). Las demás operaciones de la cola
  (crear cliente, crear crédito) comparten el mismo `processQueue` y por tanto
  el mismo candado, pero su efecto financiero no se midió una por una.
## Cierre del riesgo residual entre pestañas (09-12-2026)

El límite de arriba decía que en un navegador sin `navigator.locks` el mutex de
módulo no cubre varias pestañas, y lo dejaba abierto. Se cierra con datos, no
con una protección nueva.

**Soporte real del cerrojo.** Web Locks está en Chrome 69+, Firefox 96+ y
Safari 15.4+ — en MDN figura como *Baseline widely available* desde marzo de
2022. Pide **contexto seguro**, y eso se cumple: el failover a la LAN cambia la
*base de la API* dentro del interceptor de `apiClient`, no el origen de la
página, que sigue siendo HTTPS. O sea: en los navegadores con los que se cobra,
el candado existe.

**Cómo se comporta sin él, medido.** La suite de Jest corre en jsdom, donde
`navigator` existe y `navigator.locks` **no**: es exactamente la rama del
navegador viejo, y es la que ejercitan todas las pruebas de cola de esta
carpeta. El código cae a `_ejecutarProcessQueue()` directamente
(`lib/offline/syncManager.ts:427`), así que **no bloquea ningún reintento** y no
descarta nada de la cola: sin candado no hay a quién negarle el turno. Lo que se
pierde es solo la serialización *entre pestañas*.

**Lo que queda debajo.** La garantía definitiva es del backend: seis modelos del
esquema llevan `idempotencyKey String? @unique`, y la clave **se genera una sola
vez al encolar** y se guarda dentro del payload en IndexedDB
(`lib/offline/offlineQueue.ts:207`). Por eso cada reintento y cada pestaña
mandan la *misma* clave, y el índice único rechaza el duplicado en la base de
datos, no en el navegador.

**Decisión: no se añade coordinación persistente en IndexedDB.** Solo cambiaría
algo en un navegador anterior a 2022 y con dos pestañas abiertas a la vez, y en
ese caso el duplicado ya lo rechaza la columna única. Una marca de "pestaña
trabajando" guardada en IndexedDB traería además el problema que el Web Lock no
tiene: si la pestaña muere sin limpiarla, la marca se queda puesta y bloquea
reintentos legítimos, que es justo lo que el mandato prohíbe.

**Riesgo residual que se conserva, sin solucion nueva.** En un navegador sin Web
Locks, dos pestañas abiertas a la vez pueden mandar **solicitudes redundantes**
—no efectos duplicados: el efecto financiero lo corta la columna única—. Se deja
anotado como riesgo residual y **no** se añade ningún mecanismo adicional de
bloqueo: la idempotencia financiera está demostrada arriba, y un cerrojo
persistente traería el problema de quedarse puesto.
