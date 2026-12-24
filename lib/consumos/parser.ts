import { parseMonto } from '../format'
import type { Moneda } from '../types'

/** Mail tal como lo manda el Apps Script. */
export interface MensajeCrudo {
  id: string
  remitente: string
  asunto: string
  texto: string
  html: string
}

export interface ConsumoParseado {
  comercio: string
  importe: number
  moneda: Moneda
  fecha: string // YYYY-MM-DD
  hora: string // HH:mm
  cuotas: number
  ultimos_4: string
}

export type ResultadoParseo =
  | { tipo: 'consumo'; origen: string; consumo: ConsumoParseado }
  | { tipo: 'ignorado'; motivo: string }
  | { tipo: 'error'; motivo: string }

interface Fuente {
  origen: string
  acepta: (m: MensajeCrudo) => boolean
  parsear: (texto: string) => Omit<Extract<ResultadoParseo, { tipo: 'consumo' }>, 'origen'> | Exclude<ResultadoParseo, { tipo: 'consumo' }>
}

const ENTIDADES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ',
}

export function htmlATexto(html: string): string {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(\w+);/g, (todo, n) => ENTIDADES[n] ?? todo)
}

// ─── Mastercard (Mis Consultas) ───────────────────────────────────────────────

// Cada valor llega hasta la etiqueta siguiente: así no importa si el mail
// separa los datos con saltos de línea, guiones o celdas de una tabla.
const ETIQUETAS = {
  tipo: 'Tipo de Movimiento:',
  comercio: 'Comercio:',
  importe: 'Importe:',
  moneda: 'Moneda:',
  fecha: 'Fecha:',
  hora: 'Hora:',
  cuotas: 'Cantidad cuotas:',
  estado: 'Estado:',
  ultimos_4: 'ltimos 4 d\\S{1,8}gitos de la tarjeta:',
  ubicacion: 'Ubicaci\\S{1,8}n:',
} as const
const CUALQUIER_ETIQUETA = Object.values(ETIQUETAS).join('|')

function campo(texto: string, etiqueta: keyof typeof ETIQUETAS): string {
  const re = new RegExp(`${ETIQUETAS[etiqueta]}\\s*(.*?)\\s*(?=\\S?(?:${CUALQUIER_ETIQUETA})|$)`, 'i')
  return (texto.match(re)?.[1] ?? '').replace(/[\s;-]+$/, '').trim()
}

const MONEDAS: Record<string, Moneda> = { PESOS: 'ARS', DOLARES: 'USD', 'DÓLARES': 'USD' }

function parsearMastercard(crudo: string): ReturnType<Fuente['parsear']> {
  const texto = crudo.replace(/\s+/g, ' ')
  const estado = campo(texto, 'estado').toUpperCase()
  const tipo = campo(texto, 'tipo').toUpperCase()

  if (/^(RECHAZAD|DENEGAD)/.test(estado)) return { tipo: 'ignorado', motivo: 'Compra rechazada' }
  if (estado !== 'APROBADA') return { tipo: 'error', motivo: `Estado no reconocido: "${estado}"` }
  // Una devolución no se carga como gasto, pero tampoco se pierde en silencio.
  if (tipo !== 'COMPRA') return { tipo: 'error', motivo: `Tipo de movimiento no soportado: "${tipo}"` }

  const comercio = campo(texto, 'comercio')
  const importe = parseMonto(campo(texto, 'importe'))
  const moneda = MONEDAS[campo(texto, 'moneda').toUpperCase()]
  const fecha = campo(texto, 'fecha').match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  const hora = campo(texto, 'hora').match(/^\d{2}:\d{2}/)?.[0] ?? ''
  const cuotas = Number(campo(texto, 'cuotas'))
  const ultimos_4 = texto.match(new RegExp(`${ETIQUETAS.ultimos_4}\\s*(\\d{4})\\b`, 'i'))?.[1]

  const faltan = [
    !comercio && 'comercio',
    !(importe > 0) && 'importe',
    !moneda && 'moneda',
    !fecha && 'fecha',
    !(Number.isInteger(cuotas) && cuotas >= 1 && cuotas <= 60) && 'cuotas',
    !ultimos_4 && 'tarjeta',
  ].filter(Boolean)
  if (faltan.length > 0) return { tipo: 'error', motivo: `No se pudo leer: ${faltan.join(', ')}` }

  return {
    tipo: 'consumo',
    consumo: {
      comercio, importe, moneda, hora, cuotas,
      fecha: `${fecha![3]}-${fecha![2]}-${fecha![1]}`,
      ultimos_4: ultimos_4!,
    },
  }
}

/** Para sumar otra tarjeta o billetera: agregar una fuente acá y su remitente en el Apps Script. */
const FUENTES: Fuente[] = [
  {
    origen: 'mastercard',
    acepta: (m) => direccion(m.remitente) === 'alertas@misconsultas.com.ar' && /aviso de consumo/i.test(m.asunto),
    parsear: parsearMastercard,
  },
]

/** "Alertas <a@b.com>" → "a@b.com" */
function direccion(remitente: string): string {
  return (remitente.match(/<([^>]+)>\s*$/)?.[1] ?? remitente).trim().toLowerCase()
}

export function parsearMensaje(m: MensajeCrudo): ResultadoParseo {
  const fuente = FUENTES.find((f) => f.acepta(m))
  if (!fuente) return { tipo: 'ignorado', motivo: 'No es un aviso de consumo' }

  // La versión en texto plano puede venir vacía o recortada: si no alcanza, vale el HTML.
  let r = fuente.parsear(m.texto)
  if (r.tipo === 'error' && m.html) r = fuente.parsear(htmlATexto(m.html))
  return r.tipo === 'consumo' ? { ...r, origen: fuente.origen } : r
}
