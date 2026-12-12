'use client'

/**
 * «Mis clientes»: los créditos asignados al cobrador, que NO son la jornada.
 *
 * ── Por qué sale de `VistaCobrador.tsx` ─────────────────────────────────────
 *
 * Es la pestaña que enseña la totalidad de lo que el cobrador tiene asignado, mire o no
 * la ruta de hoy. Dentro del componente eran 277 líneas que no compartían ni
 * un estado con el resto de la pantalla: el rastreo dio exactamente tres cosas
 * de fuera —`hoyBogotaKey`, `rutaActual` y sus dos propios `set`—, así que el
 * corte no es por tamaño, es porque la responsabilidad ya estaba separada.
 *
 * ── Lo que NO cambia ────────────────────────────────────────────────────────
 *
 * El cuerpo se movió tal cual, con su cascada de alternativas, sus avisos y su
 * lista de dependencias —la del `BUG-03`, que estaba puesta a propósito—. El
 * `setMisCreditos` se devuelve porque la pantalla lo usa en dos sitios más:
 * tras marcar una visita como ausente y tras un pago, para que la pestaña
 * refleje lo que acaba de pasar sin volver a pedirlo todo.
 */
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { estadoDeError, mensajeDeError } from '@/lib/mensaje-de-error'
import { logger } from '@/lib/logger'
import { rutasService } from '@/services/rutas-service'
import { EstadoVisita } from '@/lib/types/cobranza'
import type { CuotaOperativa, VisitaRuta } from '@/lib/types/cobranza'
import type { PrestamoParcial } from '@/types/domain'
import { clienteComoObjeto } from '@/types/obligacion-jornada'
import { resolveNivelRiesgoVisita } from '@/lib/rutas/resolve-riesgo-visita'
import { ordenarVisitasRutaActual } from '@/lib/rutas/ordenar-visitas-ruta'
import {
  computeDiasMoraFromCuotas,
  computeMontoExigibleHastaHoyFromCuotas,
  frecuenciaToPeriodoRuta,
  isCuotaNoPagada,
  normalizeDateKey,
  resolveCuotaProgressFromPrestamo,
  resolveFechaEfectivaCuota,
  resolveProximaCuotaFromPrestamo,
} from '@/lib/rutas-core'
import { buildRutaHoyOperativa } from '@/lib/rutas/build-ruta-hoy-operativa'
import { crearProveedorCuotasEnLote } from '@/lib/rutas/cuotas-en-lote'
import { normalizarTipoCredito } from '@/lib/creditos/tipo-credito'

/** La ruta del día, de la que el bloque solo lee el id y el cobrador. */
type RutaDeLaPantalla = { id?: string; cobradorId?: string } | null | undefined

export function useMisCreditosAsignados(rutaActual: RutaDeLaPantalla, hoyBogotaKey: string) {
  const [misCreditos, setMisCreditos] = useState<VisitaRuta[]>([])
  const [loadingMisCreditos, setLoadingMisCreditos] = useState(false)

  const cargarMisCreditosAsignados = useCallback(
    async (cobradorId: string) => {
      if (!cobradorId) {
        console.warn('[Mis clientes] cobradorId vacío, no se cargan créditos')
        setMisCreditos([])
        return
      }

      try {
        setLoadingMisCreditos(true)

        // Priorizar ruta actual + buildRutaHoyOperativa en lugar de endpoint legacy
        if (rutaActual?.id) {
          logger.log('[Mis clientes] Usando ruta actual + buildRutaHoyOperativa:', rutaActual.id)
          const hoyBogota = hoyBogotaKey
          const resp = await rutasService.obtenerVisitasDelDia(rutaActual.id, hoyBogota)

          // Sin `pagos`: lo cobrado hoy y la fecha del último pago vienen
          // dentro de las obligaciones (`prestamo.recaudadoHoy` y
          // `prestamo.fechaUltimoPago`), que es lo único que se usaba de esa
          // lista.
          //
          // Antes aquí había un `obtenerPagos({ limit: 5000 })`, que pide al
          // servidor de 200 en 200. Medido al entrar como cobrador con 64.088
          // pagos en la base: 5.918 KB en 52 peticiones, 26 de ellas
          // `/payments?page=N&limit=200`. En el teléfono, con datos móviles,
          // era el historial entero de la financiera cada vez que abría la app,
          // y crecía con cada pago registrado.
          const result = await buildRutaHoyOperativa({
            ruta: rutaActual,
            dailyVisits: resp,
            hoyBogotaKey,
            cobradorId: rutaActual.cobradorId || cobradorId,
          })

          setMisCreditos(result.kpiItems)
          return
        }

        // Fallback: endpoint legacy solo si no hay ruta actual
        const resp = await rutasService.obtenerCreditosAsignadosACobrador(cobradorId)

        if (process.env.NODE_ENV !== 'production') {
          logger.log(
            '[Mis clientes] cobradorId:',
            cobradorId,
            'resp:',
            JSON.stringify(resp)?.substring(0, 500),
          )
        }

        const raw = resp?.data

        const filas = Array.isArray(raw) ? raw : []

        if (!Array.isArray(raw)) {
          console.warn(
            'Mis clientes: respuesta inesperada en obtenerCreditosAsignadosACobrador',
            resp,
          )
        } else if (filas.length === 0) {
          console.warn(
            '[Mis clientes] Backend devolvió 0 filas para cobradorId:',
            cobradorId,
            '- ¿hay asignaciones activas con préstamos?',
          )
        }

        const getCuotasByPrestamoId = await crearProveedorCuotasEnLote(
          filas.map((row) => row?.prestamo?.id),
        )
        const mapped: VisitaRuta[] = await Promise.all(
          filas.map(async (row, idx: number) => {
            // `clienteComoObjeto`: el cliente puede llegar como texto con solo el nombre, y
            // aqui se le leen cinco campos. Con el texto salian todos en blanco.
            const c = clienteComoObjeto(row?.cliente)
            const p = row?.prestamo || {}
            // `PrestamoParcial` y no `any`: la fila del listado y la del detalle traen formas
            // distintas, y esta variable se reasigna con la del detalle unas lineas mas abajo.
            let prestamoAutoritativo: PrestamoParcial = p

            // Asegurar cuotas autoritativas para calcular exigible (incluye abonos).
            try {
              const cuotasEmb = Array.isArray(prestamoAutoritativo?.cuotas)
                ? prestamoAutoritativo.cuotas
                : []
              const faltanAbonos = cuotasEmb.some(
                (c: CuotaOperativa) => c && c.montoPagado === undefined,
              )
              if (p?.id && (cuotasEmb.length === 0 || faltanAbonos)) {
                const cuotas = await getCuotasByPrestamoId(p.id)
                prestamoAutoritativo = { ...prestamoAutoritativo, cuotas }
              }
            } catch {
              // ignore
            }

            const { cuota: prox, fechaEfectiva } =
              resolveProximaCuotaFromPrestamo(prestamoAutoritativo)
            const tipoPrestamo = normalizarTipoCredito(prestamoAutoritativo?.tipoPrestamo, p?.tipo)
            const esArticulo = tipoPrestamo === 'ARTICULO'
            let nombreCredito: string | undefined
            if (esArticulo) {
              nombreCredito = p?.articulo || 'Artículo'
            } else if (tipoPrestamo === 'EFECTIVO') {
              nombreCredito = 'Préstamo'
            }
            const { cuotaActual, cuotasTotales } =
              resolveCuotaProgressFromPrestamo(prestamoAutoritativo)
            const cuotasForMonto = Array.isArray(prestamoAutoritativo?.cuotas)
              ? prestamoAutoritativo.cuotas
              : []
            const montoMoraAcumulada = computeMontoExigibleHastaHoyFromCuotas(
              cuotasForMonto,
              hoyBogotaKey,
            )
            const montoNominalProx = Number(
              prox?.montoNominal ?? prox?.montoCuota ?? prox?.monto ?? 0,
            )
            const montoPagadoProx = Number(prox?.montoPagado ?? 0)
            const pendienteProx = Math.max(0, montoNominalProx - montoPagadoProx)
            const montoCuotaNormal = montoNominalProx
            const montoCuotaPendiente = pendienteProx
            const saldoTotalPrestamo = Number(
              prestamoAutoritativo?.saldoPendiente ?? p?.saldoPendiente ?? 0,
            )
            const proximaVisitaV =
              fechaEfectiva ||
              prox?.fechaVencimiento ||
              row?.prestamo?.fechaEfectiva ||
              hoyBogotaKey

            const hoyBogota = hoyBogotaKey
            const cuotasForEstado = Array.isArray(prestamoAutoritativo?.cuotas)
              ? prestamoAutoritativo.cuotas
              : []
            const tieneMora = (() => {
              const byCuotas = (Array.isArray(cuotasForEstado) ? cuotasForEstado : []).some(
                (c: CuotaOperativa) => {
                  if (!c || !isCuotaNoPagada(c)) return false
                  const vtoRaw = resolveFechaEfectivaCuota(c) || String(c?.fechaVencimiento || '')
                  const vtoKey = normalizeDateKey(vtoRaw)
                  return !!vtoKey && !!hoyBogota && vtoKey < hoyBogota
                },
              )
              if (byCuotas) return true

              // Fallback: si no vinieron cuotas, inferir mora comparando la próxima visita
              const proxKey = proximaVisitaV ? normalizeDateKey(String(proximaVisitaV)) : ''
              return !!proxKey && !!hoyBogota && proxKey < hoyBogota
            })()

            const proxEstado = String(prox?.estado || '').toUpperCase()
            const estadoCalculado: EstadoVisita = (() => {
              if (Number(p?.saldoPendiente || 0) <= 0) return 'pagado'
              if (proxEstado === 'PAGADA' || proxEstado === 'PAGADO') return 'pagado'
              if (tieneMora) return 'en_mora'
              return 'pendiente'
            })()

            const diasMora = computeDiasMoraFromCuotas(
              cuotasForEstado,
              hoyBogota,
              p?.frecuenciaPago || 'DIARIO',
            )
            const ultimoPagoDate = 0

            const visitaBase = {
              id: `${row?.asignacionId || 'asig'}-${p?.id || idx}`,
              cliente: `${c?.nombres || ''} ${c?.apellidos || ''}`.trim() || 'Cliente',
              direccion: c?.direccion || 'Sin dirección registrada',
              telefono: c?.telefono || '',
              horaSugerida: '08:00 AM',
              montoCuota: montoCuotaNormal,
              montoCuotaNormal,
              montoCuotaPendiente,
              montoMoraAcumulada,
              montoVencidoAcumulado: montoMoraAcumulada,
              saldoVencidoAcumulado: montoMoraAcumulada,
              cuotasVencidas: cuotasForMonto.filter((cuota: CuotaOperativa) => {
                if (!cuota || !isCuotaNoPagada(cuota)) return false
                const vtoKey = normalizeDateKey(
                  resolveFechaEfectivaCuota(cuota) || String(cuota?.fechaVencimiento || ''),
                )
                return !!vtoKey && !!hoyBogotaKey && vtoKey <= hoyBogotaKey
              }).length,
              saldoTotal: saldoTotalPrestamo,
              estado: estadoCalculado,
              proximaVisita: proximaVisitaV,
              ordenVisita: Number(row?.ordenVisita || idx + 1),
              prioridad: 'media' as const,
              diasMora,
              cobradorId,
              periodoRuta: frecuenciaToPeriodoRuta(p?.frecuenciaPago || 'DIARIO'),
              clienteId: c?.id || '',
              prestamoId: p?.id || '',
              tipoPrestamo,
              articuloNombre: nombreCredito,
              enProrroga: !!prox?.enProrroga,
              fechaProrroga: prox?.fechaVencimientoProrroga || undefined,
              // `resolveCuotaProgressFromPrestamo` devuelve `number | null` y `VisitaRuta`
              // espera `number | undefined`: se convierte en vez de tapar con un cast.
              cuotaActual: cuotaActual ?? undefined,
              cuotasTotales: cuotasTotales ?? undefined,
              cuotaObjetivo: prox,
              proximaCuota: prox,
              recaudadoDelDia: 0,
              recaudadoTotalClient: 0,
              fechaUltimoPago: ultimoPagoDate,
            }

            return {
              ...visitaBase,
              nivelRiesgo: resolveNivelRiesgoVisita(visitaBase, prestamoAutoritativo, prox),
            }
          }),
        )

        // Dedupe igual que admin: evita préstamos repetidos / filas duplicadas.
        const idsProcesados = new Set<string>()
        const firstPass = (Array.isArray(mapped) ? mapped : []).flatMap((v) => {
          const uniqueKey = v?.prestamoId ? `loan-${v.prestamoId}` : `client-${v.clienteId}`
          if (idsProcesados.has(uniqueKey)) return []
          idsProcesados.add(uniqueKey)
          return [v]
        })
        const clientesConPrestamo = new Set(
          firstPass.filter((v) => v?.prestamoId).map((v) => v?.clienteId),
        )
        const mappedDedupe = firstPass.filter((v) => {
          if (!v?.prestamoId && clientesConPrestamo.has(v?.clienteId)) return false
          return true
        })

        const finales = ordenarVisitasRutaActual(mappedDedupe)

        setMisCreditos(finales)
      } catch (e) {
        // `unknown` y las lecturas por `estadoDeError`/opcional: un error puede ser
        // cualquier cosa, y es justo el sitio donde `any` hace que el reporte salga vacio.
        const extractErrorInfo = (err: {
          message?: string
          status?: number
          name?: string
          data?: unknown
          response?: { data?: unknown }
        }) => ({
          message: err?.message,
          status: err?.status,
          statusCode: estadoDeError(err),
          responseStatus: estadoDeError(err),
          responseData: err?.response?.data,
          data: err?.data,
          name: err?.name,
        })

        const info = extractErrorInfo(e && typeof e === 'object' ? e : { message: String(e) })
        console.error('Error cargando mis clientes (VistaCobrador):', JSON.stringify(info, null, 2))

        // No mostrar toast genérico si el backend responde 404/204/empty por no haber créditos
        if ([204, 404].includes(Number(info.status || info.statusCode || info.responseStatus))) {
          console.warn('[Mis clientes] Backend responde 404/204 - sin créditos asignados')
          setMisCreditos([])
          return
        }

        toast.error(mensajeDeError(e, 'No se pudieron cargar los clientes asignados.'))
      } finally {
        setLoadingMisCreditos(false)
      }

      // BUG-03 FIX: agregar hoyBogotaKey, rutaActual?.id y rutaActual?.cobradorId a deps para evitar stale closure.
    },
    [hoyBogotaKey, rutaActual?.id, rutaActual?.cobradorId],
  )

  return { misCreditos, setMisCreditos, loadingMisCreditos, cargarMisCreditosAsignados }
}
