import { createHash, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import * as repo from '@/lib/google-sheets'
import { importarMensajes } from '@/lib/consumos/importar'
import type { MensajeCrudo } from '@/lib/consumos/parser'

export const maxDuration = 60

/** Tope por request: cada consumo son varias llamadas a Sheets, que limita por minuto. */
const MAX_MENSAJES = 10

function autorizado(req: NextRequest): boolean {
  const secreto = process.env.IMPORTAR_SECRET
  if (!secreto) return false
  const hash = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(hash(req.headers.get('authorization') ?? ''), hash(`Bearer ${secreto}`))
}

function leerMensajes(body: unknown): MensajeCrudo[] | null {
  const mensajes = (body as { mensajes?: unknown } | null)?.mensajes
  if (!Array.isArray(mensajes) || mensajes.length > MAX_MENSAJES) return null
  const campos = ['id', 'remitente', 'asunto', 'texto', 'html'] as const
  const validos = mensajes.every((m) => m && m.id && campos.every((c) => typeof m[c] === 'string'))
  return validos ? mensajes : null
}

/** Recibe los avisos de consumo que lee el Apps Script (ver apps-script/). */
export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const mensajes = leerMensajes(body)
  if (!mensajes) return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })

  const resultados = await importarMensajes(mensajes, repo, { simular: body.simular === true })
  return NextResponse.json({ resultados })
}
