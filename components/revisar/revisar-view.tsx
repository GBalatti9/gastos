'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, CheckCheck, Copy, SlidersHorizontal, Trash2 } from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { OpcionesToggle } from '@/components/gastos/opciones-toggle'
import type { ConsumoPendiente } from '@/lib/consumos/importar'
import type { Categoria, Moneda } from '@/lib/types'
import { fmtFecha } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface ItemRevisar extends ConsumoPendiente {
  tarjeta: string
  /** Descripción del gasto cargado a mano que parece ser el mismo. */
  duplicado?: { id: string; descripcion: string }
}

interface Edicion {
  descripcion: string
  categoria: string
  division: string
}

interface Props {
  items: ItemRevisar[]
  categorias: Categoria[]
}

const fmt = (n: number, moneda: Moneda) =>
  `${moneda === 'USD' ? 'U$S' : '$'} ${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`

/** Coincide con el tope de /api/consumos/revisar. */
const LOTE = 20
const SALIDA_MS = 300
/** Tras moverse la lista, cuánto se ignoran los toques en Confirmar. */
const PAUSA_MS = 700

export function RevisarView({ items: iniciales, categorias }: Props) {
  const router = useRouter()
  // Se deriva de los datos del servidor: al volver del detalle puede haber cambios.
  const [resueltos, setResueltos] = useState<ReadonlySet<string>>(new Set())
  const items = iniciales.filter((i) => !resueltos.has(i.gasto.id))
  /** Solo lo que se tocó en esta pantalla y todavía no se guardó. */
  const [cambios, setCambios] = useState<Record<string, Partial<Edicion>>>({})
  const [enviando, setEnviando] = useState<ReadonlySet<string>>(new Set())
  const [saliendo, setSaliendo] = useState<ReadonlySet<string>>(new Set())

  // Al entrar, al salir una fila o al cerrarse un diálogo, los botones cambian
  // bajo el dedo: un toque repetido confirmaría otro gasto.
  const enPausa = useRef(true)
  const finPausa = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pausar = useCallback(() => {
    enPausa.current = true
    clearTimeout(finPausa.current)
    finPausa.current = setTimeout(() => { enPausa.current = false }, PAUSA_MS)
  }, [])
  useEffect(() => {
    pausar()
    return () => clearTimeout(finPausa.current)
  }, [items.length, pausar])

  // Los posibles duplicados quedan afuera de "Confirmar todos": hay que mirarlos.
  const enLote = items.filter((i) => !i.duplicado && !saliendo.has(i.gasto.id))
  const ocupado = enviando.size > 0

  function editar(id: string, cambio: Partial<Edicion>) {
    setCambios((prev) => ({ ...prev, [id]: { ...prev[id], ...cambio } }))
  }

  function edicionDe({ gasto: g }: ItemRevisar): Edicion {
    return { descripcion: g.descripcion, categoria: g.categoria, division: g.tipo_division, ...cambios[g.id] }
  }

  async function enviar(seleccion: ItemRevisar[], accion: 'confirmar' | 'descartar') {
    if (accion === 'confirmar' && enPausa.current) return
    const ids = seleccion.map((i) => i.gasto.id)
    if (accion === 'confirmar' && seleccion.some((i) => !edicionDe(i).descripcion.trim())) {
      toast.error('La descripción no puede quedar vacía')
      return
    }
    setEnviando((prev) => new Set([...prev, ...ids]))
    let listos: string[] = []
    try {
      const res = await fetch('/api/consumos/revisar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: seleccion.map((item) => {
            const { gasto } = item
            const e = edicionDe(item)
            if (accion === 'descartar') return { gasto_id: gasto.id, accion }
            return {
              gasto_id: gasto.id,
              accion,
              descripcion: e.descripcion,
              categoria: e.categoria || undefined,
              tipo_division: e.division !== gasto.tipo_division ? e.division : undefined,
            }
          }),
        }),
      })
      if (res.ok) listos = (await res.json()).listos
    } catch {
      // se informa abajo: no quedó ninguno listo
    }

    setEnviando((prev) => new Set([...prev].filter((id) => !ids.includes(id))))
    const fallaron = ids.length - listos.length
    if (fallaron > 0) toast.error(fallaron === 1 ? 'No se pudo guardar un gasto' : `No se pudieron guardar ${fallaron} gastos`)
    if (listos.length === 0) return

    if (accion === 'descartar') toast.success('Gasto eliminado')
    else toast.success(listos.length === 1 ? 'Gasto confirmado' : `${listos.length} gastos confirmados`)
    pausar()
    setSaliendo((prev) => new Set([...prev, ...listos]))
    setTimeout(() => {
      setResueltos((prev) => new Set([...prev, ...listos]))
      router.refresh()
    }, SALIDA_MS)
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-1 animate-in flex-col items-center justify-center gap-3 py-24 text-center duration-500 fade-in zoom-in-95">
        <div className="flex size-14 items-center justify-center rounded-full bg-accent text-primary">
          <CheckCheck className="size-7" />
        </div>
        <p className="text-lg font-semibold">Todo revisado</p>
        <p className="max-w-xs text-sm text-muted-foreground">
          Cuando pagues con la tarjeta, el gasto va a aparecer acá.
        </p>
        <Button variant="outline" render={<Link href="/personal" />} nativeButton={false}>
          Ir a mis finanzas
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      <p className="pb-4 text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{items.length}</span>{' '}
        {items.length === 1 ? 'gasto entró' : 'gastos entraron'} como personal desde tu tarjeta
      </p>

      <ul className="border-t">
        {items.map((item, i) => (
          <li
            key={item.gasto.id}
            style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
            className={cn(
              'grid animate-in transition-all duration-300 ease-out fill-mode-backwards fade-in slide-in-from-bottom-2',
              saliendo.has(item.gasto.id) ? 'translate-x-6 grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]'
            )}
          >
            <div className="min-w-0 overflow-hidden">
              <Fila
                item={item}
                categorias={categorias}
                edicion={edicionDe(item)}
                enviando={enviando.has(item.gasto.id)}
                onEditar={(c) => editar(item.gasto.id, c)}
                onConfirmar={() => enviar([item], 'confirmar')}
                onEliminar={() => enviar([item], 'descartar')}
                onCerrarDialogo={pausar}
              />
            </div>
          </li>
        ))}
      </ul>

      {/* Va al final y no arriba: ahí queda justo donde estaba el acceso a esta
          pantalla, y un toque repetido mientras carga confirmaba todo. */}
      {enLote.length > 1 && (
        <Button
          size="lg"
          className="mt-5 h-10 w-full sm:w-auto sm:self-end"
          disabled={ocupado}
          onClick={() => enviar(enLote.slice(0, LOTE), 'confirmar')}
        >
          {ocupado ? <Spinner data-icon="inline-start" /> : <CheckCheck data-icon="inline-start" />}
          Confirmar {Math.min(enLote.length, LOTE)}
        </Button>
      )}
    </div>
  )
}

interface FilaProps {
  item: ItemRevisar
  categorias: Categoria[]
  edicion: Edicion
  enviando: boolean
  onEditar: (cambio: Partial<Edicion>) => void
  onConfirmar: () => void
  onEliminar: () => void
  onCerrarDialogo: () => void
}

function Fila({ item, categorias, edicion, enviando, onEditar, onConfirmar, onEliminar, onCerrarDialogo }: FilaProps) {
  const [preguntando, setPreguntando] = useState(false)
  const { gasto, consumo, tarjeta, duplicado } = item
  return (
    <fieldset disabled={enviando} className="flex min-w-0 flex-col gap-3 border-b py-5 transition-opacity disabled:opacity-60">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <input
            aria-label="Descripción"
            value={edicion.descripcion}
            onChange={(e) => onEditar({ descripcion: e.target.value })}
            className="w-full truncate rounded-sm bg-transparent text-lg font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <p className="truncate text-xs text-muted-foreground">
            {fmtFecha(consumo.fecha)} {consumo.hora} · {tarjeta}
          </p>
          {consumo.comercio.toLowerCase() !== edicion.descripcion.trim().toLowerCase() && (
            <p className="truncate text-xs text-muted-foreground">{consumo.comercio}</p>
          )}
        </div>
        <div className="shrink-0 text-right tabular-nums">
          <p className="text-lg font-semibold">{fmt(gasto.monto_total, gasto.moneda)}</p>
          {gasto.cuotas > 1 && (
            <p className="text-xs text-muted-foreground">
              {gasto.cuotas} × {fmt(gasto.monto_total / gasto.cuotas, gasto.moneda)}
            </p>
          )}
        </div>
      </div>

      {duplicado && (
        <Link
          href={`/gastos/${duplicado.id}`}
          className="flex items-center gap-2 rounded-lg bg-orange-alert/10 px-3 py-2 text-xs"
        >
          <Copy className="size-3.5 shrink-0 text-orange-alert" />
          <span>
            Puede estar repetido: ya cargaste <span className="font-semibold">{duplicado.descripcion}</span> por el mismo monto
          </span>
        </Link>
      )}

      <div role="group" aria-label="Categoría" className="flex flex-wrap gap-1.5">
        {categorias.map((cat) => {
          const activa = edicion.categoria === cat.nombre
          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={activa}
              onClick={() => onEditar({ categoria: cat.nombre })}
              className={cn(
                'flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm transition-all active:scale-95',
                activa ? 'bg-primary font-medium text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
              )}
            >
              <span>{cat.icono}</span>
              {cat.nombre}
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <OpcionesToggle
          aria-label="División"
          value={edicion.division}
          onChange={(division) => onEditar({ division })}
          opciones={[{ value: 'personal', label: 'Personal' }, { value: '50/50', label: '50 / 50' }]}
          className="w-full sm:w-64"
        />
        <div className="flex flex-1 items-center gap-2 sm:justify-end">
          <AlertDialog
            open={preguntando}
            onOpenChange={(abierto) => {
              setPreguntando(abierto)
              if (!abierto) onCerrarDialogo()
            }}
          >
            <AlertDialogTrigger
              render={<Button type="button" variant="ghost" size="icon-lg" aria-label="Eliminar" title="Eliminar" className="size-10" />}
            >
              <Trash2 />
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>¿Seguro que querés eliminar este gasto?</AlertDialogTitle>
                <AlertDialogDescription>
                  &quot;{edicion.descripcion}&quot; por {fmt(gasto.monto_total, gasto.moneda)} deja de contar en tus gastos. No anula la compra en la tarjeta.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>No, mantener</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => {
                    setPreguntando(false)
                    onCerrarDialogo()
                    onEliminar()
                  }}
                >
                  Sí, eliminar
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="Más opciones"
            title="Más opciones"
            className="size-10"
            render={<Link href={`/gastos/${gasto.id}`} />}
            nativeButton={false}
          >
            <SlidersHorizontal />
          </Button>
          <Button type="button" size="lg" className="h-10 flex-1 sm:w-36 sm:flex-none" onClick={onConfirmar}>
            {enviando ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />}
            Confirmar
          </Button>
        </div>
      </div>
    </fieldset>
  )
}
