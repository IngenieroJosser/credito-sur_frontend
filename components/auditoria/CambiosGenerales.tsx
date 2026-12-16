import type { RegistroAuditoria, ValorJson } from '@/services/auditoria-service'
import { humanizeEnumLabel, ROLE_LABELS } from '@/lib/display-labels'

/*
 * Vista amigable de los cambios de un evento de auditoría.
 *
 * El registro guarda `valoresAnteriores`, `valoresNuevos` y `cambios` como
 * objetos JSON crudos. `CambiosCliente` ya hace esto bien pero solo para
 * clientes y con su lista fija de campos; este componente hace lo mismo para
 * cualquier entidad: una fila por campo que cambió, con «Antes» y «Después».
 * El JSON crudo queda disponible aparte, en el modal, como opción técnica.
 */

const ETIQUETAS_CAMPO: Record<string, string> = {
  id: 'Identificador',
  nombre: 'Nombre',
  nombres: 'Nombres',
  apellidos: 'Apellidos',
  documento: 'Documento',
  dni: 'Documento',
  telefono: 'Teléfono',
  correo: 'Correo electrónico',
  direccion: 'Dirección',
  email: 'Correo electrónico',
  estado: 'Estado',
  monto: 'Monto',
  saldo: 'Saldo',
  fecha: 'Fecha',
  fechaInicio: 'Fecha de inicio',
  fechaFin: 'Fecha de fin',
  fechaPago: 'Fecha de pago',
  fechaVencimiento: 'Fecha de vencimiento',
  usuarioId: 'Usuario',
  usuario: 'Usuario',
  clienteId: 'Cliente',
  creditoId: 'Crédito',
  prestamoId: 'Crédito',
  pagoId: 'Pago',
  cajaId: 'Caja',
  rutaId: 'Ruta',
  motivo: 'Motivo',
  observaciones: 'Observaciones',
  notas: 'Notas',
  referencia: 'Referencia',
  cantidad: 'Cantidad',
  precio: 'Precio',
  tasa: 'Tasa',
  cuotas: 'Cuotas',
  total: 'Total',
  capital: 'Capital',
  interes: 'Interés',
  mora: 'Mora',
  createdAt: 'Creado',
  updatedAt: 'Actualizado',
  creadoEn: 'Creado',
  actualizadoEn: 'Actualizado',
}

function etiquetaCampo(clave: string): string {
  if (ETIQUETAS_CAMPO[clave]) return ETIQUETAS_CAMPO[clave]
  const legible = clave
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return legible.charAt(0).toUpperCase() + legible.slice(1)
}

function campos(valor: ValorJson | undefined): Record<string, ValorJson> {
  return valor && typeof valor === 'object' && !Array.isArray(valor)
    ? (valor as Record<string, ValorJson>)
    : {}
}

function esPrimitivo(valor: ValorJson | undefined): boolean {
  return valor === undefined || valor === null || ['string', 'number', 'boolean'].includes(typeof valor)
}

function texto(valor: ValorJson | undefined): string {
  if (valor === undefined) return 'Sin registro'
  if (valor === null || valor === '') return 'Sin dato'
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No'
  if (Array.isArray(valor)) {
    if (valor.every((v) => esPrimitivo(v))) return valor.map((v) => String(v)).join(', ')
    return `${valor.length} elemento(s)`
  }
  if (typeof valor === 'object') return JSON.stringify(valor)
  /*
   * Los enums viajan en MAYUSCULAS_CON_GUION («SUPER_ADMINISTRADOR», «EN_MORA»):
   * se muestran en español. Un texto normal (nombre, motivo) no entra aqui
   * porque no es todo mayusculas.
   */
  const s = String(valor)
  if (/^[A-ZÁÉÍÓÚÑ0-9_]+$/.test(s) && /[A-ZÁÉÍÓÚÑ]/.test(s)) {
    const clave = s.toUpperCase()
    return ROLE_LABELS[clave] || humanizeEnumLabel(s) || s
  }
  return s
}

export default function CambiosGenerales({ registro }: Readonly<{ registro: RegistroAuditoria }>) {
  const antes = campos(registro.valoresAnteriores)
  const despues = campos(registro.valoresNuevos)
  const claves = [...new Set([...Object.keys(antes), ...Object.keys(despues)])]
  const cambios = claves.filter(
    (k) => JSON.stringify(antes[k]) !== JSON.stringify(despues[k]),
  )

  const entradasCambios =
    registro.cambios && typeof registro.cambios === 'object' && !Array.isArray(registro.cambios)
      ? Object.entries(registro.cambios as Record<string, ValorJson>)
      : []

  if (!cambios.length && !entradasCambios.length) {
    return (
      <p className="text-sm text-slate-500 font-medium">
        Este registro no guardó valores anterior/posterior comparables.
      </p>
    )
  }

  return (
    <section aria-label="Cambios del registro" className="space-y-4">
      {cambios.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
            Campos modificados
          </h4>
          {cambios.map((k) => (
            <div key={k} className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,10rem)_1fr_1fr] sm:items-stretch sm:gap-3">
              <div className="flex items-center">
                <span className="text-sm font-bold text-slate-900">{etiquetaCampo(k)}</span>
              </div>
              <div className="min-w-0 rounded-lg bg-rose-50/70 border border-rose-100 p-3">
                <p className="text-[10px] font-bold text-rose-500 uppercase tracking-wider mb-0.5">Antes</p>
                <p className="text-sm text-slate-800 [overflow-wrap:anywhere] break-words">{texto(antes[k])}</p>
              </div>
              <div className="min-w-0 rounded-lg bg-emerald-50/70 border border-emerald-100 p-3">
                <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider mb-0.5">Después</p>
                <p className="text-sm text-slate-800 [overflow-wrap:anywhere] break-words">{texto(despues[k])}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {entradasCambios.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
            Cambios registrados
          </h4>
          <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
            {entradasCambios.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[minmax(0,10rem)_1fr] gap-3 px-3 py-2.5 bg-white">
                <dt className="text-sm font-semibold text-slate-500">{etiquetaCampo(k)}</dt>
                <dd className="text-sm text-slate-800 [overflow-wrap:anywhere] break-words">{texto(v)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  )
}
