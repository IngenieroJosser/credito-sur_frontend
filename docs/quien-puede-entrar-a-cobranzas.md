# Quién puede llegar a la pantalla del cobrador

Resultado de investigar el hallazgo de que la protección por rol de
`VistaCobrador` «dependía de la navegación y no de una guarda de render».

## Conclusión: el hallazgo no se confirma

**La guarda de render existe y es suficiente.** No hay exposición que corregir y
no se duplicó ningún control.

`app/cobranzas/page.tsx` es el **único** sitio del proyecto que monta
`VistaCobrador` (comprobado con una búsqueda en todo el árbol: las otras 19
apariciones del nombre son comentarios). Y lo monta así:

```tsx
const [authorized, setAuthorized] = useState<boolean | null>(null)
// ...el efecto comprueba el rol...
if (authorized === null) return null
if (!authorized) return <NotFoundPage />
return <VistaCobrador />
```

El primer render devuelve `null`: no monta nada. El efecto solo pasa el estado
a `true` si el rol es `COBRADOR`; para cualquier otro se queda en `null` y
redirige. `VistaCobrador` no se monta **ni un render**, así que no se disparan
sus peticiones ni se lee su copia local.

## Lo comprobado, caso a caso

`__tests__/app/cobranzas/quien-puede-entrar.test.tsx` — 12 pruebas. La aserción
que importa en todas no es el redirect: es `vecesMontado`, un contador en el
doble de `VistaCobrador`.

| Caso | Resultado |
|---|---|
| `COBRADOR` | monta, sin redirect |
| Los otros seis roles, por URL directa | **0 montajes**, redirect a su panel |
| Sin sesión | 0 montajes, `/login` |
| Sesión ilegible (JSON roto) | 0 montajes, `/login` |
| Rol desconocido | 0 montajes, `/login` |
| Sesión sin campo `rol` | 0 montajes, `/login` |
| Con `useEffect` anulado —el instante antes de la guarda— | documento **vacío**, 0 montajes |

El último es el punto exacto del hallazgo, y hace falta anular el efecto para
verlo porque `render` ya los corre.

**Comprobada al revés.** Con el defecto metido a mano —`if (authorized === null)
return <VistaCobrador />`— fallan **11 de las 12** pruebas. La centinela mira.

## Por qué no se añade nada más

- **El frontend no es la autoridad de seguridad.** Los endpoints de
  `routes.controller.ts` que usa esta pantalla llevan `@Roles` con
  `JwtAuthGuard` + `RolesGuard`, uno por uno. Un rol que forzara el montaje no
  obtendría datos. Lo que esta guarda evita es el ruido y la confusión, no el
  acceso.
- **Revocación de permisos con el token todavía vigente:** `lib/api/api.ts`
  trata el 401 sin redirigir —el token es válido, lo que falta es permiso— y la
  petición simplemente no trae datos. El backend decide; el cliente no finge.
- **Token expirado:** se limpia la sesión y se navega a `/login?expired=1` con
  `window.location.href`, que es una recarga completa: se desmonta todo.
- **Cambio de rol:** exige un token nuevo, o sea un inicio de sesión nuevo, que
  pasa otra vez por la guarda.
- **Datos cacheados e IndexedDB:** solo los lee `VistaCobrador`, que para un rol
  ajeno no se monta.

## Lo que se deja como está

`if (!authorized) return <NotFoundPage />` es **inalcanzable**: `authorized`
nunca se pone en `false` —los roles ajenos se quedan en `null` y redirigen—.
Es código muerto inofensivo y quitarlo no cambia ningún resultado, así que no se
toca.
