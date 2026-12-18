import { Resend } from 'resend'
import type { Bindings } from '../types'

export type SendEmailInput = {
  to: string | string[]
  subject: string
  html?: string
  text?: string
  replyTo?: string | string[]
  /** Sobrescribe el remitente por defecto (EMAIL_FROM) */
  from?: string
  /** Evita envíos duplicados si se reintenta la misma operación */
  idempotencyKey?: string
}

export type SendEmailResult = { id: string }

/** Error de la capa de envío; los endpoints lo traducen a una respuesta HTTP. */
export class EmailError extends Error {
  constructor(
    message: string,
    public readonly code: 'VALIDATION' | 'PROVIDER',
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'EmailError'
  }
}

/** Subconjunto del cliente de Resend que usamos (facilita los tests). */
export type EmailClient = {
  emails: {
    send: (
      payload: Record<string, unknown>,
      options?: { idempotencyKey?: string },
    ) => Promise<{
      data: { id: string } | null
      error: { message: string; name?: string } | null
    }>
  }
}

export const EMAIL_RE =/^[^\s@]+@[^\s@]+\.[^\s@]+$/
const toList = (v: string | string[]) => (Array.isArray(v) ? v : [v])

function validate(input: SendEmailInput) {
  const recipients = toList(input.to ?? [])
  if (recipients.length === 0 || recipients.length > 50)
    throw new EmailError('Se requieren entre 1 y 50 destinatarios', 'VALIDATION')
  if (!recipients.every((r) => typeof r === 'string' && EMAIL_RE.test(r)))
    throw new EmailError('Destinatario con formato inválido', 'VALIDATION')
  if (!input.subject?.trim())
    throw new EmailError('Falta el asunto', 'VALIDATION')
  if (!input.html && !input.text)
    throw new EmailError('Se requiere html o text', 'VALIDATION')
  return recipients
}

/**
 * Capa única de envío. Los endpoints por caso de uso construyen el contenido
 * y llaman a `sendEmail`; nada más debería hablar con Resend directamente.
 */
export function createEmailService(
  env: Pick<Bindings, 'RESEND_API_KEY' | 'EMAIL_FROM'>,
  client?: EmailClient,
) {
  const resend: EmailClient =
    client ?? (new Resend(env.RESEND_API_KEY) as unknown as EmailClient)

  return {
    async sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
      const to = validate(input)
      const from = input.from ?? env.EMAIL_FROM
      if (!from) throw new EmailError('Falta EMAIL_FROM', 'VALIDATION')

      const { data, error } = await resend.emails.send(
        {
          from,
          to,
          subject: input.subject,
          html: input.html,
          text: input.text,
          replyTo: input.replyTo,
        },
        input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
      )

      if (error || !data) {
        console.error('Resend error:', error)
        throw new EmailError(error?.message ?? 'Error desconocido de Resend', 'PROVIDER', {
          cause: error,
        })
      }
      return { id: data.id }
    },
  }
}
