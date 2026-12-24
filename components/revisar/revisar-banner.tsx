'use client'

import Link, { useLinkStatus } from 'next/link'
import { ChevronRight, Inbox } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'

/** Muestra que el toque se registró mientras carga la pantalla. */
function Indicador() {
  const { pending } = useLinkStatus()
  if (pending) return <Spinner aria-label="Cargando" className="shrink-0" />
  return <ChevronRight className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
}

/** Acceso a los consumos importados que faltan revisar. No ocupa lugar si no hay. */
export function RevisarBanner({ cantidad }: { cantidad: number }) {
  if (cantidad === 0) return null
  return (
    <Link
      href="/revisar"
      className="group flex animate-in items-center gap-3 rounded-xl bg-accent px-4 py-3 text-accent-foreground transition-colors duration-300 fade-in slide-in-from-top-2 hover:bg-accent/70"
    >
      <Inbox className="size-5 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 text-sm">
        <span className="font-semibold">
          {cantidad} {cantidad === 1 ? 'gasto' : 'gastos'} para revisar
        </span>
        <span className="hidden sm:inline"> · se cargaron solos desde tu tarjeta</span>
      </span>
      <Indicador />
    </Link>
  )
}
