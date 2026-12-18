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

const env = {
  ALLOWED_ORIGINS: 'http://localhost:4321,http://localhost:5173',
} as Bindings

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

describe('CORS global (ALLOWED_ORIGINS) en rutas que no son de clientes', () => {
  it('permite un origen de ALLOWED_ORIGINS', async () => {
    const res = await app.request('/', { headers: { Origin: 'http://localhost:4321' } }, env)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:4321')
  })

  it('no permite un origen que no está en ALLOWED_ORIGINS', async () => {
    const res = await app.request('/', { headers: { Origin: 'https://dominioa.com' } }, env)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})

describe('/clients/* no depende de ALLOWED_ORIGINS', () => {
  it('permite el origen de un cliente aunque NO esté en ALLOWED_ORIGINS', async () => {
    const res = await preflight('/clients/cliente-a/forms', 'https://dominioa.com')
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://dominioa.com')
  })

  it('rechaza un origen de ALLOWED_ORIGINS si no es del cliente', async () => {
    const res = await preflight('/clients/cliente-a/forms', 'http://localhost:4321')
    expect(res.status).toBe(403)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})
