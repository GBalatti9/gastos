import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import {
  getConsumos, getGastos, getPagosByGastoId, setConsumoEstado, updateGasto, updateGastoEstado,
} from '@/lib/google-sheets'
import { pendientesDeRevisar } from '@/lib/consumos/importar'
import { enviarEmailNuevoGasto } from '@/lib/email'
import { esPersonal } from '@/lib/gastos-utils'
import { getOtherUser, getUserByEmail } from '@/lib/users'
import type { Gasto } from '@/lib/types'

export const maxDuration = 60

interface Item {
  gasto_id: string
  accion: 'confirmar' | 'descartar'
  descripcion?: string
  categoria?: string
  tipo_division?: 'personal' | '50/50'
}

function esItem(x: unknown): x is Item {
  const i = x as Item | null
  return !!i && typeof i.gasto_id === 'string' &&
    (i.accion === 'confirmar' || i.accion === 'descartar') &&
    (i.descripcion === undefined || (typeof i.descripcion === 'string' && !!i.descripcion.trim())) &&
    (i.categoria === undefined || (typeof i.categoria === 'string' && !!i.categoria)) &&
    (i.tipo_division === undefined || i.tipo_division === 'personal' || i.tipo_division === '50/50')
}

/** Igual que al cargar un gasto compartido a mano: se le avisa a la otra persona. */
async function avisarCompartido(gasto: Gasto, email: string) {
  const autor = getUserByEmail(email)
  if (!autor) return
  try {
    const pagos = await getPagosByGastoId(gasto.id)
    await enviarEmailNuevoGasto(getOtherUser(email), autor, gasto, pagos.find((p) => p.numero_cuota === 1))
  } catch (err) {
    console.error('Error avisando gasto compartido:', err)
  }
}

/** Confirma (con cambios opcionales) o descarta consumos importados. Devuelve los ids que quedaron listos. */
export async function POST(req: NextRequest) {
  const session = await auth()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const items: unknown = body?.items
  if (!Array.isArray(items) || items.length === 0 || items.length > 20 || !items.every(esItem)) {
    return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })
  }

  const [consumos, gastos] = await Promise.all([getConsumos(), getGastos()])
  const pendientes = new Map(pendientesDeRevisar(consumos, gastos, email).map((p) => [p.gasto.id, p]))

  const listos: string[] = []
  for (const item of items) {
    const p = pendientes.get(item.gasto_id)
    if (!p) continue
    try {
      if (item.accion === 'descartar') {
        await updateGastoEstado(p.gasto.id, 'cancelado')
        await setConsumoEstado(p.consumo.message_id, 'descartado')
      } else {
        const cambios = {
          descripcion: item.descripcion?.trim() ?? p.gasto.descripcion,
          categoria: item.categoria ?? p.gasto.categoria,
          ...(item.tipo_division && { tipo_division: item.tipo_division, division_valor: '' }),
        }
        const gasto: Gasto = { ...p.gasto, ...cambios }
        await updateGasto(gasto.id, { ...cambios, monto_total: gasto.monto_total })
        await setConsumoEstado(p.consumo.message_id, 'revisado')
        if (esPersonal(p.gasto) && !esPersonal(gasto)) await avisarCompartido(gasto, email)
      }
      listos.push(p.gasto.id)
    } catch (err) {
      console.error('Error revisando consumo:', err)
    }
  }
  return NextResponse.json({ listos })
}
