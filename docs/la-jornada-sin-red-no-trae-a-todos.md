# Sin red, la jornada del cobrador no trae a todos los clientes

**Hallazgo abierto**, medido el 09-12-2026 sobre `next build` + `next start`
contra la base aislada. No se arregla en esta intervención: se deja medido,
localizado y con las hipótesis descartadas, porque arreglarlo toca
`VistaCobrador.tsx` —la pantalla del dinero— y hace falta decidir primero qué
lista es la correcta.

## Lo medido

Mismo cobrador, misma ruta, mismo día, misma sesión. Se entra con señal, se
corta la red y se recarga (arranque en frío, que es el caso real):

| | con señal | sin red |
|---|---|---|
| Tarjetas en **Mi Ruta** (la jornada) | **23** | **3** |
| Tarjetas en **Mis clientes** | — | 42 |
| Filtros pulsados | `HOY`, `Todo` | `HOY`, `Todo` (los mismos) |

Y pulsar los filtros no lo cambia: sin red, `Todo` → 3, `Día` → 3, `Mi Ruta`
→ 3. O sea que **no es el filtro visible**.

## No es la copia local: los datos están

Leída la base `creditsur-offline` desde el navegador justo antes de cortar la
red:

```
clientes: 103   (todos con rutaId)
rutas: 1
prestamos: 88   (ninguno con rutaId)
cuotas: 1.010
```

Así que el cobrador tiene en el teléfono los 103 clientes de su ruta y las
1.010 cuotas, y la pantalla le muestra 3.

## Dónde está, y qué queda por decidir

La reconstrucción sin red está en `components/dashboards/VistaCobrador.tsx`, en
el `catch` del cargador de la ruta (alrededor de la línea 1313). Hace:

1. `offlineClientes.filter(c => c.rutaId === miRuta.id)` → los 103 pasan;
2. por cada cliente, `offlinePrestamos.find(...)` con estado operativo —y en la
   copia hay 88 préstamos para 103 clientes, así que algunos se quedan sin
   préstamo—;
3. por cada préstamo, `offlineCuotas.find(cq => cq.prestamoId === p.id && cq.estado !== 'PAGADA')`;
4. y el resultado entero va a `setVisitasBase`.

De 103 visitas construidas se pintan 3, así que el recorte ocurre **después**
del mapeo, en la regla que decide quién sale en la lista de la jornada
(`debeMostrarseEnListaDeRuta`), alimentada con los campos que esa
reconstrucción rellena: `proximaVisita` sale de la cuota —o de la cadena
literal `'Offline'` cuando no hay cuota— y `periodoRuta` se deriva de la
frecuencia del préstamo.

Lo que hay que decidir antes de tocar nada: **qué lista es la correcta**. Con
señal la jornada la decide el servidor (`GET /routes/:id/daily-visits`); sin
señal la decide el navegador con otros campos. Igualarlas es el arreglo, y
elegir cuál manda no es una decisión técnica.

## Por qué importa

Es el único rol que trabaja en la calle y es el camino del dinero: un cobrador
que recarga sin cobertura ve 3 de 23 clientes. No falla nada a la vista —la app
arranca, la jornada se ve, los botones funcionan—, simplemente faltan clientes,
que es la clase de fallo que no se nota hasta el cierre.

Lo que **sí** está comprobado y sigue en pie:

- la app arranca sin red tras un F5 (`e2e/sin-senal.e2e.ts`);
- la jornada activada con señal sigue dejando cobrar tras el arranque en frío
  (`e2e/la-jornada-activada-vale-sin-senal.e2e.ts`), y esa prueba imprime las
  dos cifras en cada corrida para que esta diferencia no se pierda de vista;
- un pago hecho sin red sube al volver la señal y baja el saldo exactamente una
  cuota (`e2e/el-pago-sin-senal-sube-al-volver.e2e.ts`).
