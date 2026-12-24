import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parsearMensaje, type MensajeCrudo } from '../lib/consumos/parser'
import { cargoAMano, resumirPendientes } from '../lib/consumos/aviso'
import { importarMensajes, nombreDeComercio, pendientesDeRevisar, type RepoConsumos } from '../lib/consumos/importar'
import { fechaARDeTimestamp } from '../lib/dates'
import type { ConsumoImportado, Gasto, Pago } from '../lib/types'

const AHORA = 1_790_000_000_000
const EMAIL = 'a@test.com'

function cuerpo(over: Record<string, string> = {}) {
  const c = {
    tipo: 'COMPRA', comercio: 'CAFE DEL SUR', importe: '11.000,00', moneda: 'PESOS', fecha: '23/12/2026',
    hora: '20:51', cuotas: '01', estado: 'APROBADA', tarjeta: '1234', ...over,
  }
  return [
    'PEREZ,JUAN', '',
    'A través de nuestro sistema de alertas le informamos el siguiente movimiento realizado con su Tarjeta Mastercard emitida por BANCO.', '',
    ` Tipo de Movimiento: ${c.tipo}`, ` Comercio: ${c.comercio}`, ` Importe: ${c.importe}`, ` Moneda: ${c.moneda}`,
    ` Fecha: ${c.fecha}`, ` Hora: ${c.hora}`, ` Cantidad cuotas: ${c.cuotas}`, ` Estado: ${c.estado}`,
    ` Últimos 4 dígitos de la tarjeta: ${c.tarjeta}`, ' Ubicación: Argentina', '',
    'Si desea obtener información adicional puede comunicarse con el Centro de Atención.',
  ].join('\n')
}
function mail(over: Record<string, string> = {}, id = 'm1'): MensajeCrudo {
  return { id, remitente: 'alertas@misconsultas.com.ar', asunto: 'Aviso de consumo con tarjeta', texto: cuerpo(over), html: '' }
}

function planilla() {
  const db = { consumos: [] as ConsumoImportado[], gastos: [] as Gasto[], pagos: [] as Omit<Pago, 'id'>[] }
  const repo: RepoConsumos = {
    getConsumos: async () => structuredClone(db.consumos),
    getGastos: async () => structuredClone(db.gastos),
    getTarjetas: async () => [{ id: '1', nombre: 'Master', ultimos_4: '1234', fecha_cierre: 26, fecha_vencimiento: 8, owner_email: EMAIL }],
    getCategorias: async () => ['Casa', 'Super', 'Personal'].map((nombre, i) => ({ id: String(i), nombre, color: '', icono: '' })),
    getPagosByGastoId: async (id) => db.pagos.filter((p) => p.gasto_id === id) as Pago[],
    createConsumo: async (c) => { db.consumos.push({ ...c }) },
    setConsumoEstado: async (id, estado) => { db.consumos.find((c) => c.message_id === id)!.estado = estado },
    createGasto: async (g) => { db.gastos.push({ ...g }); return g },
    createPagos: async (p) => { db.pagos.push(...p) },
  }
  return { db, repo }
}
const importar = (repo: RepoConsumos, ms: MensajeCrudo[], ahora = AHORA) => importarMensajes(ms, repo, { ahora })

test('lee un consumo aprobado', () => {
  assert.deepEqual(parsearMensaje(mail()), {
    tipo: 'consumo', origen: 'mastercard',
    consumo: { comercio: 'CAFE DEL SUR', importe: 11000, moneda: 'ARS', fecha: '2026-12-23', hora: '20:51', cuotas: 1, ultimos_4: '1234' },
  })
})

test('lee dólares con centavos y comercios con símbolos', () => {
  const r = parsearMensaje(mail({ importe: '11,81', moneda: 'DOLARES', comercio: 'WWW.TIENDA-X.COM' }))
  assert.ok(r.tipo === 'consumo')
  assert.equal(r.consumo.importe, 11.81)
  assert.equal(r.consumo.moneda, 'USD')
  assert.equal(r.consumo.comercio, 'WWW.TIENDA-X.COM')
})

test('si el texto plano no alcanza usa el HTML, con entidades y tabla', () => {
  const html = '<style>.x{color:red}</style><table>' + cuerpo().split('\n')
    .map((l) => `<tr><td>${l.replace('Ú', '&Uacute;').replace('í', '&iacute;').replace(':', ':</td><td>')}</td></tr>`).join('') + '</table>'
  const r = parsearMensaje({ ...mail(), texto: 'Mis Consultas', html })
  assert.ok(r.tipo === 'consumo')
  assert.equal(r.consumo.ultimos_4, '1234')
  assert.equal(r.consumo.comercio, 'CAFE DEL SUR')
})

test('rechazadas se ignoran; devoluciones y formatos raros dan error', () => {
  assert.equal(parsearMensaje(mail({ estado: 'RECHAZADA' })).tipo, 'ignorado')
  assert.equal(parsearMensaje(mail({ tipo: 'DEVOLUCION' })).tipo, 'error')
  assert.equal(parsearMensaje(mail({ importe: '' })).tipo, 'error')
  assert.equal(parsearMensaje(mail({ moneda: 'EUROS' })).tipo, 'error')
})

test('no acepta otro remitente aunque lo mencione en el nombre', () => {
  const m = { ...mail(), remitente: '"alertas@misconsultas.com.ar" <otro@malo.com>' }
  assert.equal(parsearMensaje(m).tipo, 'ignorado')
})

test('crea el gasto personal y divide el total en cuotas según la tarjeta', async () => {
  const { db, repo } = planilla()
  const [r] = await importar(repo, [mail({ importe: '110.000,00', cuotas: '12' })])
  assert.equal(r.resultado, 'creado')
  const [g] = db.gastos
  assert.equal(g.monto_total, 110000)
  assert.equal(g.tipo_division, 'personal')
  assert.equal(g.categoria, 'Personal')
  assert.equal(g.tarjeta_id, '1')
  assert.equal(db.pagos.length, 12)
  assert.equal(db.pagos[0].monto, 9166.67)
  // Compra del 23 con cierre 26 → vence el 8 del mes siguiente
  assert.equal(db.pagos[0].fecha_vencimiento, '2027-01-08')
  assert.equal(db.pagos[11].fecha_vencimiento, '2027-12-08')
  assert.equal(pendientesDeRevisar(db.consumos, db.gastos, EMAIL).length, 1)
  assert.equal(pendientesDeRevisar(db.consumos, db.gastos, 'b@test.com').length, 0)
})

test('el mismo mail dos veces carga un solo gasto', async () => {
  const { db, repo } = planilla()
  await importar(repo, [mail(), mail()])
  const [r] = await importar(repo, [mail()], AHORA + 5000)
  assert.equal(r.resultado, 'ya_importado')
  assert.equal(db.gastos.length, 1)
  assert.equal(db.pagos.length, 1)
})

for (const paso of ['createConsumo', 'createGasto', 'createPagos', 'setConsumoEstado'] as const) {
  for (const momento of ['antes', 'después'] as const) {
    test(`si falla ${momento} de ${paso}, el reintento completa sin duplicar`, async () => {
      const { db, repo } = planilla()
      const original = repo[paso] as (...a: unknown[]) => Promise<unknown>
      const roto = { ...repo, [paso]: async (...a: unknown[]) => {
        if (momento === 'después') await original(...a)
        throw new Error('Sheets caído')
      } }
      assert.equal((await importar(roto, [mail({ cuotas: '03' })]))[0].resultado, 'error')
      await importar(repo, [mail({ cuotas: '03' })], AHORA + 600_000)
      assert.equal(db.consumos.length, 1)
      assert.equal(db.consumos[0].estado, 'pendiente')
      assert.equal(db.gastos.length, 1)
      assert.equal(db.pagos.length, 3)
      assert.ok(db.pagos.every((p) => p.gasto_id === db.gastos[0].id))
    })
  }
}

test('un error no frena los demás consumos del lote', async () => {
  const { db, repo } = planilla()
  const r = await importar(repo, [mail({ tarjeta: '9999' }, 'm1'), mail({}, 'm2'), mail({}, 'm3')])
  assert.deepEqual(r.map((x) => x.resultado), ['error', 'creado', 'creado'])
  assert.equal(new Set(db.gastos.map((g) => g.id)).size, 2)
})

test('simular no escribe nada', async () => {
  const { db, repo } = planilla()
  const [r] = await importarMensajes([mail()], repo, { simular: true })
  assert.equal(r.resultado, 'simulado')
  assert.deepEqual(db, { consumos: [], gastos: [], pagos: [] })
})

test('marca posible duplicado contra lo cargado a mano, no contra otros importados', async () => {
  const { db, repo } = planilla()
  await importar(repo, [mail({}, 'm1')])
  await importar(repo, [mail({}, 'm2')], AHORA + 1000)
  assert.equal(db.consumos[1].duplicado_de, '')
  db.gastos.push({ ...db.gastos[0], id: 'manual', monto_total: 5000, fecha_inicio: '2026-12-22' })
  await importar(repo, [mail({ importe: '5.000,00' }, 'm3')], AHORA + 2000)
  assert.equal(db.consumos[2].duplicado_de, 'manual')
})

test('aprende nombre y categoría del comercio ya revisado, pero entra personal', async () => {
  const { db, repo } = planilla()
  await importar(repo, [mail({}, 'm1')])
  Object.assign(db.gastos[0], { descripcion: 'Café', categoria: 'Super', tipo_division: '50/50' })
  db.consumos[0].estado = 'revisado'
  await importar(repo, [mail({}, 'm2')], AHORA + 1000)
  assert.equal(db.gastos[1].descripcion, 'Café')
  assert.equal(db.gastos[1].categoria, 'Super')
  assert.equal(db.gastos[1].tipo_division, 'personal')
})

test('nombres de comercio legibles', () => {
  assert.equal(nombreDeComercio('MERPAGO*CAFE DEL SUR'), 'Cafe Del Sur')
  assert.equal(nombreDeComercio('WWW.TIENDA.COM'), 'www.tienda.com')
})

test('un consumo importado no cuenta como cargado a mano', async () => {
  const { db, repo } = planilla()
  await importar(repo, [mail()])
  const dia = fechaARDeTimestamp(AHORA)
  assert.equal(cargoAMano(db.gastos, db.consumos, EMAIL, dia), false)
  const aMano = { ...db.gastos[0], id: String(AHORA + 5000) }
  assert.equal(cargoAMano([...db.gastos, aMano], db.consumos, EMAIL, dia), true)
  assert.equal(cargoAMano([...db.gastos, aMano], db.consumos, 'b@test.com', dia), false)
  assert.equal(cargoAMano([...db.gastos, aMano], db.consumos, EMAIL, '2020-01-01'), false)
})

test('el aviso nombra hasta tres gastos', async () => {
  const { db, repo } = planilla()
  await importar(repo, ['A', 'B', 'C', 'D'].map((c, i) => mail({ comercio: c }, `m${i}`)))
  const { titulo, detalle } = resumirPendientes(pendientesDeRevisar(db.consumos, db.gastos, EMAIL))
  assert.equal(titulo, 'Tenés 4 gastos para revisar')
  assert.match(detalle, / y 1 más\. ¿Personal o 50\/50\?$/)
})
