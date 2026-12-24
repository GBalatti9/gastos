import { auth } from '@/lib/auth'
import { getCategorias, getConsumos, getGastos, getTarjetas } from '@/lib/google-sheets'
import { pendientesDeRevisar } from '@/lib/consumos/importar'
import { CATEGORIA_LIQUIDACION } from '@/lib/gastos-utils'
import { RevisarView } from '@/components/revisar/revisar-view'

export const dynamic = 'force-dynamic'

export default async function RevisarPage() {
  const session = await auth()
  const email = session?.user?.email || ''

  const [consumos, gastos, tarjetas, categorias] = await Promise.all([
    getConsumos(), getGastos(), getTarjetas(), getCategorias(),
  ])

  const items = pendientesDeRevisar(consumos, gastos, email).map(({ consumo, gasto }) => {
    const tarjeta = tarjetas.find((t) => t.id === gasto.tarjeta_id)
    const duplicado = gastos.find((g) => g.id === consumo.duplicado_de && g.estado === 'activo')
    return {
      consumo,
      gasto,
      tarjeta: tarjeta ? `${tarjeta.nombre} ••${tarjeta.ultimos_4}` : 'Tarjeta',
      duplicado: duplicado && { id: duplicado.id, descripcion: duplicado.descripcion },
    }
  })

  return <RevisarView items={items} categorias={categorias.filter((c) => c.nombre && c.nombre !== CATEGORIA_LIQUIDACION)} />
}
