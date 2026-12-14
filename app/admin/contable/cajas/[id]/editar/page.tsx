'use client'

import { SkeletonDetalle } from '@/components/ui/Skeleton'

import { use, useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Save, Wallet } from 'lucide-react'
import { getCajaById, updateCaja } from '@/services/contabilidad-service'
import { usuariosService } from '@/services/usuarios-service'
import { formatRoleLabel } from '@/lib/display-labels'
import { toast } from 'sonner'
import { Selector } from '@/components/ui/Selector'
import { mensajeDeError } from '@/lib/mensaje-de-error'

export default function EditarCajaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  const [formData, setFormData] = useState({
    nombre: '',
    responsable: '',
    responsableId: '',
    montoBase: '',
    descripcion: ''
  })

  const [usuariosAutorizados, setUsuariosAutorizados] = useState<Array<{id: string; nombre: string; rol: string}>>([])

  useEffect(() => {
    const loadData = async () => {
      setLoading(true)
      try {
        const [cajaData, users] = await Promise.all([
          getCajaById(id),
          usuariosService.obtenerTodos().catch(() => []),
        ])
        if (cajaData) {
          setFormData({
        nombre: cajaData.nombre || '',
        responsable: cajaData.responsable || '',
        responsableId: cajaData.responsableId || '',
        montoBase: String(cajaData.saldo || 0),
        descripcion: ''
          })
        }
        setUsuariosAutorizados((users).map((u) => ({
          id: u.id,
          nombre: `${u.nombres || ''} ${u.apellidos || ''}`.trim(),
          rol: u.rol || ''
        })))
      } catch (err) {
        console.error('Error cargando caja:', err)
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [id])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await updateCaja(id, {
        nombre: formData.nombre,
        responsableId: formData.responsableId || undefined,
      })
      router.push(`/contable/cajas/${id}`)
    } catch (err) {
      console.error('Error guardando caja:', err)
      toast.error(mensajeDeError(err, 'Error al guardar la caja'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <SkeletonDetalle />
    )
  }

  return (
    <div className="min-h-screen bg-slate-50/50 p-8">
      {/* Background Pattern */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-blue-500 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 w-full p-6 md:p-8 space-y-8">
        {/* Header */}
        <div className="flex items-center gap-4">
          <button aria-label="Volver" 
            onClick={() => router.back()}
            className="p-2 hover:bg-white rounded-full transition-colors border border-transparent hover:border-slate-200 shadow-sm hover:shadow"
          >
            <ArrowLeft className="h-6 w-6 text-slate-600" />
          </button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">
              <span className="text-blue-600">Editar</span> <span className="text-orange-500">Caja</span>
            </h1>
            <p className="text-slate-500">Modificar configuración de caja</p>
          </div>
        </div>

        {/* Formulario */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
          <form onSubmit={handleSubmit}>
            <div className="p-8 grid grid-cols-1 lg:grid-cols-2 gap-8">
              <div className="lg:col-span-2 flex items-center gap-4 p-4 bg-blue-50 rounded-xl border border-blue-100">
                <div className="p-3 bg-white rounded-lg shadow-sm">
                  <Wallet className="h-6 w-6 text-blue-600" />
                </div>
                <div>
                  <h3 className="font-bold text-blue-900">Configuración de Caja</h3>
                  <p className="text-sm text-blue-700">Los cambios se reflejarán inmediatamente en el sistema.</p>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="caja-nombre" className="block text-sm font-bold text-slate-700">Nombre de la Caja<span className="ml-1 text-red-500" aria-label="obligatorio">*</span></label>
                <input
                  id="caja-nombre"
                  type="text"
                  value={formData.nombre}
                  onChange={(e) => setFormData({...formData, nombre: e.target.value})}
                  className="w-full rounded-xl border-slate-300 py-3 text-sm text-slate-900 focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  required
                />
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-bold text-slate-700">Responsable Principal</label>
                <Selector
                  value={formData.responsableId}
                  onChange={(v) => {
                    const user = usuariosAutorizados.find((u) => u.id === v)
                    setFormData({
                      ...formData,
                      responsableId: v,
                      responsable: user?.nombre || '',
                    })
                  }}
                  etiqueta="Responsable de la caja"
                  placeholder="Seleccionar responsable..."
                  className="text-sm text-slate-900"
                  opciones={usuariosAutorizados.map((u) => ({
                    value: u.id,
                    label: `${u.nombre} (${formatRoleLabel(u.rol)})`,
                  }))}
                />
                <p className="text-xs text-slate-500">Usuario encargado de la custodia y arqueo de esta caja.</p>
              </div>

              <div className="space-y-2">
                <label htmlFor="caja-saldo" className="block text-sm font-bold text-slate-700">Saldo actual</label>
                <div className="relative">
                  <span className="absolute left-4 top-3 text-slate-400 font-bold">$</span>
                  <input
                    id="caja-saldo"
                    type="text"
                    value={formData.montoBase}
                    readOnly
                    disabled
                    className="w-full pl-8 rounded-xl border-slate-300 bg-slate-50 py-3 text-sm text-slate-500 cursor-not-allowed"
                  />
                </div>
                <p className="text-xs text-slate-500">El saldo solo cambia mediante asientos de ledger o ajustes contables.</p>
              </div>

              <div className="lg:col-span-2 space-y-2">
                <label htmlFor="caja-descripcion" className="block text-sm font-bold text-slate-700">Descripción</label>
                <textarea
                  id="caja-descripcion"
                  value={formData.descripcion}
                  onChange={(e) => setFormData({...formData, descripcion: e.target.value})}
                  rows={3}
                  className="w-full rounded-xl border-slate-300 py-3 text-sm text-slate-900 focus:ring-2 focus:ring-blue-600 focus:border-transparent resize-none"
                />
              </div>
            </div>

            <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => router.back()}
                className="px-6 py-3 text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-200/50 rounded-xl transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-accion px-8 py-3 text-sm font-bold text-white hover:bg-accion-fuerte transition-all shadow-lg shadow-accion/20 disabled:opacity-70"
              >
                {saving ? (
                  <>
                    <div className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" />
                    <span>Guardar Cambios</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
