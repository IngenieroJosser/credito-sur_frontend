# El estado de la visita no es el mismo para todos

**Hallazgo abierto con decisión de negocio pendiente.** Medido el 09-12-2026.
No se arregla aquí porque elegir la respuesta correcta no es una decisión
técnica: es decidir qué significa «pagado» en la jornada.

## 1. Un abono parcial se cuenta como «pagado»

Sonda sobre `lib/rutas/map-daily-visits-to-visitas.ts` (el mapeador que usan la
pantalla de ruta de **admin** y la de **coordinador**), con un crédito de cuota
36.000 y un abono de 5.000 en el día:

| entrada | estado que sale |
|---|---|
| `recaudadoDelDia: 5000`, cuota 36.000, saldo 684.000 | **`pagado`** |
| `recaudadoDelDia: 0`, lo demás igual | `pendiente` |

La decisión está en `map-daily-visits-to-visitas.ts:198-204`:

```ts
recaudadoDelDia > 0 || estadoGestion === 'PAGO_REGISTRADO' || estadoCuota === 'PAGADA'
  ? 'pagado'
  : hayMoraOperativa ? 'en_mora' : 'pendiente'
```

`recaudadoDelDia > 0` no se compara nunca con la cuota. Un peso basta para que
el cliente salga en verde y deje de aparecer entre los que quedan por cobrar.

## 2. Y el cobrador lo decide con otra regla

`lib/ruta-visitas-mapper.ts:288-292`, que alimenta la vista del cobrador, usa
una condición distinta:

```ts
if (saldoTotalToken <= 0) estado = 'pagado'
else if (tieneMora) estado = 'en_mora'
```

Es decir: para el cobrador «pagado» es **el crédito entero liquidado**, y para
el admin es **cualquier cosa cobrada hoy**. `VistaCobrador.tsx` reescribe ese
estado en algunos caminos con `recaudadoDelDia` (`:1384`, `:3987`) y en otros
no (`:1154`, `:1206`), así que la misma visita puede verse de dos maneras
dentro de la misma pantalla.

## 3. La pregunta que hay que contestar antes de tocar nada

**En la jornada, ¿un abono parcial deja al cliente «cobrado» o sigue
pendiente?** Las dos respuestas son defendibles:

- *cobrado*: el cobrador ya pasó, y volver sería ir dos veces;
- *pendiente*: falta dinero de la cuota de hoy, y el verde dice que no falta.

Según la respuesta, el arreglo es comparar `recaudadoDelDia` con la cuota
exigible —y entonces hace falta un tercer estado, «cobrado en parte»— o dejar
la regla del admin y llevarla también al cobrador. Lo que no puede quedarse es
una regla distinta por pantalla: es el mismo problema que ya se cerró con
`debeMostrarseEnListaDeRuta`, donde había cuatro `filterByDate` decidiendo lo
mismo de cuatro maneras.

## 4. Lo que sí está medido y cerrado

- Quién sale en la lista de la jornada lo decide **una sola** regla,
  `debeMostrarseEnListaDeRuta`.
- La diferencia entre lo que se ve con red y sin red es otro hallazgo, y está
  aparte: [`la-jornada-sin-red-no-trae-a-todos.md`](./la-jornada-sin-red-no-trae-a-todos.md).

## Límite de esta medición

La sonda alimenta el mapeador con una fila sintética: mide la REGLA, no el
recorrido completo contra el servidor. La regla es lo que divergía, y es lo que
se decide.
