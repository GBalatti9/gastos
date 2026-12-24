import { addMonths, setDate, format } from 'date-fns'
import { calcularFechaVencimientoCuota } from './billing-cycle'
import { parseLocalDate } from './dates'
import type { Pago, TarjetaCredito } from './types'

interface DatosCuotas {
  gasto_id: string
  /** Total de la compra: se reparte en partes iguales entre las cuotas. */
  monto_total: number
  cuotas: number
  /** Fecha de compra, `YYYY-MM-DD`. */
  fecha_inicio: string
  tarjeta: TarjetaCredito | null
}

/**
 * Cuotas pendientes de un gasto nuevo. Con tarjeta vencen según su cierre y
 * vencimiento; sin tarjeta, el día 1 de cada mes.
 */
export function construirPagos({ gasto_id, monto_total, cuotas, fecha_inicio, tarjeta }: DatosCuotas): Omit<Pago, 'id'>[] {
  const compra = parseLocalDate(fecha_inicio)
  const monto = Math.round((monto_total / cuotas) * 100) / 100
  return Array.from({ length: cuotas }, (_, i) => ({
    gasto_id,
    numero_cuota: i + 1,
    monto,
    fecha_vencimiento: format(
      tarjeta ? calcularFechaVencimientoCuota(compra, i, tarjeta) : setDate(addMonths(compra, i), 1),
      'yyyy-MM-dd'
    ),
    fecha_pago: null,
    pagado_por: null,
    estado: 'pendiente' as const,
  }))
}
