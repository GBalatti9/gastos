import { fechaARDeTimestamp } from '../dates'
import { fmtARS, fmtUSD } from '../format'
import type { ConsumoImportado, Gasto } from '../types'
import type { ConsumoPendiente } from './importar'

/** Lo que no entra solo: Mercado Pago no avisa por mail cada pago. */
export const PREGUNTA_A_MANO = '¿Pagaste algo con Mercado Pago? Anotalo.'

export function resumirPendientes(pendientes: ConsumoPendiente[]) {
  const n = pendientes.length
  const nombres = pendientes.slice(0, 3).map(({ gasto: g }) =>
    `${g.descripcion} ${g.moneda === 'USD' ? fmtUSD(g.monto_total, 2) : fmtARS(g.monto_total)}`)
  const resto = n - nombres.length
  return {
    titulo: n === 1 ? 'Tenés 1 gasto para revisar' : `Tenés ${n} gastos para revisar`,
    detalle: `${nombres.join(', ')}${resto > 0 ? ` y ${resto} más` : ''}. ¿Personal o 50/50?`,
  }
}

/**
 * Si ese día anotó algún gasto a mano. El id de un gasto es el Date.now() de
 * cuando se creó; los importados de la tarjeta no cuentan.
 */
export function cargoAMano(gastos: Gasto[], consumos: ConsumoImportado[], email: string, dia: string): boolean {
  const importados = new Set(consumos.map((c) => c.gasto_id))
  return gastos.some((g) => {
    if (g.creado_por !== email || importados.has(g.id)) return false
    const ms = Number(g.id)
    return Number.isFinite(ms) && fechaARDeTimestamp(ms) === dia
  })
}
