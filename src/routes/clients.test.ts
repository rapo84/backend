import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createClientRoutes } from './clients'
import type { EmailApi } from './forms'
import { ClientError, type ClientConfig } from '../services/clients'
import type { Bindings } from '../types'

const clientA: ClientConfig = {
  slug: 'cliente-a',
  name: 'Cliente A',
  status: 'active',
  owners: ['uno@dominioa.com'],
  origins: ['https://dominioa.com', 'https://www.dominioa.com'],
  forms: {
    from: 'Web A <hola@dominioa.com>',
    confirmation: { subject: 'Hola', text: 'Gracias.' },
    turnstileSecret: 'secreto-a',
  },
}
const clientB: ClientConfig = {
  ...clientA,
  slug: 'cliente-b',
  name: 'Cliente B',
  owners: ['b@dominiob.com'],
  origins: ['https://dominiob.com'],
}

const env = {} as Bindings
const body = JSON.stringify({ email: 'ana@ejemplo.com', Mensaje: 'Hola' })
const json = { 'Content-Type': 'application/json' }

const setup = (getClientBySlug?: (slug: string) => Promise<ClientConfig | null>) => {
  const lookup = vi.fn(
    getClientBySlug ??
      (async (slug: string) => ({ 'cliente-a': clientA, 'cliente-b': clientB })[slug] ?? null),
  )
  const sendEmail = vi.fn().mockResolvedValue({ id: 'x' })
  const app = createClientRoutes({
    clients: () => ({ getClientBySlug: lookup }),
    email: () => ({ sendEmail: sendEmail as unknown as EmailApi['sendEmail'] }),
    turnstile: () => ({ verify: async () => ({ success: true as const }) }),
    rateLimit: () => ({ check: async () => ({ allowed: true as const }) }),
  })
  const preflight = (slug: string, origin: string) =>
    app.request(
      `/${slug}/forms`,
      {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      },
      env,
    )
  const post = (slug: string, headers: Record<string, string>) =>
    app.request(`/${slug}/forms`, { method: 'POST', headers, body }, env)
  return { app, lookup, sendEmail, preflight, post }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('CORS por cliente: petición previa (OPTIONS)', () => {
  it('permite un origen del cliente', async () => {
    const { preflight } = setup()
    const res = await preflight('cliente-a', 'https://dominioa.com')
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://dominioa.com')
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST')
    expect(res.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('content-type')
    expect(res.headers.get('Vary')).toContain('Origin')
  })

  it('permite cualquiera de los varios orígenes del cliente (con y sin www)', async () => {
    const { preflight } = setup()
    const res = await preflight('cliente-a', 'https://www.dominioa.com')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://www.dominioa.com')
  })

  it('rechaza (403, sin cabeceras CORS) el origen de OTRO cliente', async () => {
    const { preflight } = setup()
    const res = await preflight('cliente-a', 'https://dominiob.com')
    expect(res.status).toBe(403)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it.each([
    ['con barra final', 'https://dominioa.com/'],
    ['http en lugar de https', 'http://dominioa.com'],
    ['subdominio no registrado', 'https://app.dominioa.com'],
    ['dominio que lo contiene', 'https://dominioa.com.malo.com'],
    ['mayúsculas', 'https://DominioA.com'],
    ['otro puerto', 'https://dominioa.com:8443'],
  ])('rechaza un origen que no coincide exactamente (%s)', async (_nombre, origin) => {
    const { preflight } = setup()
    const res = await preflight('cliente-a', origin)
    expect(res.status).toBe(403)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('404 sin cabeceras CORS si el cliente no existe', async () => {
    const { preflight } = setup()
    const res = await preflight('no-existe', 'https://dominioa.com')
    expect(res.status).toBe(404)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})

describe('CORS por cliente: petición real (POST)', () => {
  it('desde un origen permitido responde 200 con la cabecera CORS', async () => {
    const { post } = setup()
    const res = await post('cliente-a', { ...json, Origin: 'https://dominioa.com' })
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://dominioa.com')
  })

  it('desde un origen no permitido responde 403 y NO envía nada', async () => {
    const { post, sendEmail } = setup()
    const res = await post('cliente-a', { ...json, Origin: 'https://dominiob.com' })
    expect(res.status).toBe(403)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('sin cabecera Origin (Postman, curl, servidores) pasa y no añade cabecera CORS', async () => {
    const { post } = setup()
    const res = await post('cliente-a', json)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('cada cliente solo acepta sus propios orígenes', async () => {
    const { post } = setup()
    expect((await post('cliente-b', { ...json, Origin: 'https://dominiob.com' })).status).toBe(200)
    expect((await post('cliente-b', { ...json, Origin: 'https://dominioa.com' })).status).toBe(403)
  })

  it('usa la configuración del cliente de la ruta para los destinatarios', async () => {
    const { post, sendEmail } = setup()
    await post('cliente-b', { ...json, Origin: 'https://dominiob.com' })
    expect(sendEmail.mock.calls[0][0].to).toEqual(['b@dominiob.com'])
  })

  it('consulta la base una sola vez por petición', async () => {
    const { post, lookup } = setup()
    await post('cliente-a', { ...json, Origin: 'https://dominioa.com' })
    expect(lookup).toHaveBeenCalledTimes(1)
  })
})

describe('estado del cliente', () => {
  const suspended: ClientConfig = { ...clientA, status: 'suspended' }

  it('un cliente suspendido responde 403 sin cabeceras CORS y sin enviar nada', async () => {
    const { post, sendEmail } = setup(async () => suspended)
    const res = await post('cliente-a', { ...json, Origin: 'https://dominioa.com' })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Cliente no disponible' })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('un cliente suspendido tampoco responde a la petición previa', async () => {
    const { preflight } = setup(async () => suspended)
    const res = await preflight('cliente-a', 'https://dominioa.com')
    expect(res.status).toBe(403)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})

describe('clientes sin formularios', () => {
  const sinForms: ClientConfig = { ...clientA, forms: null }

  it('siguen teniendo CORS por cliente aunque no tengan formularios', async () => {
    const { preflight } = setup(async () => sinForms)
    const res = await preflight('cliente-a', 'https://dominioa.com')
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://dominioa.com')
  })

  it('la ruta de formularios responde 404 para ellos', async () => {
    const { post, sendEmail } = setup(async () => sinForms)
    const res = await post('cliente-a', json)
    expect(res.status).toBe(404)
    expect(sendEmail).not.toHaveBeenCalled()
  })
})

describe('carga del cliente', () => {
  it('404 si el cliente no existe, sin enviar nada', async () => {
    const { post, sendEmail } = setup()
    const res = await post('no-existe', json)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Cliente no encontrado' })
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('503 genérico si falla la base de datos, sin filtrar la causa', async () => {
    const { post, sendEmail } = setup(async () => {
      throw new ClientError('No se pudo consultar la base de datos', 'DATABASE', {
        cause: new Error('password authentication failed'),
      })
    })
    const res = await post('cliente-a', json)
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(text).not.toContain('password')
    expect(text).not.toContain('base de datos')
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('500 genérico si la configuración del cliente es inválida', async () => {
    const { post } = setup(async () => {
      throw new ClientError('sin propietarios', 'INVALID_CONFIG')
    })
    const res = await post('cliente-a', json)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Error interno' })
  })

  it('registra la causa real en los logs cuando falla la carga del cliente', async () => {
    const cause = new Error('password authentication failed')
    const { post } = setup(async () => {
      throw new ClientError('x', 'DATABASE', { cause })
    })
    await post('cliente-a', json)
    expect(console.error).toHaveBeenCalledWith(
      'No se pudo cargar el cliente',
      expect.objectContaining({ slug: 'cliente-a', error: expect.objectContaining({ cause }) }),
    )
  })
})
