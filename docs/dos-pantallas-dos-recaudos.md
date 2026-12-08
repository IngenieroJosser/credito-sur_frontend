# La misma cifra calculada por dos caminos: reportes operativos

Hallazgo de la revisión estructural de diciembre de 2026. **No se ha cambiado
nada.** Requiere una decisión de negocio sobre cuál de las dos cifras es la
correcta, y hasta entonces el comportamiento actual se conserva tal cual.

## Qué se encontró

`app/admin/reportes/operativos/page.tsx` (533 líneas) y
`app/supervisor/reportes/operativos/page.tsx` (345 líneas) son dos copias de la
misma pantalla —58 bloques de código repetidos entre ellas, el segundo foco de
duplicación del frontend— y **han divergido en cómo obtienen el recaudo y la
meta**.

### El supervisor se cree al servidor

Toma las tres cifras del cuerpo de la respuesta, sin tocarlas
(`app/supervisor/reportes/operativos/page.tsx:43-51`):

```ts
const {
  rendimientoRutas,
  totalRecaudo,
  totalMeta: totalObjetivo,
  porcentajeGlobal,
  ...
} = reportData
```

Es internamente coherente: el porcentaje que muestra es el que el servidor
calculó con ese mismo recaudo y esa misma meta.

### El admin recalcula la meta en el navegador

Lanza una llamada extra por cada ruta y vuelve a calcular la meta del lado del
cliente (`app/admin/reportes/operativos/page.tsx:127-135`):

```ts
const ids = reportData.rendimientoRutas.map((ruta) => ruta.id).filter(Boolean)
void computeOperationalMetaByRouteIdsForTimeFilter(periodoCargado, ids).then(
  (metas) => { if (vigente) setMetasCalculadas({ reporte: reportData, metas }) },
)
```

y después suma esas metas recalculadas para las cifras grandes
(`:185-189`):

```ts
const totalRecaudo = rendimientoFiltrado.reduce((acc, r) => acc + Number(r?.recaudado || 0), 0)
const totalMeta = rendimientoFiltrado.reduce((acc, r) => acc + Number(r?.meta || 0), 0)
```

## Las dos consecuencias

**1. Las dos pantallas pueden mostrar recaudos distintos el mismo día.** Una
suma lo que recalculó en el navegador; la otra imprime lo que dijo el servidor.
Si el cálculo del cliente y el del servidor no coinciden —y no hay nada que lo
garantice: son dos implementaciones separadas— la empleada de cartera ve una
cifra en la vista de admin y otra en la de supervisor para la misma jornada.

**2. Dentro de la propia pantalla de admin, el recaudo y su porcentaje no
tienen por qué cuadrar.** El porcentaje prefiere el valor del servidor y solo
cae al cálculo propio si ese valor no es utilizable (`:190-194`):

```ts
const porcentajeGlobal = (() => {
  const raw = Number(data.porcentajeGlobal)
  if (Number.isFinite(raw) && raw >= 0) return raw
  return totalMeta > 0 ? Number(((totalRecaudo / totalMeta) * 100).toFixed(1)) : 0
})()
```

Así que en la tarjeta grande el «Recaudo Total» (`:243`) sale del cálculo del
navegador y el «% eficiencia» justo al lado (`:251`) sale del servidor. Dividir
una cifra por la otra no da el porcentaje que se muestra.

## Por qué no se ha unificado

Unificar las dos pantallas es lo que la duplicación pide, pero hacerlo obliga a
**elegir una de las dos cifras**, y esa elección cambia lo que la gente de
cartera lee en una pantalla de dinero. Eso no es una decisión de organización
del código.

Tampoco se puede resolver «quedándose con la del servidor» sin más: el cálculo
del navegador se añadió por algo, y la meta operativa ya dio un problema antes
—está registrado— precisamente porque la misma cifra significaba cosas
distintas en dos pantallas.

## Qué hace falta decidir

1. **Cuál es la meta operativa buena**: la que calcula el servidor o la que
   recalcula `computeOperationalMetaByRouteIdsForTimeFilter`. Si son la misma
   fórmula, el cálculo del cliente es trabajo repetido y se puede quitar. Si no
   lo son, hay que decir cuál manda.
2. **Si el supervisor debe ver lo mismo que el admin.** Hoy su pantalla no tiene
   el recálculo, ni el aviso de error (`mensajeDeError`), ni el `toast`. No está
   claro si eso es una restricción de rol o simplemente una copia que se quedó
   atrás.

## Cómo comprobarlo antes de decidir

Con la base de pruebas, pedir el reporte operativo del mismo día desde las dos
pantallas y comparar las tres cifras. Si coinciden, la unificación es segura y
el recálculo del cliente es redundante. Si no, la diferencia es el dato que hay
que llevar a la decisión.

La comparación hay que hacerla **API contra API**: una sonda con el driver `pg`
lee los `timestamp without time zone` como hora local y corre las fechas cinco
horas, así que mediría una diferencia que no existe.
