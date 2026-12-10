'use client'

import { useId, useRef, useState } from 'react'
import { Calculator, Check, Loader2 } from 'lucide-react'
import { mensajeDeError } from '@/lib/mensaje-de-error'
import { formatCOPInputValue, formatCurrency, parseCOPInputToNumber } from '@/lib/utils'
import { prestamosService, type CondicionesArticuloHistorico, type RevisionArticuloHistorico } from '@/services/prestamos-service'

type Confirmacion = CondicionesArticuloHistorico & { motivo: string; huella: string }

const campos = {
  precio: 'Precio de venta pactado',
  inicial: 'Cuota inicial',
  abonosPosterioresALaInicial: 'Abonos históricos después de la inicial',
}
type Campo = keyof typeof campos
const claves = Object.keys(campos) as Campo[]
const vacio = { precio: '', inicial: '', abonosPosterioresALaInicial: '' }
const campo = 'min-h-11 w-full rounded-md border border-slate-400 bg-white px-3 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700'
const boton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold disabled:opacity-50'
const estados: Record<string, string> = { BORRADOR: 'Borrador', ACTIVO: 'Activo', EN_MORA: 'En mora' }

function pesos(valor: number | null) {
  return valor === null ? 'No informado' : formatCurrency(valor)
}

export default function CorreccionArticuloHistorico({ id, bloqueada, confirmar }: {
  id: string
  bloqueada: boolean
  confirmar: (datos: Confirmacion) => Promise<void>
}) {
  const uid = useId()
  const [valores, setValores] = useState(vacio)
  const [motivo, setMotivo] = useState('')
  const [revision, setRevision] = useState<RevisionArticuloHistorico | null>(null)
  const [pendiente, setPendiente] = useState<'simular' | 'confirmar' | null>(null)
  const [error, setError] = useState('')
  const [invalido, setInvalido] = useState<Campo | 'motivo' | null>(null)
  const entradas = useRef<Partial<Record<Campo, HTMLInputElement | null>>>({})
  const motivoRef = useRef<HTMLTextAreaElement>(null)
  const operacion = useRef(false)
  const condiciones = {
    precio: parseCOPInputToNumber(valores.precio),
    inicial: parseCOPInputToNumber(valores.inicial),
    abonosPosterioresALaInicial: parseCOPInputToNumber(valores.abonosPosterioresALaInicial),
  }

  async function ejecutar(accion: 'simular' | 'confirmar') {
    if (bloqueada || operacion.current) return
    const falta = claves.find(k => !/^[\d.]*\d[\d.]*$/.test(valores[k]))
    if (falta) {
      setInvalido(falta)
      setError(`${campos[falta]}: ingrese el importe en pesos enteros. Use 0 si no hubo inicial o abonos.`)
      entradas.current[falta]?.focus()
      return
    }
    if (accion === 'confirmar') {
      if (!revision) return
      if (motivo.trim().length < 10) {
        setInvalido('motivo')
        setError('Escriba un motivo de al menos 10 caracteres.')
        motivoRef.current?.focus()
        return
      }
    }
    operacion.current = true
    setPendiente(accion)
    setInvalido(null)
    setError('')
    try {
      if (accion === 'simular') {
        setRevision(null)
        setRevision(await prestamosService.simularCorreccionArticuloHistorico(id, condiciones))
      } else if (revision) {
        await confirmar({ ...condiciones, huella: revision.huella, motivo: motivo.trim() })
        setRevision(null)
        setValores(vacio)
        setMotivo('')
      }
    } catch (e) {
      setError(mensajeDeError(e, 'No se pudo procesar la corrección.'))
      if (accion === 'confirmar') setRevision(null)
    } finally {
      operacion.current = false
      setPendiente(null)
    }
  }

  const plan = revision?.plan
  const filas = revision && plan ? [
    ['Precio de venta', pesos(plan.antes.precio), pesos(plan.despues.precio)],
    ['Cuota inicial', pesos(plan.antes.inicial), pesos(plan.despues.inicial)],
    ['Capital financiado', pesos(plan.antes.monto), pesos(plan.despues.monto)],
    ['Abonos históricos', pesos(plan.abonadoHistoricoAntes), pesos(plan.abonadoHistoricoDespues)],
    ['Pagos posteriores conservados', pesos(plan.pagosPosterioresConservados), pesos(plan.pagosPosterioresConservados)],
    ['Saldo pendiente', pesos(plan.antes.saldo), pesos(plan.despues.saldo)],
    ['Estado', estados[revision.estadoAnterior], estados[revision.estadoNuevo]],
  ] : []

  return (
    <details className="rounded-lg border border-slate-200 bg-white">
      <summary className="cursor-pointer rounded-lg bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-950">
        Corregir importes del crédito histórico
      </summary>
      <div className="space-y-4 p-4">
        {bloqueada && !pendiente && <p className="text-sm text-slate-600">
          Guarde los otros cambios del expediente antes de corregir los importes históricos.
        </p>}
        <fieldset disabled={bloqueada || Boolean(pendiente)} className="grid min-w-0 gap-3 sm:grid-cols-3">
          <legend className="sr-only">Importes de la obligación original en pesos</legend>
          {claves.map(k => (
            <div key={k} className="min-w-0">
              <label htmlFor={`${uid}-${k}`} className="mb-1 block text-sm font-semibold text-slate-800">{campos[k]} (COP)</label>
              <input id={`${uid}-${k}`} name={k} ref={elemento => { entradas.current[k] = elemento }}
                className={campo} inputMode="numeric" autoComplete="off" maxLength={13}
                aria-invalid={invalido === k} aria-describedby={invalido === k ? `${uid}-error` : undefined}
                value={valores[k]} onChange={e => {
                  const valor = e.target.value
                  setValores(v => ({ ...v, [k]: /^[\d.]*$/.test(valor) ? formatCOPInputValue(valor) : valor }))
                  setRevision(null)
                  setError('')
                  setInvalido(null)
                }} onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    void ejecutar('simular')
                  }
                }} />
            </div>
          ))}
        </fieldset>
        <button type="button" className={`${boton} border border-emerald-300 bg-emerald-50 text-emerald-950 hover:bg-emerald-100`}
          disabled={bloqueada || Boolean(pendiente)} onClick={() => void ejecutar('simular')}>
          {pendiente === 'simular' ? <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Calculator size={16} aria-hidden="true" />}
          {pendiente === 'simular' ? 'Simulando…' : 'Simular corrección'}
        </button>
        <p role="status" className="sr-only">{plan ? 'Comparación de la corrección disponible.' : ''}</p>
        {plan && (
          <div className="space-y-4">
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-sm tabular-nums">
                <caption className="bg-emerald-50 px-3 py-2 text-left font-semibold text-emerald-950">Comparación de la corrección</caption>
                <thead className="bg-slate-50"><tr><th scope="col" className="p-2">Concepto</th><th scope="col" className="p-2 text-right">Registrado</th><th scope="col" className="p-2 text-right">Propuesto</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {filas.map(([label, antes, despues]) => <tr key={label}>
                    <th scope="row" className="p-2 font-medium">{label}</th>
                    <td className="p-2 text-right">{antes}</td>
                    <td className="bg-emerald-50/60 p-2 text-right font-semibold text-emerald-950">{despues}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            <details>
              <summary className="cursor-pointer py-2 text-sm font-semibold text-slate-800">
                {plan.cambios.length === 1 ? 'Comparar la cuota' : `Comparar ${plan.cambios.length} cuotas`}
              </summary>
              <div className="max-h-64 overflow-auto">
                <table className="w-full text-left text-sm tabular-nums">
                  <thead className="sticky top-0 bg-slate-50"><tr>
                    {['Cuota', 'Valor anterior', 'Valor propuesto', 'Pagado antes', 'Pagado propuesto'].map(t => <th scope="col" key={t} className="p-2">{t}</th>)}
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {plan.cambios.map(({ antes, despues }) => <tr key={antes.id}>
                      <th scope="row" className="p-2">{antes.numero}</th>
                      <td className="whitespace-nowrap p-2">{pesos(antes.monto)}</td><td className="whitespace-nowrap p-2">{pesos(despues.monto)}</td>
                      <td className="whitespace-nowrap p-2">{pesos(antes.pagado)}</td><td className="whitespace-nowrap p-2">{pesos(despues.pagado)}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            </details>
            <div>
              <label htmlFor={`${uid}-motivo`} className="mb-1 block text-sm font-semibold text-slate-800">Motivo de la corrección</label>
              <textarea id={`${uid}-motivo`} name="motivoCorreccionHistorica" ref={motivoRef}
                className={`${campo} py-2`} rows={2} maxLength={500}
                aria-invalid={invalido === 'motivo'} aria-describedby={invalido === 'motivo' ? `${uid}-error` : undefined}
                disabled={bloqueada || Boolean(pendiente)} value={motivo} onChange={e => {
                  setMotivo(e.target.value)
                  setError('')
                  setInvalido(null)
                }} />
            </div>
            <button type="button" className={`${boton} bg-emerald-700 text-white hover:bg-emerald-800`}
              disabled={bloqueada || Boolean(pendiente)} onClick={() => void ejecutar('confirmar')}>
              {pendiente === 'confirmar' ? <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Check size={16} aria-hidden="true" />}
              {pendiente === 'confirmar' ? 'Confirmando…' : 'Confirmar corrección'}
            </button>
          </div>
        )}
        <p id={`${uid}-error`} role="alert" className="text-sm font-medium text-rose-800 empty:hidden">{error}</p>
      </div>
    </details>
  )
}
