# Cobrar sin señal con la jornada ya activada

Qué se cambió, qué queda garantizado y —sobre todo— **qué no se puede
garantizar** cuando el aparato está desconectado.

## El defecto

`VistaCobrador` arrancaba con `rutaActivadaHoy = false` y lo resolvía pidiendo
`GET /routes/:id/activacion-hoy` con `cacheTTL: 0`. Sin conexión la petición
falla, el `catch` se la tragaba sin decir nada, el estado se quedaba en `false`
y `rutaOperable` bloqueaba **todas** las acciones de cobranza.

El resultado medido en la prueba de arranque en frío: la ruta se ve, los
clientes se ven, las cifras se ven —y los botones de Pago y Abono no abren
nada—. El cobrador que activó su ruta por la mañana, con señal, se quedaba sin
poder cobrar al entrar en una zona sin cobertura, y no hay forma de
desbloquearlo desde la calle.

## Por qué no se arregló subiendo el TTL

Un TTL más alto cachea *una respuesta HTTP* y no sabe de quién es, de qué ruta
ni de qué día:

- dos cobradores que comparten aparato comparten la caché;
- la respuesta de ayer serviría hoy;
- la caché no distingue «activada» de «no se pudo preguntar».

Lo que hace falta es una autorización **con dueño y con fecha**. Está en
[`lib/offline/activacion-de-jornada.ts`](../lib/offline/activacion-de-jornada.ts).

## Lo que se guarda

Solo lo que el **servidor** confirmó, nunca una suposición del cliente, y
siempre —también cuando el servidor dice que **no** está activada—. Si solo se
guardara el «sí», el respaldo de la mañana seguiría diciendo que la ruta está
activa después de que el servidor dijera lo contrario, y al cortarse la
conexión reviviría una autorización ya retirada.

Clave: `credisur:activacion-jornada:<usuarioId>:<rutaId>`.

Para que el registro sirva como respaldo tienen que cumplirse las **cuatro**
condiciones a la vez:

1. el usuario es el mismo que lo guardó —la clave lleva su id—;
2. la ruta es la misma;
3. la fecha operativa del registro es **hoy en hora de Bogotá**;
4. el reloj del aparato no ha ido hacia atrás.

El punto 4 necesita su propia guarda: la fecha de hoy se calcula con el reloj
del aparato, así que moverlo cambia qué día es. Hacia **adelante** no abre nada
—el registro de ayer deja de coincidir y queda bloqueado—. Hacia **atrás** sí
podría revivir la activación de un día anterior, y contra eso se guarda la
fecha operativa **más alta** que el servidor ha confirmado nunca
(`credisur:activacion-jornada:tope-fecha`): si el día que calcula el aparato es
anterior a esa, el reloj está atrasado y no se da respaldo.

Si falla cualquiera de las cuatro, **no hay respaldo y la pantalla se queda
bloqueada**. Es el lado seguro: un cobrador bloqueado llama a la oficina; un
cobrador cobrando sin autorización deja dinero sin respaldo.

Mientras se usa el respaldo, el botón de cierre dice
«Completar jornada (sin conexión)», para que no se confunda con el estado
confirmado por el servidor.

## La limitación, dicha expresamente

**Si a alguien le revocan el permiso o le reasignan la ruta mientras está sin
conexión, el aparato no puede enterarse.** Le seguirá dejando registrar pagos y
abonos hasta que recupere señal.

Esto es **inherente** a trabajar desconectado y no se puede cerrar desde el
cliente: la única forma de saber que un permiso cambió es preguntárselo al
servidor, y la premisa del caso es que no se le puede preguntar. Cualquier
diseño que pretenda cerrarlo —un TTL corto, una caducidad por horas— solo
cambia *cuánto* dura el agujero, a cambio de volver a bloquear al cobrador en
la calle, que es el defecto que se vino a arreglar.

Lo que sí está garantizado:

- **El backend es la autoridad final.** Los pagos encolados se validan al
  sincronizar; los que no se puedan aplicar quedan como **conflicto**, visibles,
  sin borrarse y sin aplicarse.
- **Al recuperar la señal manda el servidor.** El efecto de reconexión vuelve a
  preguntar `activacion-hoy` y su respuesta sustituye al respaldo: es la primera
  oportunidad de enterarse de la revocación. Si dice que no, la pantalla se
  bloquea y el respaldo guardado pasa a `operable: false`.
- **Los pagos ya encolados NO se borran** por una revocación ni por un cambio de
  asignación. Nada del camino de reconexión toca la cola.

## Alcance de la autorización local

- **Por usuario:** la clave lleva el id, así que otro cobrador en el mismo
  aparato no hereda nada.
- **Por ruta:** el respaldo de una ruta no abre otra.
- **Por jornada:** solo vale para el día operativo que el servidor confirmó.
- **No sustituye a los permisos:** el respaldo solo puede *recordar* un «sí» del
  servidor; nunca concederlo. Un cobrador al que el servidor nunca dijo «sí»
  nunca tiene respaldo.

## Dónde se comprueba

| Qué | Dónde |
|---|---|
| Las cuatro condiciones y la guarda del reloj, caso a caso | `__tests__/lib/activacion-de-jornada.test.ts` (15 pruebas) |
| Lo que la pantalla hace con ellas: guardar, cobrar sin señal, respaldo de otro cobrador / de ayer / de otra ruta, el «no» que sigue bloqueando, y la reconexión | `__tests__/components/dashboards/vista-cobrador/cobrar-sin-senal.test.tsx` (8 pruebas) |
| Sin respaldo válido la pantalla sigue bloqueada | `__tests__/components/dashboards/vista-cobrador/sin-conexion.test.tsx` |

## Límites de la medición

Las pruebas corren en jsdom con dobles de los servicios: ejercitan la regla y
el comportamiento de la pantalla, no el service worker ni IndexedDB reales. El
camino completo —`build` + `start`, cortar la red de verdad y sincronizar
después— no está cubierto por esta tanda; el service worker está deshabilitado
en desarrollo, así que esa comprobación exige producción y queda pendiente.
