import { neon } from '@neondatabase/serverless'
import type { Bindings } from '../types'
import { EMAIL_RE } from './email'

/** Máximo de propietarios por cliente (lo que admite Resend por correo). */
export const MAX_OWNERS = 50

/** Formato permitido de un slug: minúsculas, números y guiones. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_SLUG_LENGTH = 50

export type ClientStatus = 'active' | 'suspended'

/** Ajustes de la funcionalidad "formularios". Solo existen si el cliente la tiene habilitada. */
export type FormSettings = {
  /** Remitente, de un dominio verificado en Resend */
  from: string
  confirmation: { subject: string; text: string }
  /** Clave secreta del widget de Turnstile de este cliente (un widget por cliente) */
  turnstileSecret: string
}

/**
 * Lo que el Worker necesita saber de un cliente en tiempo de ejecución.
 * Los datos administrativos (teléfono, etc.) NO se cargan: el Worker solo lee
 * lo mínimo que usa.
 */
export type ClientConfig = {
  slug: string
  name: string
  status: ClientStatus
  /** Contactos del cliente (1 a MAX_OWNERS); también reciben los correos de los formularios */
  owners: string[]
  /** Webs desde las que se puede llamar (CORS), sin barra final */
  origins: string[]
  /** null si el cliente no tiene la funcionalidad de formularios habilitada */
  forms: FormSettings | null
}

/** Error de la capa de clientes; los endpoints lo traducen a una respuesta HTTP. */
export class ClientError extends Error {
  constructor(
    message: string,
    public readonly code: 'DATABASE' | 'INVALID_CONFIG',
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'ClientError'
  }
}

/** Subconjunto del cliente SQL de Neon que usamos (facilita los tests). */
export type SqlClient = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Record<string, unknown>[]>

type Row = {
  slug: string
  name: string
  status: string
  from_address: string | null
  confirmation_subject: string | null
  confirmation_text: string | null
  turnstile_secret: string | null
  owners: string[]
  origins: string[]
}

const blank = (v: string | null | undefined) => v === null || v === undefined || !v.trim()

function toForms(row: Row): FormSettings | null {
  const fields = [row.from_address, row.confirmation_subject, row.confirmation_text, row.turnstile_secret]
  // Sin fila en client_form_settings (left join): formularios no habilitados.
  if (fields.every((f) => f === null)) return null
  // Con fila, todos los campos son obligatorios (también la clave de Turnstile).
  if (fields.some(blank))
    throw new ClientError(
      `El cliente "${row.slug}" tiene ajustes de formulario incompletos (¿falta la clave de Turnstile?)`,
      'INVALID_CONFIG',
    )
  return {
    from: row.from_address as string,
    confirmation: {
      subject: row.confirmation_subject as string,
      text: row.confirmation_text as string,
    },
    turnstileSecret: row.turnstile_secret as string,
  }
}

function toConfig(row: Row): ClientConfig {
  const owners = row.owners ?? []
  if (owners.length < 1 || owners.length > MAX_OWNERS)
    throw new ClientError(
      `El cliente "${row.slug}" debe tener entre 1 y ${MAX_OWNERS} propietarios`,
      'INVALID_CONFIG',
    )
  const bad = owners.find((o) => !EMAIL_RE.test(o))
  if (bad !== undefined)
    throw new ClientError(
      `El cliente "${row.slug}" tiene un propietario con formato de correo inválido`,
      'INVALID_CONFIG',
    )
  if (row.status !== 'active' && row.status !== 'suspended')
    throw new ClientError(`El cliente "${row.slug}" tiene un estado desconocido`, 'INVALID_CONFIG')

  return {
    slug: row.slug,
    name: row.name,
    status: row.status,
    owners,
    origins: row.origins ?? [],
    forms: toForms(row),
  }
}

/**
 * Capa única de acceso a la configuración de clientes (Neon).
 * Devuelve null si el slug no existe; lanza ClientError si la base falla o la
 * configuración del cliente es inválida.
 */
export function createClientService(
  env: Pick<Bindings, 'DATABASE_URL'>,
  sqlClient?: SqlClient,
) {
  const sql: SqlClient = sqlClient ?? (neon(env.DATABASE_URL) as unknown as SqlClient)

  return {
    async getClientBySlug(slug: string): Promise<ClientConfig | null> {
      // Un slug con formato inválido no puede existir: evita consultar la base.
      if (typeof slug !== 'string' || slug.length > MAX_SLUG_LENGTH || !SLUG_RE.test(slug))
        return null

      let rows: Record<string, unknown>[]
      try {
        rows = await sql`
          select
            c.slug,
            c.name,
            c.status,
            fs.from_address,
            fs.confirmation_subject,
            fs.confirmation_text,
            fs.turnstile_secret,
            coalesce(
              (select array_agg(o.email order by o.email)
                 from client_owners o where o.client_id = c.id),
              '{}'
            ) as owners,
            coalesce(
              (select array_agg(g.origin order by g.origin)
                 from client_origins g where g.client_id = c.id),
              '{}'
            ) as origins
          from clients c
          left join client_form_settings fs on fs.client_id = c.id
          where c.slug = ${slug}
        `
      } catch (e) {
        console.error('Neon error:', e)
        throw new ClientError('No se pudo consultar la base de datos', 'DATABASE', {
          cause: e,
        })
      }

      if (rows.length === 0) return null
      return toConfig(rows[0] as Row)
    },
  }
}
