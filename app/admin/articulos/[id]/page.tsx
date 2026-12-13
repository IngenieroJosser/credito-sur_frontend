'use client'

import { SkeletonDetalle } from '@/components/ui/Skeleton'
import Cifra from '@/components/ui/Cifra'

import { use, useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft,
  Package,
  Tag,
  DollarSign,
  Layers,
  Pencil,
  Calendar
} from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { inventarioService } from '@/services/inventario-service'

interface ArticuloDetalle {
  id: string; nombre: string; codigo: string; descripcion: string;
  categoria: string; marca: string; modelo: string; costo: number;
  stock: number; stockMinimo: number; estado: string; fechaCreacion: string;
  precios: Array<{ meses: number; precio: number }>;
}

export default function DetalleArticuloPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const { id } = use(params)
  const [articulo, setArticulo] = useState<ArticuloDetalle | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetchArticulo = async () => {
      setLoading(true)
      try {
        const data = await inventarioService.obtenerProductoPorId(id)
        // `data` es un `Producto`: el endpoint devuelve el modelo tal cual
        // (inventory.service.ts:332-347). Los alias `sku`, `precio`, `cantidad`,
        // `estado` y `categoria.nombre` no son columnas de `model Producto`
        // (schema.prisma:236); el estado del producto es la columna `activo`.
        setArticulo({
          id: data.id || id,
          nombre: data.nombre || '',
          codigo: data.codigo || '',
          descripcion: data.descripcion || '',
          categoria: data.categoria || '',
          marca: data.marca || '',
          modelo: data.modelo || '',
          costo: data.costo || 0,
          stock: data.stock || 0,
          stockMinimo: data.stockMinimo || 0,
          estado: data.activo === false ? 'inactivo' : 'activo',
          fechaCreacion: data.creadoEn || '',
          precios: data.precios || [],
        })
      } catch (err) {
        console.error('Error cargando artículo:', err)
      } finally {
        setLoading(false)
      }
    }
    fetchArticulo()
  }, [id])

  if (loading) {
    return (
      <SkeletonDetalle />
    )
  }

  if (!articulo) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-red-500">No se pudo cargar el artículo</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 relative">
      {/* Architectural Background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:24px_24px]"></div>
        <div className="absolute left-0 right-0 top-0 -z-10 m-auto h-[310px] w-[310px] rounded-full bg-blue-500 opacity-20 blur-[100px]"></div>
      </div>

      <div className="relative z-10 p-6 md:p-8">
        {/* Header */}
        <div className="max-w-[1600px] mx-auto mb-8 animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="min-w-0">
              <button 
                onClick={() => router.back()}
                className="mb-4 inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Volver al catálogo</span>
              </button>

              <div className="mb-2">
                <h1 className="text-4xl font-bold tracking-tight text-slate-900 mb-2">
                  <span className="text-blue-600">Detalle del</span> <span className="text-orange-500">Artículo</span>
                </h1>
                <div className="flex items-center gap-3">
                  <h2 className="text-2xl font-semibold text-slate-700">{articulo.nombre}</h2>
                  <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                    articulo.stock > articulo.stockMinimo 
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-100' 
                      : 'bg-amber-50 text-amber-700 border-amber-100'
                  }`}>
                    {articulo.stock > articulo.stockMinimo ? 'En Stock' : 'Stock Bajo'}
                  </span>
                </div>
              </div>
              <p className="text-slate-500 font-medium text-lg flex items-center gap-2">
                <Tag className="w-4 h-4" /> {articulo.categoria} • {articulo.marca} {articulo.modelo}
              </p>
            </div>
            
            <Link
              href={`/admin/articulos/${id}/editar`}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 hover:border-slate-300 transition-all shadow-sm font-bold"
            >
              <Pencil className="w-4 h-4" />
              <span>Editar Artículo</span>
            </Link>
          </div>
        </div>

        <div className="max-w-[1600px] mx-auto grid grid-cols-1 md:grid-cols-3 gap-8 animate-in fade-in slide-in-from-bottom-4 duration-500 delay-100">
          
          {/* Main Info Column */}
          <div className="md:col-span-2 space-y-8">
            {/* General Info Card */}
            <div className="bg-white rounded-2xl p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100">
              <h3 className="text-lg font-bold text-slate-900 mb-6 flex items-center gap-2">
                <Package className="w-5 h-5 text-blue-600" />
                Información General
              </h3>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Código SKU</label>
                  <p className="text-lg font-medium text-slate-900">{articulo.codigo}</p>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Fecha de Registro</label>
                  <p className="text-lg font-medium text-slate-900 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-slate-400" />
                    {articulo.fechaCreacion}
                  </p>
                </div>
                <div className="md:col-span-2 space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Descripción</label>
                  <p className="text-base text-slate-600 leading-relaxed">{articulo.descripcion}</p>
                </div>
              </div>
            </div>

            {/* Credit Prices Card */}
            <div className="bg-white rounded-2xl p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100">
              <h3 className="text-lg font-bold text-slate-900 mb-6 flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-orange-500" />
                Precios a Crédito
              </h3>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                {articulo.precios.map((precio, index) => (
                  <div key={index} className="flex flex-col p-4 rounded-xl bg-slate-50 border border-slate-100 hover:border-slate-200 transition-colors">
                    <span className="text-sm font-medium text-slate-500 mb-1">{precio.meses} Meses</span>
                    <Cifra valor={Number(precio.precio)} tamano="grande" as="span" className="font-bold text-slate-900" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Sidebar Column */}
          <div className="space-y-8">
            {/* Inventory Status */}
            <div className="bg-white rounded-2xl p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 mb-4 flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-500" />
                Estado de Inventario
              </h3>
              
              <div className="space-y-4">
                <div className="flex justify-between items-center p-3 rounded-lg bg-slate-50">
                  <span className="text-sm text-slate-600 font-medium">Stock Actual</span>
                  <span className="text-lg font-bold text-slate-900">{articulo.stock}</span>
                </div>
                <div className="flex justify-between items-center p-3 rounded-lg bg-slate-50">
                  <span className="text-sm text-slate-600 font-medium">Stock Mínimo</span>
                  <span className="text-sm font-bold text-slate-700">{articulo.stockMinimo}</span>
                </div>
                <div className="pt-2 border-t border-slate-100">
                  <div className="flex justify-between items-center py-2">
                    <span className="text-sm text-slate-500">Costo Unitario</span>
                    <span className="text-sm font-medium text-slate-900">{formatCurrency(articulo.costo)}</span>
                  </div>
                  <div className="flex justify-between items-center py-2">
                    <span className="text-sm text-slate-500">Valor Total</span>
                    <span className="text-sm font-bold text-slate-900">{formatCurrency(articulo.costo * articulo.stock)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  )
}