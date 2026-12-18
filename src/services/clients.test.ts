import { describe, it, expect, vi } from 'vitest'
import {
  createClientService,
  ClientError,
  MAX_OWNERS,
  type SqlClient,
} from './clients'

const env = { DATABASE_URL: 'postgresql://test' }

const baseRow = {
  slug: 'cliente-a',
  from_address: 'Web A <hola@dominioa.com>',
  confirmation_subject: 'Hemos recibido tu solicitud',
  confirmation_text: 'Gracias por escribirnos.',
  owners: ['contacto@dominioa.com'],
  origins: ['https://dominioa.com', 'https://www.dominioa.com'],
}

const makeSql = (rows: Record<string, unknown>[]) => {
  const sql = vi.fn().mockResolvedValue(rows)
  return { sql: sql as unknown as SqlClient, mock: sql }
}

const getCode = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return e instanceof ClientError ? e.code : 'OTRO'
  }
  return 'SIN_ERROR'
}

describe('createClientService.getClientBySlug', () => {
  it('devuelve la configuración del cliente con propietarios y orígenes', async () => {
    const { sql } = makeSql([baseRow])
    const res = await createClientService(env, sql).getClientBySlug('cliente-a')
    expect(res).toEqual({
      slug: 'cliente-a',
      from: 'Web A <hola@dominioa.com>',
      owners: ['contacto@dominioa.com'],
      origins: ['https://dominioa.com', 'https://www.dominioa.com'],
      confirmation: {
        subject: 'Hemos recibido tu solicitud',
        text: 'Gracias por escribirnos.',
      },
    })
  })

  it('pasa el slug como parámetro, no concatenado en la consulta', async () => {
    const { sql, mock } = makeSql([baseRow])
    await createClientService(env, sql).getClientBySlug('cliente-a')
    const [strings, ...values] = mock.mock.calls[0]
    expect(values).toEqual(['cliente-a'])
    expect(strings.join('')).not.toContain('cliente-a')
  })

  it('devuelve null si el cliente no existe', async () => {
    const { sql } = makeSql([])
    expect(await createClientService(env, sql).getClientBySlug('no-existe')).toBeNull()
  })

  it.each(['', 'Cliente-A', 'cliente a', 'a;drop table clients', '-abc', 'abc-', 'a'.repeat(51)])(
    'devuelve null sin consultar la base si el slug es inválido (%j)',
    async (slug) => {
      const { sql, mock } = makeSql([baseRow])
      expect(await createClientService(env, sql).getClientBySlug(slug)).toBeNull()
      expect(mock).not.toHaveBeenCalled()
    },
  )

  it('acepta un cliente sin orígenes (devuelve lista vacía)', async () => {
    const { sql } = makeSql([{ ...baseRow, origins: [] }])
    const res = await createClientService(env, sql).getClientBySlug('cliente-a')
    expect(res?.origins).toEqual([])
  })

  it('acepta exactamente MAX_OWNERS propietarios', async () => {
    const owners = Array.from({ length: MAX_OWNERS }, (_, i) => `o${i}@ejemplo.com`)
    const { sql } = makeSql([{ ...baseRow, owners }])
    const res = await createClientService(env, sql).getClientBySlug('cliente-a')
    expect(res?.owners).toHaveLength(MAX_OWNERS)
  })

  it('rechaza un cliente sin propietarios', async () => {
    const { sql } = makeSql([{ ...baseRow, owners: [] }])
    expect(await getCode(createClientService(env, sql).getClientBySlug('cliente-a'))).toBe(
      'INVALID_CONFIG',
    )
  })

  it('rechaza un cliente con más de MAX_OWNERS propietarios', async () => {
    const owners = Array.from({ length: MAX_OWNERS + 1 }, (_, i) => `o${i}@ejemplo.com`)
    const { sql } = makeSql([{ ...baseRow, owners }])
    expect(await getCode(createClientService(env, sql).getClientBySlug('cliente-a'))).toBe(
      'INVALID_CONFIG',
    )
  })

  it('rechaza un propietario con correo inválido', async () => {
    const { sql } = makeSql([{ ...baseRow, owners: ['correo-roto'] }])
    expect(await getCode(createClientService(env, sql).getClientBySlug('cliente-a'))).toBe(
      'INVALID_CONFIG',
    )
  })

  it('conserva el error original de la base de datos como cause', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const original = new Error('password authentication failed')
    const sql = vi.fn().mockRejectedValue(original) as unknown as SqlClient
    await expect(createClientService(env, sql).getClientBySlug('cliente-a')).rejects.toMatchObject({
      code: 'DATABASE',
      cause: original,
    })
  })

  it('convierte un fallo de la base de datos en ClientError DATABASE', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sql = vi.fn().mockRejectedValue(new Error('conexión caída')) as unknown as SqlClient
    expect(await getCode(createClientService(env, sql).getClientBySlug('cliente-a'))).toBe(
      'DATABASE',
    )
  })
})
