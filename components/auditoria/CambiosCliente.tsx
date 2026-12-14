import type { RegistroAuditoria, ValorJson } from '@/services/auditoria-service'

const etiquetas: Record<string, string> = {
  dni: 'Documento', nombres: 'Nombres', apellidos: 'Apellidos',
  correo: 'Correo electrónico', telefono: 'Teléfono', direccion: 'Dirección',
  referencia: 'Referencia', referencia1Nombre: 'Nombre de referencia 1',
  referencia1Telefono: 'Teléfono de referencia 1', referencia2Nombre: 'Nombre de referencia 2',
  referencia2Telefono: 'Teléfono de referencia 2', nivelRiesgo: 'Nivel de riesgo',
  puntaje: 'Puntaje', estadoAprobacion: 'Estado de aprobación', archivos: 'Soportes',
  archivosActivos: 'Soportes activos', enListaNegra: 'Restricción de crédito',
  razonListaNegra: 'Motivo de la restricción',
}

function campos(valor: ValorJson | undefined): Record<string, ValorJson> {
  return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : {}
}

function mostrar(valor: ValorJson | undefined) {
  if (valor === undefined) return 'Sin registro'
  if (valor === null || valor === '') return 'Sin dato'
  if (Array.isArray(valor)) return String(valor.length)
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No'
  if (typeof valor === 'object') return 'Dato compuesto'
  return String(valor)
}

export default function CambiosCliente({ registro }: Readonly<{ registro: RegistroAuditoria }>) {
  const antes = campos(registro.valoresAnteriores)
  const despues = campos(registro.valoresNuevos)
  const cambios = Object.keys(etiquetas).filter(k => JSON.stringify(antes[k]) !== JSON.stringify(despues[k]))
  if (!cambios.length) {
    return <p>Este registro no permite identificar diferencias entre los valores guardados.</p>
  }
  return (
    <section aria-label="Cambios del cliente" className="space-y-3">
      {cambios.map(k => (
        <div key={k} className="space-y-2">
          <h4 className="text-sm font-bold text-slate-900">{etiquetas[k]}</h4>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="min-w-0 rounded-lg bg-slate-100 p-3 text-slate-800">
              <dt className="text-xs font-semibold">Antes</dt>
              <dd className="text-sm [overflow-wrap:anywhere]">{mostrar(antes[k])}</dd>
            </div>
            <div className="min-w-0 rounded-lg bg-blue-50 p-3 text-blue-950">
              <dt className="text-xs font-semibold">Después</dt>
              <dd className="text-sm [overflow-wrap:anywhere]">{mostrar(despues[k])}</dd>
            </div>
          </dl>
          {k === 'archivos' && mostrar(antes[k]) === mostrar(despues[k]) && (
            <p className="text-sm text-slate-700">Se reemplazaron soportes sin cambiar la cantidad.</p>
          )}
        </div>
      ))}
    </section>
  )
}

