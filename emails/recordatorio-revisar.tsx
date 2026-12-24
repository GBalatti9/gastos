import {
  Html, Head, Body, Container, Heading, Text, Button, Hr, Preview
} from '@react-email/components'
import { PREGUNTA_A_MANO } from '@/lib/consumos/aviso'
import { AppUser } from '@/lib/users'

interface Props {
  destinatario: AppUser
  titulo: string
  detalle: string
  url: string
}

export function RecordatorioRevisarEmail({ destinatario, titulo, detalle, url }: Props) {
  return (
    <Html>
      <Head />
      <Preview>{detalle}</Preview>
      <Body style={{ fontFamily: 'sans-serif', backgroundColor: '#f9fafb' }}>
        <Container style={{ maxWidth: 480, margin: '40px auto', backgroundColor: '#fff', borderRadius: 8, padding: 32 }}>
          <Heading style={{ color: '#111827', fontSize: 22 }}>💳 {titulo}</Heading>
          <Text style={{ color: '#374151' }}>
            Hola {destinatario.nombre}, estos consumos se cargaron solos como personales: {detalle}
          </Text>
          <Text style={{ color: '#374151' }}>{PREGUNTA_A_MANO}</Text>
          <Button
            href={url}
            style={{
              backgroundColor: '#2E86C1',
              color: '#fff',
              padding: '12px 20px',
              borderRadius: 8,
              fontWeight: 600,
              display: 'inline-block',
            }}
          >
            Revisar
          </Button>
          <Hr style={{ margin: '24px 0', borderColor: '#e5e7eb' }} />
          <Text style={{ color: '#9ca3af', fontSize: 12 }}>
            Gastos Compartidos — aviso automático mientras queden consumos sin revisar.
          </Text>
        </Container>
      </Body>
    </Html>
  )
}

export default RecordatorioRevisarEmail
