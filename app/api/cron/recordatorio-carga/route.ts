import { NextResponse } from 'next/server'
import { getGastos, getConsumos, getPushSubs, asegurarHojas, HOJA_PUSH_SUBS } from '@/lib/google-sheets'
import { enviarPush } from '@/lib/push'
import { enviarEmailRecordatorioCarga, enviarEmailRecordatorioRevisar } from '@/lib/email'
import { pendientesDeRevisar, type ConsumoPendiente } from '@/lib/consumos/importar'
import { fmtARS, fmtUSD } from '@/lib/format'
import { getUsers } from '@/lib/users'
import { hoyAR, fechaARDeTimestamp } from '@/lib/dates'

function resumirPendientes(pendientes: ConsumoPendiente[]) {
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
 * Aviso de fin del día. Corre a las 21:00 ART (00:00 UTC, ver vercel.json).
 * Si hay consumos importados sin revisar, avisa eso (y nada más: un solo aviso
 * por noche). Si no, para cada usuario: si hoy no cargó ningún gasto, le manda push a sus
 * dispositivos; si no tiene ninguno suscripto, email.
 *
 * "Cargó hoy" = existe un gasto con creado_por = su email cuyo id (que es
 * Date.now() al crearlo) cae en el día de hoy en Argentina.
 */
export async function GET(req: Request) {
  const authHeader = req.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  await asegurarHojas(HOJA_PUSH_SUBS)
  const [gastos, subs, consumos] = await Promise.all([getGastos(), getPushSubs(), getConsumos()])
  const hoy = hoyAR()
  const baseUrl = process.env.NEXTAUTH_URL || 'https://localhost:3000'
  const base = baseUrl.replace(/\/$/, '')
  const url = `${base}/dashboard?nuevo=1`

  const resultado: Record<string, string> = {}

  for (const user of getUsers()) {
    const pendientes = pendientesDeRevisar(consumos, gastos, user.email)
    if (pendientes.length > 0) {
      const { titulo, detalle } = resumirPendientes(pendientes)
      try {
        const enviados = await enviarPush(user.email, { title: titulo, body: detalle, url: '/revisar', tag: 'revisar-consumos' })
        if (enviados === 0) await enviarEmailRecordatorioRevisar(user, titulo, detalle, `${base}/revisar`)
        resultado[user.email] = `${pendientes.length} para revisar: ${enviados > 0 ? 'push' : 'email'}`
      } catch (err) {
        console.error('Error avisando consumos para revisar:', err)
        resultado[user.email] = 'error al avisar para revisar'
      }
      continue
    }

    const cargoHoy = gastos.some(g => {
      if (g.creado_por !== user.email) return false
      const ms = Number(g.id)
      return Number.isFinite(ms) && fechaARDeTimestamp(ms) === hoy
    })
    if (cargoHoy) {
      resultado[user.email] = 'cargó hoy, sin aviso'
      continue
    }

    const tieneSubs = subs.some(s => s.email === user.email)
    if (tieneSubs) {
      const enviados = await enviarPush(user.email, {
        title: '¿Gastaste algo hoy?',
        body: 'Todavía no cargaste nada. Tocá para anotarlo antes de que se te olvide.',
        url: '/dashboard?nuevo=1',
        tag: 'recordatorio-carga',
      })
      if (enviados > 0) {
        resultado[user.email] = `push a ${enviados} dispositivo(s)`
        continue
      }
    }

    try {
      await enviarEmailRecordatorioCarga(user, url)
      resultado[user.email] = 'email'
    } catch (err) {
      console.error('Error enviando email de recordatorio de carga:', err)
      resultado[user.email] = 'error email'
    }
  }

  return NextResponse.json({ ok: true, hoy, resultado })
}
