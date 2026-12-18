import { neon } from '@neondatabase/serverless'
import type { Bindings } from '../types'
import { EMAIL_RE } from './email'

/** Máximo de propietarios por cliente (lo que admite Resend por correo). */
export const MAX_OWNERS = 50

/** Formato permitido de un slug: minúsculas, números y guiones. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_SLUG_LENGTH = 50

export type ClientConfig = {
  slug: string
  /** Remitente, de un dominio verificado en Resend */
  from: string
  /** Propietarios que reciben el correo del formulario (1 a MAX_OWNERS) */
  owners: string[]
  /** Webs desde las que se puede llamar (CORS), sin barra final */
  origins: string[]
  confirmation: { subject: string; text: string }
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
  from_address: string
  confirmation_subject: string
  confirmation_text: string
  owners: string[]
  origins: string[]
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
  return {
    slug: row.slug,
    from: row.from_address,
    owners,
    origins: row.origins ?? [],
    confirmation: {
      subject: row.confirmation_subject,
      text: row.confirmation_text,
    },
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
            c.from_address,
            c.confirmation_subject,
            c.confirmation_text,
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
