'use client'

import React from 'react'
import { DollarSign, Target, Receipt, Wallet } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { RolUsuario } from '@/types/enums'
import Tooltip from '@/components/ui/Tooltip'
import Cifra from '@/components/ui/Cifra'
import AyudaContextual from '@/components/ui/AyudaContextual'
import {
  anchoDeBarraDeEficiencia,
  eficienciaDeLaJornada,
  EFICIENCIA_SIN_META,
} from '@/lib/eficiencia-de-recaudo'

// ─────────────────────────────────────────────────
// Tipos
// ─────────────────────────────────────────────────
export interface RutaStatsData {
  recaudo: number
  meta: number
  eficiencia: number
  gastos: number
  gastosProvisionales?: number
  base: number
  pendiente?: number
}

type Periodo = 'HOY' | 'SEM' | 'MES' | 'AÑO'

interface RutaStatsCardsProps {
  rutaStats: RutaStatsData
  periodo?: Periodo
  userRol?: RolUsuario
}

// ─────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────
const labelPeriodo = (periodo: Periodo, caso: 'capital' | 'minuscula') => {
  const labels: Record<Periodo, [string, string]> = {
    HOY: ['Hoy', 'hoy'],
    SEM: ['Semana', 'esta semana'],
    MES: ['Mes', 'este mes'],
    AÑO: ['Año', 'este año'],
  }
  return labels[periodo][caso === 'capital' ? 0 : 1]
}

/** Los dos cortes que deciden el color y el rotulo de la efectividad. */
const CORTE_OPTIMO = 90
const CORTE_REGULAR = 70

const eficienciaLabel = (eficiencia: number | null) => {
  // Sin meta no hay rotulo que poner: BAJO diria que se cobro poco, y lo que
  // pasa es que no habia nada que cobrar.
  if (eficiencia === null) return { texto: 'SIN META', clase: 'text-slate-500 bg-slate-100' }
  if (eficiencia >= CORTE_OPTIMO) return { texto: 'ÓPTIMO', clase: 'text-emerald-600 bg-emerald-50' }
  if (eficiencia >= CORTE_REGULAR) return { texto: 'REGULAR', clase: 'text-orange-600 bg-orange-50' }
  return { texto: 'BAJO', clase: 'text-rose-600 bg-rose-50' }
}

/**
 * Que significan OPTIMO, REGULAR y BAJO. Se arma con las mismas constantes
 * que deciden el color, para que no puedan decir cosas distintas.
 */
const AYUDA_RANGOS =
  `Desde ${CORTE_OPTIMO}% es ÓPTIMO, desde ${CORTE_REGULAR}% REGULAR, y por debajo BAJO.`

/** Como sale la efectividad. Es la misma cifra que acompaña al recaudo. */
const AYUDA_EFECTIVIDAD =
  'Cuánto llevas recaudado de lo que se esperaba: recaudo dividido por la meta.'

// ─────────────────────────────────────────────────
// Componente de tarjeta base reutilizable
// ─────────────────────────────────────────────────
interface StatCardProps {
  children: React.ReactNode
}

const StatCard = ({ children }: StatCardProps) => (
  <div className="bg-white/80 backdrop-blur-sm rounded-2xl p-6 border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)] hover:shadow-[0_8px_30px_rgb(0,0,0,0.08)] transition-all group">
    {children}
  </div>
)

// ─────────────────────────────────────────────────
// Componente principal exportado
// ─────────────────────────────────────────────────
export function RutaStatsCards({ rutaStats, periodo = 'HOY', userRol }: RutaStatsCardsProps) {
  const recaudo = Number(rutaStats?.recaudo || 0)
  const pendiente = rutaStats.pendiente != null
    ? Math.max(0, Number(rutaStats.pendiente || 0))
    : Math.max(0, Number(rutaStats?.meta || 0) - recaudo)
  const meta = periodo === 'HOY' && rutaStats.pendiente != null
    ? recaudo + pendiente
    : Number(rutaStats?.meta || 0)
  /*
   * La division vive en `lib/eficiencia-de-recaudo`. Aqui habia un
   * `Math.min(100, ...)`: con recaudo 150.000 contra meta 100.000 la tarjeta
   * decia «100,00 %» y OPTIMO. El techo es de la BARRA, no del numero.
   *
   * Los dos decimales con punto se conservan a proposito: es el formato que
   * esta tarjeta fijo en ef60140, distinto del de los reportes de periodo.
   */
  const eficiencia = eficienciaDeLaJornada({ recaudo, meta })
  const ef = eficienciaLabel(eficiencia)
  const eficienciaShown =
    eficiencia === null ? EFICIENCIA_SIN_META : `${eficiencia.toFixed(2)}%`
  const porcentajeRecaudo = eficiencia === null ? '---' : eficienciaShown

  const esSupervisor = userRol === RolUsuario.SUPERVISOR
  const baseLabel = esSupervisor ? 'Base efectivo supervisor' : 'Base Efectivo'
  const baseSublabel = esSupervisor ? 'Caja propia del supervisor' : 'Asignada por coordinador'

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">

      {/* Tarjeta 1: Recaudo */}
      <StatCard>
        <div className="flex justify-between items-start mb-4 gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Recaudo {labelPeriodo(periodo, 'capital')}
            </p>
            <div className="flex items-baseline gap-2 mt-2 min-w-0 flex-wrap">
              <Cifra
                classNameCaja="w-full"
                valor={recaudo}
                tamano="grande"
                className="font-bold text-slate-900 break-words min-w-0"
              />
              <Tooltip texto={`${AYUDA_EFECTIVIDAD} Es la misma cifra de la tarjeta de Efectividad.`}>
                <span
                  tabIndex={0}
                  className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full cursor-help"
                >
                  {porcentajeRecaudo}
                </span>
              </Tooltip>
            </div>
          </div>
          <div className="shrink-0 p-3 bg-blue-50/50 rounded-xl border border-blue-100 group-hover:scale-110 transition-transform shrink-0">
            <DollarSign className="h-5 w-5 text-blue-600" />
          </div>
        </div>
        <p className="text-xs text-slate-400 font-medium">
          Meta: {formatCurrency(meta)}
        </p>
      </StatCard>

      {/* Tarjeta 2: Efectividad */}
      <StatCard>
        <div className="flex justify-between items-start mb-4 gap-3">
          <div className="min-w-0 flex-1">
            <Tooltip texto={AYUDA_EFECTIVIDAD}>
              <p
                tabIndex={0}
                className="text-xs font-bold text-slate-500 uppercase tracking-wider cursor-help"
              >
                Efectividad
              </p>
            </Tooltip>
            <div className="flex items-baseline gap-2 mt-2 min-w-0 flex-wrap">
              <h3 className="text-2xl font-bold text-slate-900 tabular-nums break-words min-w-0">
                {eficienciaShown}
              </h3>
              <Tooltip texto={AYUDA_RANGOS}>
                <span
                  tabIndex={0}
                  className={`text-xs font-bold px-2 py-0.5 rounded-full cursor-help ${ef.clase}`}
                >
                  {ef.texto}
                </span>
              </Tooltip>
            </div>
          </div>
          <div className="shrink-0 p-3 bg-emerald-50 rounded-xl border border-emerald-100 group-hover:scale-110 transition-transform shrink-0">
            <Target className="h-5 w-5 text-emerald-600" />
          </div>
        </div>
        <div className="w-full bg-slate-100 rounded-full h-1.5 mt-1 overflow-hidden">
          <div
            className="bg-emerald-500 h-1.5 rounded-full transition-all duration-1000"
            style={{ width: `${anchoDeBarraDeEficiencia(eficiencia)}%` }}
          />
        </div>
        <p className="text-xs text-slate-400 font-medium mt-2">
          Pendiente: {formatCurrency(pendiente)}
        </p>
      </StatCard>

      {/* Tarjeta 3: Gastos */}
      <StatCard>
        <div className="flex justify-between items-start mb-4 gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Gastos {labelPeriodo(periodo, 'capital')}
            </p>
            <div className="flex items-baseline gap-2 mt-2 min-w-0 flex-wrap">
              <Cifra
                classNameCaja="w-full"
                valor={rutaStats.gastos}
                tamano="grande"
                className="font-bold text-slate-900 break-words min-w-0"
              />
            </div>
          </div>
          <div className="shrink-0 p-3 bg-rose-50 rounded-xl border border-rose-100 group-hover:scale-110 transition-transform shrink-0">
            <Receipt className="h-5 w-5 text-rose-600" />
          </div>
        </div>
        <p className="text-xs text-slate-400 font-medium">
          {rutaStats.gastosProvisionales && rutaStats.gastosProvisionales > 0
            ? `${formatCurrency(rutaStats.gastos)} aprobados, ${formatCurrency(rutaStats.gastosProvisionales)} por confirmar`
            : `Aprobados`
          }
        </p>
      </StatCard>

      {/* Tarjeta 4: Base Efectivo */}
      <StatCard>
        <div className="flex justify-between items-start mb-4 gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {baseLabel} {!esSupervisor && <AyudaContextual ayuda="baseDeLaRuta" de="la base de efectivo" tamano="pequeno" />}
            </p>
            <div className="flex items-baseline gap-2 mt-2 min-w-0 flex-wrap">
              <Cifra
                classNameCaja="w-full"
                valor={rutaStats.base}
                tamano="grande"
                className="font-bold text-slate-900 break-words min-w-0"
              />
            </div>
          </div>
          <div className="shrink-0 p-3 bg-amber-50 rounded-xl border border-amber-100 group-hover:scale-110 transition-transform shrink-0">
            <Wallet className="h-5 w-5 text-amber-600" />
          </div>
        </div>
        <p className="text-xs text-slate-400 font-medium">
          {baseSublabel}
        </p>
      </StatCard>

    </div>
  )
}
