# Guía de Migración CSR → SSR en Next.js App Router

## 📋 Visión General

Esta guía documenta el patrón establecido para migrar páginas de Client-Side Rendering (CSR) a Server-Side Rendering (SSR) en nuestra aplicación Next.js.

## ✅ Beneficios de SSR

1. **Performance**: Primera carga más rápida, sin "loading states"
2. **SEO**: Contenido indexable por motores de búsqueda
3. **Experiencia de Usuario**: Datos siempre frescos, sin necesidad de `useEffect`
4. **Menos JavaScript**: Menor bundle size en el cliente
5. **Seguridad**: Tokens y datos sensibles nunca expuestos al cliente

## 🏗️ Arquitectura del Patrón

Cada página SSR se compone de 3 archivos:

```
app/[ruta]/
├── page.tsx                    # Server Component (obtiene datos)
├── [nombre]-client.tsx         # Client Component (interactividad)
lib/
└── [nombre]-data.tsx          # Helpers de datos (fetch + lógica)
```

### 1. **Server Component** (`page.tsx`)

**Responsabilidades:**

- Verificar autenticación (cookies)
- Obtener datos del backend
- Pasar datos al Client Component
- Redirecciones basadas en permisos

**Ejemplo:**

```tsx
// app/admin/page.tsx
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DashboardClient } from "./dashboard-client";
import { getDashboardData } from "@/lib/dashboard-data";

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get("token")?.value;
  const userCookie = cookieStore.get("user")?.value;

  if (!token || !userCookie) {
    redirect("/");
  }

  const userData = JSON.parse(userCookie);
  const data = await getDashboardData(userData.rol);

  return <DashboardClient data={data} />;
}
```

### 2. **Client Component** (`[nombre]-client.tsx`)

**Responsabilidades:**

- Manejar interactividad (clicks, filtros, modales)
- Gestionar estado local (no datos de backend)
- Animaciones y efectos visuales

**Ejemplo:**

```tsx
// app/admin/dashboard-client.tsx
"use client";

import { useState } from "react";

interface DashboardClientProps {
  data: DashboardData;
}

export function DashboardClient({ data }: DashboardClientProps) {
  const [timeFilter, setTimeFilter] = useState("month");

  return (
    <div>
      {/* Usar data sin fetching */}
      {data.metrics.map((metric) => (
        <MetricCard key={metric.id} {...metric} />
      ))}
    </div>
  );
}
```

### 3. **Data Helper** (`lib/[nombre]-data.tsx`)

**Responsabilidades:**

- Fetch de datos desde el backend
- Transformación de datos
- Manejo de errores

**Ejemplo:**

```tsx
// lib/dashboard-data.tsx
const API_URL = process.env.NEXT_PUBLIC_API_URL;

export async function getDashboardData(rol: string) {
  const response = await fetch(`${API_URL}/dashboard/stats?rol=${rol}`, {
    cache: "no-store", // Siempre datos frescos
  });

  if (!response.ok) {
    throw new Error("Failed to fetch dashboard data");
  }

  return response.json();
}
```

## 🔄 Proceso de Migración

### Paso 1: Identificar datos y lógica

Separar:

- **Datos del backend** → Server Component
- **Estado local (UI)** → Client Component

### Paso 2: Crear el Data Helper

```tsx
// lib/[nombre]-data.tsx
export async function getData() {
  const res = await fetch("...", { cache: "no-store" });
  return res.json();
}
```

### Paso 3: Crear el Client Component

```tsx
// app/[ruta]/[nombre]-client.tsx
"use client";

export function MyPageClient({ data }) {
  const [filter, setFilter] = useState("all");
  // Solo estado de UI, NO fetching
}
```

### Paso 4: Convertir la página a Server Component

```tsx
// app/[ruta]/page.tsx
import { getData } from "@/lib/[nombre]-data";
import { MyPageClient } from "./[nombre]-client";

export default async function MyPage() {
  const data = await getData();
  return <MyPageClient data={data} />;
}
```

## 🎯 Ejemplo Completo: Página de Clientes

### Antes (CSR):

```tsx
'use client';

export default function ClientesPage() {
  const [clientes, setClientes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    fetch('/api/clientes')
      .then(r => r.json())
      .then(data => {
        setClientes(data);
        setLoading(false);
      });
  }, []);

  if (loading) return <Spinner />;

  return (
    <div>
      <input value={search} onChange={e => setSearch(e.target.value)} />
      {clientes.map(...)}
    </div>
  );
}
```

### Después (SSR):

**1. Data Helper:**

```tsx
// lib/clientes-data.tsx
export async function getClientes() {
  const res = await fetch(`${API_URL}/clientes`, {
    cache: "no-store",
  });
  return res.json();
}
```

**2. Client Component:**

```tsx
// app/admin/clientes/clientes-client.tsx
'use client';

export function ClientesClient({ clientes }) {
  const [search, setSearch] = useState('');

  const filtered = clientes.filter(c =>
    c.nombre.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div>
      <input value={search} onChange={e => setSearch(e.target.value)} />
      {filtered.map(...)}
    </div>
  );
}
```

**3. Server Component:**

```tsx
// app/admin/clientes/page.tsx
import { getClientes } from "@/lib/clientes-data";
import { ClientesClient } from "./clientes-client";

export default async function ClientesPage() {
  const clientes = await getClientes(); // Se ejecuta en el servidor
  return <ClientesClient clientes={clientes} />;
}
```

## 🔐 Autenticación en SSR

### Usando Cookies (Recomendado)

```tsx
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function ProtectedPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get("token")?.value;

  if (!token) {
    redirect("/");
  }

  // Usar token para fetch
  const data = await fetch(API_URL, {
    headers: { Authorization: `Bearer ${token}` },
  });
}
```

## 📊 Caché y Revalidación

### Sin caché (datos siempre frescos):

```tsx
fetch(url, { cache: "no-store" });
```

### Con caché (30 segundos):

```tsx
fetch(url, { next: { revalidate: 30 } });
```

### Revalidación manual:

```tsx
import { revalidatePath } from 'next/cache';

// En un Server Action
export async function updateCliente(formData) {
  await fetch(...);
  revalidatePath('/admin/clientes');
}
```

## 🚀 Server Actions (Mutaciones)

Para formularios y acciones del usuario:

```tsx
// app/admin/clientes/actions.ts
"use server";

import { revalidatePath } from "next/cache";

export async function createCliente(formData: FormData) {
  const nombre = formData.get("nombre");

  await fetch(`${API_URL}/clientes`, {
    method: "POST",
    body: JSON.stringify({ nombre }),
  });

  revalidatePath("/admin/clientes");
}
```

Uso en el cliente:

```tsx
"use client";

import { createCliente } from "./actions";

export function NuevoClienteForm() {
  return (
    <form action={createCliente}>
      <input name="nombre" />
      <button type="submit">Crear</button>
    </form>
  );
}
```

## 📝 Checklist de Migración

- [ ] Identificar datos del backend vs estado de UI
- [ ] Crear `lib/[nombre]-data.tsx` con funciones de fetch
- [ ] Crear `[nombre]-client.tsx` con directiva `'use client'`
- [ ] Convertir `page.tsx` a async Server Component
- [ ] Eliminar `useEffect` de fetching
- [ ] Eliminar estados de loading
- [ ] Mover autenticación a cookies
- [ ] Implementar Server Actions para mutaciones
- [ ] Probar la página
- [ ] Verificar que no haya hydration errors

## ⚠️ Errores Comunes

### 1. Hydration Mismatch

**Problema:** Diferencias entre servidor y cliente
**Solución:** No usar `Date.now()` o `Math.random()` directamente en componentes SSR

### 2. "You're importing a component that needs useState..."

**Problema:** Olvidaste `'use client'` en un componente interactivo
**Solución:** Agregar `'use client'` al inicio del archivo

### 3. Cookies/Headers no disponibles

**Problema:** Intentando usar `cookies()` en cliente
**Solución:** Solo usar en Server Components

## 🎓 Próximos Pasos

1. Migrar Dashboard (✅ Completado)
2. Migrar Clientes
3. Migrar Préstamos
4. Migrar Pagos
5. Migrar Reportes

---

**Nota:** Esta arquitectura es extensible y mantenible. Sigue este patrón para todas las páginas nuevas.
