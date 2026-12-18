import type { ClientConfig, FormSettings } from './clients'
import { EMAIL_RE, type SendEmailInput } from './email'

/**
 * Validación del cuerpo de un formulario y construcción de los dos correos
 * (propietario y confirmación). Es código puro: sin red ni base de datos.
 * El contrato con la web del cliente está en docs/guias-frontend/formularios.md.
 */

// Límites duros (provisionales, ver docs/plan-formularios-email.md)
export const MAX_FIELDS = 30
export const MAX_KEY_LENGTH = 50
export const MAX_VALUE_LENGTH = 5000
export const MAX_BODY_CHARS = 50_000
export const MAX_FORM_NAME_LENGTH = 50

/** Claves reservadas que no se muestran como datos (además de las que empiezan por `_`). */
const RESERVED_KEYS = new Set(['cf-turnstile-response'])
const FORM_NAME_RE = /^[\p{L}\p{N} _-]+$/u

/** Error de validación del cuerpo del formulario; el endpoint lo traduce a 400. */
export class FormError extends Error {
  readonly code = 'VALIDATION' as const
  constructor(message: string) {
    super(message)
    this.name = 'FormError'
  }
}

export type FormField = { label: string; value: string }

export type ParsedForm = {
  email: string
  /** Nombre del formulario (`_form`) ya saneado, o null si falta o no es válido */
  formName: string | null
  /** Campos visibles, en el orden en que llegaron, sin vacíos ni reservados */
  fields: FormField[]
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Escapa y conserva los saltos de línea. */
const toHtml = (s: string) => escapeHtml(s).replace(/\r\n|\r|\n/g, '<br>')

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()

function sanitizeFormName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  if (!name || name.length > MAX_FORM_NAME_LENGTH || !FORM_NAME_RE.test(name)) return null
  return name
}

function valueToText(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') return raw
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  if (typeof raw === 'boolean') return String(raw)
  throw new FormError('Los valores de los campos deben ser texto')
}

/** Valida el cuerpo recibido y lo convierte en un formulario listo para usar. */
export function parseFormBody(body: unknown): ParsedForm {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new FormError('El cuerpo debe ser un objeto JSON con los campos del formulario')

  const entries = Object.entries(body as Record<string, unknown>)
  if (entries.length > MAX_FIELDS)
    throw new FormError(`Demasiados campos (máximo ${MAX_FIELDS})`)
  if (JSON.stringify(body).length > MAX_BODY_CHARS)
    throw new FormError('El formulario es demasiado grande')

  let formName: string | null = null
  const fields: FormField[] = []

  for (const [rawKey, raw] of entries) {
    const key = rawKey.trim()
    if (!key) throw new FormError('Hay un campo sin nombre')
    if (key.length > MAX_KEY_LENGTH)
      throw new FormError(`El nombre de un campo supera los ${MAX_KEY_LENGTH} caracteres`)

    if (key.startsWith('_') || RESERVED_KEYS.has(key)) {
      if (key === '_form') formName = sanitizeFormName(raw)
      continue
    }

    if (key === 'email' && typeof raw !== 'string')
      throw new FormError('El campo "email" debe ser texto')

    const text = valueToText(raw)
    if (text === null) continue
    if (text.length > MAX_VALUE_LENGTH)
      throw new FormError(`Un campo supera los ${MAX_VALUE_LENGTH} caracteres`)

    const value = text.trim()
    if (value) fields.push({ label: key, value })
  }

  const email = fields.find((f) => f.label === 'email')?.value
  if (!email) throw new FormError('Falta el campo "email"')
  if (!EMAIL_RE.test(email)) throw new FormError('El campo "email" no es un correo válido')

  return { email, formName, fields }
}

/** Correo para los propietarios con todos los datos del formulario. */
export function buildOwnerEmail(
  client: Pick<ClientConfig, 'slug' | 'owners'>,
  forms: FormSettings,
  form: ParsedForm,
): SendEmailInput {
  const subject = form.formName
    ? `Nuevo mensaje (${form.formName}) - ${client.slug}`
    : `Nuevo mensaje de formulario - ${client.slug}`

  const intro = form.formName
    ? `Nuevo mensaje del formulario "${form.formName}" de ${client.slug}`
    : `Nuevo mensaje de formulario de ${client.slug}`

  const text =
    `${intro}\n\n` + form.fields.map((f) => `${f.label}: ${f.value}`).join('\n') + '\n'

  const rows = form.fields
    .map(
      (f) =>
        `<tr><th align="left" valign="top" style="padding:4px 12px 4px 0">${toHtml(f.label)}</th>` +
        `<td style="padding:4px 0">${toHtml(f.value)}</td></tr>`,
    )
    .join('')
  const html =
    `<h2>${escapeHtml(intro)}</h2>` +
    `<table cellpadding="0" cellspacing="0">${rows}</table>`

  return {
    from: forms.from,
    to: client.owners,
    replyTo: form.email,
    subject,
    text,
    html,
  }
}

/** Correo de confirmación para quien rellenó el formulario (sin texto libre suyo). */
export function buildConfirmationEmail(forms: FormSettings, form: ParsedForm): SendEmailInput {
  const { subject, text } = forms.confirmation
  const html = text
    .split(/\n{2,}/)
    .map((p) => `<p>${toHtml(p)}</p>`)
    .join('')

  return {
    from: forms.from,
    to: form.email,
    subject: oneLine(subject),
    text,
    html,
  }
}

/** Token de Turnstile del cuerpo (`cf-turnstile-response`), o null si falta o no es texto. */
export function getTurnstileToken(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const token = (body as Record<string, unknown>)['cf-turnstile-response']
  return typeof token === 'string' && token.trim() ? token.trim() : null
}

/** Valida el cuerpo y construye los dos correos. Lanza FormError si no es válido. */
export function buildFormEmails(
  client: Pick<ClientConfig, 'slug' | 'owners'>,
  forms: FormSettings,
  body: unknown,
) {
  const form = parseFormBody(body)
  return {
    form,
    owner: buildOwnerEmail(client, forms, form),
    confirmation: buildConfirmationEmail(forms, form),
  }
}
