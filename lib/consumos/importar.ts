import { construirPagos } from '../alta-gasto'
import { parseLocalDate } from '../dates'
import { CATEGORIA_LIQUIDACION } from '../gastos-utils'
import type { Categoria, ConsumoImportado, Gasto, Pago, TarjetaCredito } from '../types'
import { parsearMensaje, type ConsumoParseado, type MensajeCrudo } from './parser'

/** Lo que la importación necesita de la planilla (inyectable para los tests). */
export interface RepoConsumos {
  getConsumos(): Promise<ConsumoImportado[]>
  getGastos(): Promise<Gasto[]>
  getTarjetas(): Promise<TarjetaCredito[]>
  getCategorias(): Promise<Categoria[]>
  getPagosByGastoId(id: string): Promise<Pago[]>
  createConsumo(c: ConsumoImportado): Promise<void>
  setConsumoEstado(messageId: string, estado: ConsumoImportado['estado']): Promise<void>
  createGasto(g: Gasto): Promise<Gasto>
  createPagos(p: Omit<Pago, 'id'>[]): Promise<void>
}

export interface ResultadoImportacion {
  id: string
  resultado: 'creado' | 'simulado' | 'ya_importado' | 'ignorado' | 'error'
  detalle: string
}

const claveComercio = (c: string) => c.toUpperCase().replace(/\s+/g, ' ').trim()

/** "MERPAGO*CAFE DEL SUR" → "Cafe Del Sur" */
export function nombreDeComercio(comercio: string): string {
  const limpio = comercio.replace(/^(MERPAGO|MERCADOPAGO|MP|PAYU|DLO)\s*\*\s*/i, '').replace(/\s+/g, ' ').trim() || comercio
  if (/^\S+\.\S+$/.test(limpio)) return limpio.toLowerCase()
  return limpio.toLowerCase().replace(/(^|\s)\S/g, (l) => l.toUpperCase())
}

/** Cómo se guardó la última vez que se revisó un consumo del mismo comercio. */
function loAprendido(comercio: string, consumos: ConsumoImportado[], gastos: Gasto[]): Gasto | undefined {
  const clave = claveComercio(comercio)
  const previo = consumos.findLast((c) =>
    c.estado === 'revisado' && claveComercio(c.comercio) === clave &&
    gastos.some((g) => g.id === c.gasto_id && g.estado === 'activo'))
  return previo && gastos.find((g) => g.id === previo.gasto_id)
}

function categoriaPorDefecto(categorias: Categoria[]): string {
  const elegibles = categorias.filter((c) => c.nombre && c.nombre !== CATEGORIA_LIQUIDACION)
  return (elegibles.find((c) => c.nombre === 'Otros') ?? elegibles.find((c) => c.nombre === 'Personal') ?? elegibles[0])?.nombre ?? 'Otros'
}

const DIA = 86_400_000

/** Un gasto cargado a mano con el mismo monto y fecha parecida. */
function posibleDuplicado(c: ConsumoParseado, consumos: ConsumoImportado[], gastos: Gasto[]): Gasto | undefined {
  const importados = new Set(consumos.map((x) => x.gasto_id))
  return gastos.find((g) =>
    g.estado === 'activo' && !importados.has(g.id) && !!g.fecha_inicio &&
    (g.moneda || 'ARS') === c.moneda && Math.abs(g.monto_total - c.importe) < 1 &&
    Math.abs(parseLocalDate(g.fecha_inicio).getTime() - parseLocalDate(c.fecha).getTime()) <= 2 * DIA)
}

/**
 * Carga los consumos que todavía no estén. Cada mail se registra ANTES de crear
 * el gasto, con el id que va a tener: si algo falla a mitad de camino, el
 * reintento completa lo que falta en vez de duplicarlo.
 */
export async function importarMensajes(
  mensajes: MensajeCrudo[],
  repo: RepoConsumos,
  { simular = false, ahora = Date.now() }: { simular?: boolean; ahora?: number } = {}
): Promise<ResultadoImportacion[]> {
  const [consumos, gastos, tarjetas, categorias] = await Promise.all([
    repo.getConsumos(), repo.getGastos(), repo.getTarjetas(), repo.getCategorias(),
  ])
  const resultados: ResultadoImportacion[] = []

  for (const [i, m] of mensajes.entries()) {
    const responder = (resultado: ResultadoImportacion['resultado'], detalle: string) =>
      resultados.push({ id: m.id, resultado, detalle })

    try {
      const previo = consumos.find((c) => c.message_id === m.id)
      if (previo && previo.estado !== 'procesando') {
        responder('ya_importado', previo.comercio)
        continue
      }
      const r = parsearMensaje(m)
      if (r.tipo !== 'consumo') {
        responder(r.tipo, r.motivo)
        continue
      }
      const c = r.consumo
      const tarjeta = tarjetas.find((t) => t.ultimos_4.padStart(4, '0') === c.ultimos_4)
      if (!tarjeta) {
        responder('error', `La tarjeta terminada en ${c.ultimos_4} no está cargada en la app`)
        continue
      }

      const resumen = `${c.comercio} · ${c.moneda} ${c.importe} · ${c.cuotas} cuota(s) · ${c.fecha} · ${tarjeta.nombre}`
      if (simular) {
        responder('simulado', resumen)
        continue
      }

      const registro: ConsumoImportado = previo ?? {
        message_id: m.id,
        email: tarjeta.owner_email,
        gasto_id: String(ahora + i),
        origen: r.origen,
        estado: 'procesando',
        comercio: c.comercio,
        fecha: c.fecha,
        hora: c.hora,
        duplicado_de: posibleDuplicado(c, consumos, gastos)?.id ?? '',
      }
      if (!previo) {
        await repo.createConsumo(registro)
        consumos.push(registro)
      }

      if (!gastos.some((g) => g.id === registro.gasto_id)) {
        const aprendido = loAprendido(c.comercio, consumos, gastos)
        gastos.push(await repo.createGasto({
          id: registro.gasto_id,
          descripcion: aprendido?.descripcion ?? nombreDeComercio(c.comercio),
          monto_total: c.importe,
          pagado_por: tarjeta.owner_email,
          cuotas: c.cuotas,
          cuota_actual: 0,
          fecha_inicio: c.fecha,
          categoria: aprendido?.categoria ?? categoriaPorDefecto(categorias),
          notas: '',
          estado: 'activo',
          moneda: c.moneda,
          tipo_division: 'personal',
          division_valor: '',
          recurrente: false,
          metodo_pago: 'credito',
          tarjeta_id: tarjeta.id,
          creado_por: tarjeta.owner_email,
        }))
      }
      const faltanPagos = !previo || (await repo.getPagosByGastoId(registro.gasto_id)).length === 0
      if (faltanPagos) {
        await repo.createPagos(construirPagos({
          gasto_id: registro.gasto_id, monto_total: c.importe, cuotas: c.cuotas, fecha_inicio: c.fecha, tarjeta,
        }))
      }
      await repo.setConsumoEstado(m.id, 'pendiente')
      registro.estado = 'pendiente'
      responder('creado', resumen)
    } catch (err) {
      console.error('Error importando consumo:', err)
      responder('error', 'Falló la escritura en la planilla; se reintenta en la próxima corrida')
    }
  }
  return resultados
}

export interface ConsumoPendiente {
  consumo: ConsumoImportado
  gasto: Gasto
}

/** Consumos importados del usuario que faltan revisar, del más nuevo al más viejo. */
export function pendientesDeRevisar(consumos: ConsumoImportado[], gastos: Gasto[], email: string): ConsumoPendiente[] {
  const porId = new Map(gastos.map((g) => [g.id, g]))
  return consumos
    .filter((c) => c.estado === 'pendiente' && c.email === email)
    .flatMap((consumo) => {
      const gasto = porId.get(consumo.gasto_id)
      return gasto?.estado === 'activo' ? [{ consumo, gasto }] : []
    })
    .sort((a, b) => `${b.consumo.fecha} ${b.consumo.hora}`.localeCompare(`${a.consumo.fecha} ${a.consumo.hora}`))
}
