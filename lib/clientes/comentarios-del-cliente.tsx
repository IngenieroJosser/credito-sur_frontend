'use client';

import { DollarSign } from 'lucide-react';
import { formatFechaBogota, formatHoraBogota } from '@/lib/format-date';
import { getBogotaDateKey } from '@/lib/rutas-core';
import { humanizeEnumLabel } from '@/lib/display-labels';
import { prestamosService } from '@/services/prestamos-service';
import type {
  Cliente as ClienteBackend,
  PagoDeCliente,
  PrestamoDeCliente,
} from '@/services/clientes-service';
import type { Comentario, Pago } from '@/components/cliente/DetalleCliente';

/** Grupo de Comentarios para lo que no pertenece a un credito concreto. */
const ETIQUETA_GENERAL_CLIENTE = 'General del cliente'

/** "Nevera duplex · En mora": con lo que se reconoce el credito en Comentarios. */
export const etiquetaPrestamoDe = (p: PrestamoDeCliente): string => {
  const producto = p.producto?.nombre?.trim()
    || (p.tipoPrestamo === 'ARTICULO' ? 'Artículo' : 'Préstamo')
  // El estado llega como enum («EN_MORA»): se muestra en español, nunca crudo.
  const estado = humanizeEnumLabel(p.estado)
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
      prestamoEtiqueta: p ? etiquetaPrestamoDe(p) : ETIQUETA_GENERAL_CLIENTE,
      elemento: `Visita ${v.fechaVisita} · ${humanizeEnumLabel(v.estadoVisita)}`,
    })
  }
  /*
   * Pagos que no se pudieron atar a un credito de la lista (prestamoId vacio
   * o el credito ya no esta entre los del cliente): antes se perdian en
   * silencio. Se muestran en el grupo general del cliente.
   */
  const conNota = new Set(
    items.filter((c) => c.id.startsWith('pago-nota-')).map((c) => c.id.slice('pago-nota-'.length)),
  )
  for (const pg of data.pagos ?? []) {
    if (conNota.has(pg.id) || !pg.notas?.trim()) continue
    const p = prestamos.find((x) => x.id === pg.prestamoId)
    items.push({
      id: `pago-nota-${pg.id}`,
      fecha: formatFechaHora(pg.fechaPago),
      autor: `Pago ${pg.numeroPago}`,
      rolAutor: 'Pago registrado',
      contenido: pg.notas.trim(),
      tipo: 'observacion',
      avatarColor: 'bg-emerald-600',
      prestamoId: p?.id ?? null,
      prestamoEtiqueta: p ? etiquetaPrestamoDe(p) : ETIQUETA_GENERAL_CLIENTE,
      elemento: `Pago ${pg.numeroPago}`,
      pagoId: pg.id,
    })
  }
  /*
   * Situaciones del cliente que no pertenecen a un credito concreto: la
   * restriccion de credito (lista negra) es la principal. Se muestra como
   * estado actual, no como historial.
   */
  if (data.enListaNegra) {
    items.push({
      id: 'situacion-lista-negra',
      fecha: data.fechaListaNegra ?? data.actualizadoEn ?? '',
      autor: 'Sistema',
      rolAutor: 'Estado del cliente',
      contenido: `Cliente en lista negra${data.razonListaNegra ? `: ${data.razonListaNegra}` : '.'}`,
      tipo: 'incidencia',
      avatarColor: 'bg-rose-600',
      prestamoId: null,
      prestamoEtiqueta: ETIQUETA_GENERAL_CLIENTE,
      elemento: 'Restricción de crédito',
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
        prestamoId: p.id ?? null,
        prestamoEtiqueta: etiquetaPrestamoDe(p),
        historico: {
          prestamoId: p.id ?? null,
          credito: etiquetaPrestamoDe(p),
          numeroCuota: c.numeroCuota ?? null,
          totalCuotas: p.cantidadCuotas ?? null,
          // La fecha que manda es la efectiva: si la cuota fue prorrogada, el
          // vencimiento real es el nuevo, no el original.
          fechaVencimiento:
            c.fechaEfectiva ?? c.fechaVencimientoProrroga ?? c.fechaVencimiento ?? null,
          montoCuota:
            c.montoCuota ?? c.montoNominal ?? c.montoCuotaNormal ?? c.monto ?? null,
          estadoCuota: c.estadoActual ?? c.estado ?? null,
          // Prisma devuelve los Decimal como string: hay que pasarlos a numero
          // o `Cifra` —que exige number— pinta «—» en vez del valor.
          interesMora: c.montoInteresMora != null ? Number(c.montoInteresMora) : null,
          capitalCuota: c.montoCapital != null ? Number(c.montoCapital) : null,
          interesCuota: c.montoInteres != null ? Number(c.montoInteres) : null,
          estadoCredito: p.estado ?? null,
          saldoPendienteCredito:
            p.saldoPendiente != null ? Number(p.saldoPendiente) : null,
          frecuenciaPago: p.frecuenciaPago ?? null,
        },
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
  /*
   * Mismo sello que escribe el backend en `lineaDeSeguimiento`
   * (`anexar-seguimiento.ts`): `AAAA-MM-DD HH:mm` en hora de Bogotá. La
   * llave ISO primero para que el orden por fecha de la pestaña siga
   * funcionando — `DD/MM/YYYY` no lo parsea `Date.parse` y las notas
   * manuales se hundían al final de la lista.
   */
  const ahora = new Date()
  const sello = `${getBogotaDateKey(ahora)} ${formatHoraBogota(ahora)}`
  const linea = `[${sello} · ${autorNombre}] ${nota.trim()}`
  const notasActuales = String(prestamo?.notas ?? '').trimEnd()
  await prestamosService.actualizarPrestamo(prestamoId, {
    notas: notasActuales ? `${notasActuales}\n${linea}` : linea,
  })
  return { linea, prestamoEtiqueta: prestamo ? etiquetaPrestamoDe(prestamo) : 'Cliente' }
}

/** La forma de `PagoDeCliente` que leen los mapeos de las tres vistas. */
export type { PagoDeCliente };
