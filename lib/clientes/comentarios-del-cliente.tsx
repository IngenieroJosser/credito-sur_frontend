'use client';

import { DollarSign } from 'lucide-react';
import { formatFechaBogota } from '@/lib/format-date';
import { prestamosService } from '@/services/prestamos-service';
import type {
  Cliente as ClienteBackend,
  PagoDeCliente,
  PrestamoDeCliente,
} from '@/services/clientes-service';
import type { Comentario, Pago } from '@/components/cliente/DetalleCliente';

/** "Nevera duplex · ACTIVO": con lo que se reconoce el credito en Comentarios. */
export const etiquetaPrestamoDe = (p: PrestamoDeCliente): string => {
  const producto = p.producto?.nombre?.trim()
    || (p.tipoPrestamo === 'ARTICULO' ? 'Artículo' : 'Préstamo')
  const estado = String(p.estado ?? '').trim()
  return estado ? `${producto} · ${estado}` : producto
}

const formatFechaHora = (dateStr: string | undefined | null): string => {
  if (!dateStr) return '—'
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return String(dateStr)
  return formatFechaBogota(d)
}

/**
 * Las notas del credito (`Prestamo.notas`) como comentarios.
 *
 * Las lineas `[fecha · autor] texto` son comentarios uno a uno (así se guardan
 * desde "Nuevo Comentario"); el resto del texto se muestra como una sola nota
 * del credito, que es como la edita el formulario de plan.
 */
function comentariosDeNotasPrestamo(
  notas: string | null | undefined,
  prestamoId: string,
  prestamoEtiqueta: string,
): Comentario[] {
  const texto = String(notas ?? '')
  if (!texto.trim()) return []
  const sueltas: string[] = []
  const items: Comentario[] = []
  texto.split('\n').forEach((linea, i) => {
    const l = linea.trim()
    if (!l) return
    const m = l.match(/^\[([^\]]+)\]\s*([\s\S]*)$/)
    const partes = m?.[1].split('·').map((s) => s.trim()).filter(Boolean) ?? []
    if (m && partes.length >= 2 && m[2].trim()) {
      items.push({
        id: `nota-${prestamoId}-${i}`,
        fecha: partes[0],
        autor: partes.slice(1).join(' · '),
        rolAutor: 'Comentario',
        contenido: m[2].trim(),
        tipo: 'observacion',
        avatarColor: 'bg-indigo-600',
        prestamoId,
        prestamoEtiqueta,
        elemento: 'Comentario',
      })
    } else {
      sueltas.push(l)
    }
  })
  if (sueltas.length) {
    items.unshift({
      id: `nota-${prestamoId}`,
      fecha: '—',
      autor: 'Registro del crédito',
      rolAutor: '',
      contenido: sueltas.join('\n'),
      tipo: 'observacion',
      avatarColor: 'bg-slate-500',
      prestamoId,
      prestamoEtiqueta,
      elemento: 'Notas del crédito',
    })
  }
  return items
}

/**
 * Todo lo que se "comenta" sobre los creditos del cliente, agrupable por
 * credito: las notas del credito, las notas de cada pago y las notas que el
 * cobrador dejo en sus visitas de ruta.
 */
export function construirComentarios(data: ClienteBackend): Comentario[] {
  const items: Comentario[] = []
  const prestamos = data.prestamos ?? []
  for (const p of prestamos) {
    const etiqueta = etiquetaPrestamoDe(p)
    items.push(...comentariosDeNotasPrestamo(p.notas, p.id, etiqueta))
    for (const pg of data.pagos ?? []) {
      if (pg.prestamoId !== p.id || !pg.notas?.trim()) continue
      items.push({
        id: `pago-nota-${pg.id}`,
        fecha: formatFechaHora(pg.fechaPago),
        autor: `Pago ${pg.numeroPago}`,
        rolAutor: 'Pago registrado',
        contenido: pg.notas.trim(),
        tipo: 'observacion',
        avatarColor: 'bg-emerald-600',
        prestamoId: p.id,
        prestamoEtiqueta: etiqueta,
        elemento: `Pago ${pg.numeroPago}`,
        pagoId: pg.id,
      })
    }
  }
  for (const v of data.registrosVisitas ?? []) {
    const p = prestamos.find((x) => x.id === v.prestamoId)
    const nombre = [v.cobrador?.nombres, v.cobrador?.apellidos]
      .filter(Boolean).join(' ').trim() || 'Cobrador'
    items.push({
      id: `visita-${v.id}`,
      fecha: v.fechaVisita,
      autor: nombre,
      rolAutor: 'Visita de ruta',
      contenido: String(v.notas ?? '').trim(),
      tipo: 'visita',
      avatarColor: 'bg-blue-600',
      prestamoId: v.prestamoId,
      prestamoEtiqueta: p ? etiquetaPrestamoDe(p) : 'Cliente',
      elemento: `Visita ${v.fechaVisita} · ${String(v.estadoVisita ?? '').replace(/_/g, ' ')}`,
    })
  }
  const ts = (f: string) => {
    const t = Date.parse(f)
    return Number.isNaN(t) ? 0 : t
  }
  return items.sort((a, b) => ts(b.fecha) - ts(a.fecha))
}

/**
 * Los abonos que la importacion dejo en las cuotas (fechaPago + montoPagado)
 * no tienen `Pago` detras: sin este paso el historial del portal no los
 * mostraba. Se excluyen las cuotas que SI tienen pago real (viene en
 * `detalles`), para no duplicarlas.
 */
export function pagosHistoricosDeCuotas(data: ClienteBackend): Pago[] {
  const cubiertas = new Set<string>()
  for (const pg of data.pagos ?? []) {
    for (const d of pg.detalles ?? []) {
      const cid = d?.cuota?.id
      if (cid) cubiertas.add(cid)
    }
  }
  const items: Pago[] = []
  for (const p of data.prestamos ?? []) {
    for (const c of p.cuotas ?? []) {
      const monto = Number(c.montoPagado ?? 0)
      if (!c.fechaPago || !(monto > 0) || !c.id || cubiertas.has(c.id)) continue
      items.push({
        id: `hist-${c.id}`,
        fecha: String(c.fechaPago),
        monto,
        cuota: c.numeroCuota != null ? String(c.numeroCuota) : '—',
        metodo: 'Importado',
        estado: 'confirmado',
        icono: <DollarSign className="w-5 h-5" />,
      })
    }
  }
  return items
}

/** Une los pagos reales con los historicos y los ordena del mas reciente al mas viejo. */
export function unirPagosDelCliente(reales: Pago[], historicos: Pago[]): Pago[] {
  const ts = (f: string) => {
    const t = Date.parse(f)
    return Number.isNaN(t) ? 0 : t
  }
  return [...reales, ...historicos].sort((a, b) => ts(b.fecha) - ts(a.fecha))
}

/**
 * Guarda el comentario dentro de las notas del credito elegido, como linea
 * `[fecha · autor] texto` (la forma que `construirComentarios` desglosa).
 * Devuelve la linea escrita; lanza si el backend rechaza el guardado.
 */
export async function agregarComentarioACredito(
  cliente: ClienteBackend,
  prestamoId: string,
  autorNombre: string,
  nota: string,
): Promise<{ linea: string; prestamoEtiqueta: string }> {
  const prestamo = (cliente.prestamos ?? []).find((p) => p.id === prestamoId)
  const linea = `[${formatFechaBogota(new Date())} · ${autorNombre}] ${nota.trim()}`
  const notasActuales = String(prestamo?.notas ?? '').trimEnd()
  await prestamosService.actualizarPrestamo(prestamoId, {
    notas: notasActuales ? `${notasActuales}\n${linea}` : linea,
  })
  return { linea, prestamoEtiqueta: prestamo ? etiquetaPrestamoDe(prestamo) : 'Cliente' }
}

/** La forma de `PagoDeCliente` que leen los mapeos de las tres vistas. */
export type { PagoDeCliente };
