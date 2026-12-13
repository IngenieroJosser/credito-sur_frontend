'use client'

import { useId, useRef, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, XAxis, YAxis,
} from 'recharts'
import { formatCurrency } from '@/lib/utils'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'
import { formatFechaBogota } from '@/lib/format-date'
import { getBogotaNowKey } from '@/lib/rutas-core'
import { anchoDeBarraDeEficiencia, eficienciaDeLaJornada, textoDeEficiencia } from '@/lib/eficiencia-de-recaudo'
import type { TimeFilterPeriod } from './TimeFilter'

interface Punto {
  label: string
  value: number
  target?: number
  diaNoLaboral?: boolean
  date?: string
  secondaryValue?: number
}

interface Props {
  data: Punto[]
  type?: 'single' | 'double'
  periodoTablero?: TimeFilterPeriod
}

// El tablero entrega calendarios completos, incluidos días y meses futuros en cero.
// Los reportes, en cambio, ya traen su propio intervalo (p. ej., últimos siete días).
export function serieAlCorte(data: Punto[], periodo?: TimeFilterPeriod, hoy = getBogotaNowKey()) {
  if (!periodo || periodo === 'today') return data
  const fecha = new Date(hoy + 'T12:00:00Z')
  if (periodo === 'year') return data.slice(0, fecha.getUTCMonth() + 1)
  if (periodo === 'week') return data.slice(0, fecha.getUTCDay() + 1)
  return data.slice(0, fecha.getUTCDate())
}

const compacto = new Intl.NumberFormat('es-CO', { notation: 'compact', maximumFractionDigits: 1 })
const porcentaje = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 })

function fechaDe(p: Punto) {
  return p.date
    ? formatFechaBogota(p.date, { day: 'numeric', month: 'short', year: 'numeric' })
    : p.label
}

function Cambio({ valor, inicio }: Readonly<{ valor: number; inicio: number }>) {
  const diferencia = valor - inicio
  const Icono = diferencia > 0 ? ArrowUpRight : diferencia < 0 ? ArrowDownRight : Minus
  const signo = diferencia > 0 ? '+' : diferencia < 0 ? '−' : ''
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs font-semibold text-slate-600">
      <Icono aria-hidden size={16} />
      {signo}{formatCurrency(Math.abs(diferencia))}
      {inicio > 0 && ' (' + signo + porcentaje.format(Math.abs(diferencia) / inicio * 100) + ' %)'}
    </span>
  )
}

const azul = '#1762ce'
const verde = '#087865'
const coral = '#c44a32'

function Lectura({ titulo, valor, inicio, color }: Readonly<{
  titulo: string; valor: number; inicio?: number; color: string
}>) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
        <span aria-hidden className="size-2.5 rounded-sm" style={{ backgroundColor: color }} />{titulo}
      </div>
      <Cifra valor={valor} tamano="grande" className="my-1 font-bold text-slate-950" />
      {inicio !== undefined && <Cambio valor={valor} inicio={inicio} />}
    </div>
  )
}

export function TransactionalHighDetailChart({ data, type = 'single', periodoTablero }: Readonly<Props>) {
  // Un hueco en la línea distingue el descanso de una meta de cero pesos.
  const puntos = serieAlCorte(data, periodoTablero).map(p =>
    p.diaNoLaboral ? { ...p, target: undefined } : p)
  const id = useId().replace(/:/g, '')
  const caja = useRef<HTMLDivElement>(null)
  const [seleccion, seleccionar] = useState<{ indice: number; rango: string } | null>(null)
  const doble = type === 'double'
  const ultimo = puntos.length - 1
  if (!puntos.length || puntos.some(p => !Number.isFinite(p.value) || (doble && !Number.isFinite(p.secondaryValue)))) {
    return <p className="py-10 text-center text-sm text-slate-600">No hay datos suficientes para mostrar el período.</p>
  }

  const inicio = puntos[0]
  const rango = ultimo ? fechaDe(inicio) + ' al ' + fechaDe(puntos[ultimo]) : fechaDe(inicio)
  const indice = seleccion?.rango === rango ? Math.min(seleccion.indice, ultimo) : ultimo
  const punto = puntos[indice]
  const hayMeta = !doble && puntos.some(p => p.target != null && p.target > 0)
  const eficiencia = eficienciaDeLaJornada({ recaudo: punto.value, meta: punto.target })
  const actual = fechaDe(punto)
  const mover = (i: number) => seleccionar({ indice: Math.max(0, Math.min(i, ultimo)), rango })
  // El índice lo resuelve Recharts contra el área de trazado real: nada de
  // estimar offsets, que fallaban en anchos de tarjeta poco comunes.
  const seguirCursor = (estado: { activeTooltipIndex?: number }) => {
    if (typeof estado?.activeTooltipIndex === 'number') mover(estado.activeTooltipIndex)
  }
  // En táctil Recharts no dispara onMouseMove: el dedo se traduce aquí. El
  // área de trazado se mide del `.recharts-cartesian-grid` ya pintado, no de
  // offsets supuestos, así que sirve en cualquier ancho de tarjeta.
  const seguirDedo = (e: React.TouchEvent<HTMLDivElement>) => {
    const rejilla = caja.current?.querySelector('.recharts-cartesian-grid')
    const toque = e.touches[0]
    if (!rejilla || !toque) return
    const area = rejilla.getBoundingClientRect()
    if (area.width <= 0) return
    const fraccion = Math.max(0, Math.min(1, (toque.clientX - area.left) / area.width))
    mover(doble ? Math.floor(fraccion * puntos.length) : Math.round(fraccion * ultimo))
  }
  const resumen = actual + ': ' + formatCurrency(punto.value) + (doble ? ' de ingresos, ' + formatCurrency(punto.secondaryValue!) + ' de egresos' : ' recaudados')

  return (
    <div className="min-w-0" data-grafica={type}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span>{rango}</span>
        {ultimo > 0 && <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-slate-700">
          <span>{doble ? 'Ingresos del período' : 'Total recaudado'}: {formatCurrency(puntos.reduce((s, p) => s + p.value, 0))}</span>
          {doble && <span>Egresos del período: {formatCurrency(puntos.reduce((s, p) => s + p.secondaryValue!, 0))}</span>}
        </div>}
      </div>
      <div className="mb-4 rounded-lg bg-slate-50 p-3 sm:px-5" role="status" aria-atomic="true">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1 text-xs text-slate-600">
          <strong className="text-slate-900">{actual}</strong>
          {ultimo > 0 && <span>{'Cambio frente al inicio · ' + fechaDe(inicio)} <AyudaContextual ayuda="cambioDePeriodo" de="el cambio frente al inicio" tamano="pequeno" /></span>}
        </div>
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
          <Lectura titulo={doble ? 'Ingresos' : 'Cobros'} valor={punto.value} color={doble ? verde : azul} inicio={ultimo ? inicio.value : undefined} />
          {doble && <Lectura titulo="Egresos" color={coral} valor={punto.secondaryValue!} inicio={ultimo ? inicio.secondaryValue : undefined} />}
          {!doble && punto.diaNoLaboral && (
            <p className="self-center text-sm font-medium text-slate-600">Domingo sin jornada de cobro</p>
          )}
          {hayMeta && !punto.diaNoLaboral && <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600"><span className="w-4 border-t-2 border-dashed border-amber-700" />Meta <AyudaContextual ayuda="metaDeCobros" de="la meta de cobros" tamano="pequeno" /></div>
            <Cifra valor={punto.target} tamano="grande" vacio="Sin meta" className="my-1 font-bold text-slate-950" />
            {eficiencia !== null && <span className="text-xs font-semibold text-slate-600">{textoDeEficiencia(eficiencia)} de cumplimiento</span>}
          </div>}
        </div>
      </div>
      {ultimo === 0 && eficiencia !== null && !doble && (
        <div className="h-3 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-blue-600" style={{width: anchoDeBarraDeEficiencia(eficiencia) + '%'}} />
        </div>
      )}
      {ultimo > 0 && (
        <div ref={caja} role="slider" tabIndex={0} aria-label={doble ? 'Ingresos y egresos por fecha' : 'Cobros por fecha'}
          aria-valuemin={1} aria-valuemax={ultimo + 1} aria-valuenow={indice + 1} aria-valuetext={resumen}
          className="h-56 w-full min-w-0 touch-pan-y rounded-lg outline-offset-4 focus-visible:outline-2 focus-visible:outline-blue-600 sm:h-72"
          onKeyDown={e => {
            if (e.key === 'Escape') { seleccionar(null); return }
            const teclas: Record<string, number> = { ArrowLeft: indice - 1, ArrowDown: indice - 1, ArrowRight: indice + 1, ArrowUp: indice + 1, Home: 0, End: ultimo }
            if (Object.hasOwn(teclas, e.key)) { e.preventDefault(); mover(teclas[e.key]) }
          }}
          onTouchMove={seguirDedo}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={puntos} margin={{ left: 0, right: 14, top: 12, bottom: 4 }} barGap={2}
              onMouseMove={seguirCursor} onMouseLeave={() => seleccionar(null)}>
              <defs>
                <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={azul} stopOpacity={0.16} />
                  <stop offset="100%" stopColor={azul} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#dde5ef" strokeDasharray="3 4" />
              <XAxis dataKey="label" type="category" scale={doble ? 'band' : 'point'} axisLine={false} tickLine={false}
                minTickGap={18} interval="preserveStartEnd" tickMargin={10} tick={{ fill: '#475569', fontSize: 11 }} />
              <YAxis width={62} axisLine={false} tickLine={false} tick={{ fill: '#475569', fontSize: 11 }}
                tickFormatter={v => '$' + compacto.format(v)} />
              {doble ? [
                <Bar key="ingreso" dataKey="value" fill={verde} radius={[3,3,0,0]} maxBarSize={36} isAnimationActive={false} />,
                <Bar key="egreso" dataKey="secondaryValue" fill={coral} radius={[3,3,0,0]} maxBarSize={36} isAnimationActive={false} />
              ] : <Area type="linear" dataKey="value" stroke={azul} strokeWidth={3} fill={'url(#' + id + ')'}
                dot={puntos.length <= 12 ? { r: 3, fill: 'white', strokeWidth: 2 } : false} activeDot={false} isAnimationActive={false} />}
              {hayMeta && <Line type="linear" dataKey="target" dot={false} activeDot={false} stroke="#a35409" strokeWidth={2} strokeDasharray="6 4" isAnimationActive={false} />}
              {!doble && <ReferenceLine y={inicio.value} stroke="#64748b" strokeDasharray="3 4" />}
              <ReferenceLine x={punto.label} stroke="#475569" strokeDasharray="4 3" isFront />
              {!doble && <ReferenceDot x={punto.label} y={punto.value} r={5} fill={azul} stroke="white" strokeWidth={2} isFront />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      {ultimo > 0 && <p className="mt-2 text-xs text-slate-600">Inicio · {fechaDe(inicio)}: {formatCurrency(inicio.value)}{doble && ' de ingresos y ' + formatCurrency(inicio.secondaryValue!) + ' de egresos'}</p>}
    </div>
  )
}
