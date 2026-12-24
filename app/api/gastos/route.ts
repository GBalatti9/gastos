import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { getGastos, createGasto, createPagos, getTarjetaById } from '@/lib/google-sheets'
import { format } from 'date-fns'
import { construirPagos } from '@/lib/alta-gasto'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const gastos = await getGastos()
  // Ocultar gastos personales de otros usuarios
  const email = session.user?.email || ''
  const visibles = gastos.filter(
    (g) => g.tipo_division !== 'personal' || g.pagado_por === email
  )
  return NextResponse.json(visibles)
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const body = await req.json()
  const {
    descripcion, monto_total, pagado_por, cuotas,
    fecha_inicio, categoria, notas,
    moneda, tipo_division, division_valor, recurrente, carga_inmediata
  } = body

  const esCargaInmediata = carga_inmediata === 'si'
  const numCuotas = esCargaInmediata ? 1 : (parseInt(cuotas) || 1)
  // Parsear como fecha local para evitar desfase por timezone
  // (new Date("2026-03-29") crea UTC midnight → en UTC-3 da marzo 28)
  const [anioF, mesF, diaF] = fecha_inicio.split('-').map(Number)
  const fechaBase = new Date(anioF, mesF - 1, diaF)
  const fechaCarga = format(fechaBase, 'yyyy-MM-dd')

  const gasto = await createGasto({
    descripcion,
    monto_total: parseFloat(monto_total),
    pagado_por,
    cuotas: numCuotas,
    cuota_actual: 0,
    fecha_inicio,
    categoria,
    notas: notas || '',
    estado: 'activo',
    moneda: moneda || 'ARS',
    tipo_division: tipo_division || '50/50',
    division_valor: division_valor || '',
    recurrente: recurrente === 'si',
    metodo_pago: body.metodo_pago || 'efectivo',
    tarjeta_id: body.tarjeta_id || '',
    creado_por: session.user?.email || '',
  })

  const esCredito = (body.metodo_pago === 'credito') && body.tarjeta_id
  const tarjeta = esCredito ? await getTarjetaById(body.tarjeta_id) : null
  const cuotasPendientes = construirPagos({
    gasto_id: gasto.id, monto_total: parseFloat(monto_total), cuotas: numCuotas, fecha_inicio: fechaCarga, tarjeta,
  })
  // Carga inmediata: nace pagado, en la fecha del gasto
  const pagos = esCargaInmediata
    ? cuotasPendientes.map(p => ({
        ...p, fecha_vencimiento: fechaCarga, fecha_pago: fechaCarga, pagado_por, estado: 'pagado' as const,
      }))
    : cuotasPendientes

  await createPagos(pagos)

  return NextResponse.json({ gasto, pagos }, { status: 201 })
}
