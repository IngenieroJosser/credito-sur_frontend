import {
  NIVELES_DE_MORA,
  chipDeLeyendaDeMora,
  nivelMoraLabel,
  puntoDeRiesgoSegunValor,
} from '@/lib/display-labels'

/**
 * La leyenda de colores de la lista de ruta.
 *
 * Estaba escrita a mano, linea por linea, en DOS pantallas --`VistaCobrador` y
 * `SupervisorCobroView`-- y comprobado antes de unificarlas: las veintidos
 * lineas significativas eran identicas, sin una sola diferencia. El cobrador y
 * el supervisor ven lo mismo porque es la misma leyenda, no porque una copia se
 * quedara atras.
 *
 * Las etiquetas y los puntos NO se escriben aqui: salen de `display-labels`,
 * que es el unico sitio con permiso para decidir que tono le toca a cada nivel.
 * Asi la leyenda ya no puede desdecir a los puntos de la lista que explica.
 */
export function LeyendaDeNivelDeMora() {
  return (
    <div className="flex flex-wrap gap-2 text-[10px] font-black text-slate-600 bg-white p-3 rounded-xl border border-slate-200 shadow-sm uppercase tracking-tighter">
      {NIVELES_DE_MORA.map((nivel) => (
        <div
          key={nivel}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border ${chipDeLeyendaDeMora(nivel)}`}
        >
          <div
            className={`w-2 h-2 rounded-full ${puntoDeRiesgoSegunValor(nivel)}`}
          ></div>

          <span>{nivelMoraLabel(nivel)}</span>
        </div>
      ))}
    </div>
  )
}
