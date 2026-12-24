import { NextResponse } from 'next/server'
import { getGastos, getConsumos, getPushSubs, asegurarHojas, HOJA_PUSH_SUBS } from '@/lib/google-sheets'
import { enviarPush } from '@/lib/push'
import { enviarEmailRecordatorioCarga, enviarEmailRecordatorioRevisar } from '@/lib/email'
import { pendientesDeRevisar } from '@/lib/consumos/importar'
import { PREGUNTA_A_MANO, cargoAMano, resumirPendientes } from '@/lib/consumos/aviso'
import { getUsers } from '@/lib/users'
import { hoyAR } from '@/lib/dates'

/**
 * Aviso de fin del día. Corre a las 21:00 ART (00:00 UTC, ver vercel.json).
 * Un solo aviso por noche y por usuario: si hay consumos importados sin revisar,
 * avisa eso y pregunta por lo que no entra solo (Mercado Pago). Si no, y hoy no
 * anotó nada a mano, le recuerda cargar. Va por push; sin dispositivos, por email.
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
        const enviados = await enviarPush(user.email, { title: titulo, body: `${PREGUNTA_A_MANO} Para revisar: ${detalle}`, url: '/revisar', tag: 'revisar-consumos' })
        if (enviados === 0) await enviarEmailRecordatorioRevisar(user, titulo, detalle, `${base}/revisar`)
        resultado[user.email] = `${pendientes.length} para revisar: ${enviados > 0 ? 'push' : 'email'}`
      } catch (err) {
        console.error('Error avisando consumos para revisar:', err)
        resultado[user.email] = 'error al avisar para revisar'
      }
      continue
    }

    if (cargoAMano(gastos, consumos, user.email, hoy)) {
      resultado[user.email] = 'cargó hoy, sin aviso'
      continue
    }

    const importa = consumos.some(c => c.email === user.email)
    const tieneSubs = subs.some(s => s.email === user.email)
    if (tieneSubs) {
      const enviados = await enviarPush(user.email, {
        title: '¿Gastaste algo hoy?',
        body: importa ? `Lo de la tarjeta entra solo. ${PREGUNTA_A_MANO}` : 'Todavía no cargaste nada. Tocá para anotarlo antes de que se te olvide.',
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
