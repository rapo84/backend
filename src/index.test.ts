import { describe, it, expect, vi } from 'vitest'
import type { Bindings } from './types'

// La app real usa createClientService (Neon); aquí se sustituye para no tocar la red.
vi.mock('./services/clients', async (importOriginal) => {
  const original = await importOriginal<typeof import('./services/clients')>()
  return {
    ...original,
    createClientService: () => ({
      getClientBySlug: async (slug: string) =>
        slug === 'cliente-a'
          ? {
              slug: 'cliente-a',
              name: 'Cliente A',
              status: 'active',
              owners: ['uno@dominioa.com'],
              origins: ['https://dominioa.com'],
              forms: {
                from: 'Web A <hola@dominioa.com>',
                confirmation: { subject: 'Hola', text: 'Gracias.' },
                turnstileSecret: 'secreto-a',
              },
            }
          : null,
    }),
  }
})

const { default: app } = await import('./index')

const env = {} as Bindings

const preflight = (path: string, origin: string) =>
  app.request(
    path,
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

describe('rutas generales', () => {
  it('GET / responde 200 con un mensaje', async () => {
    const res = await app.request('/', {}, env)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, message: 'Backend funcionando' })
  })

  it('una ruta desconocida responde 404 en JSON', async () => {
    const res = await app.request('/no-existe', {}, env)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Ruta no encontrada' })
  })

  it('el endpoint de prueba /email/test ya no existe', async () => {
    const res = await app.request('/email/test', { method: 'POST' }, env)
    expect(res.status).toBe(404)
  })

  it('no hay CORS global: / no devuelve cabeceras CORS aunque venga con Origin', async () => {
    const res = await app.request('/', { headers: { Origin: 'http://localhost:4321' } }, env)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})

describe('el CORS de /clients/* sale de la base de datos, por cliente', () => {
  it('permite el origen registrado del cliente', async () => {
    const res = await preflight('/clients/cliente-a/forms', 'https://dominioa.com')
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://dominioa.com')
  })

  it('rechaza un origen que no es del cliente', async () => {
    const res = await preflight('/clients/cliente-a/forms', 'http://localhost:4321')
    expect(res.status).toBe(403)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})
