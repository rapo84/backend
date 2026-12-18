import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createTurnstileService, TurnstileError, TURNSTILE_VERIFY_URL } from './turnstile'

const reply = (data: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(data), { status }))

const makeService = (impl: (...args: unknown[]) => Promise<Response>) => {
  const fetchFn = vi.fn(impl)
  return { service: createTurnstileService(fetchFn as never), fetchFn }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('createTurnstileService.verify', () => {
  it('devuelve success si Cloudflare valida el token', async () => {
    const { service } = makeService(() => reply({ success: true, hostname: 'dominioa.com' }))
    expect(await service.verify({ secret: 's', token: 'tok' })).toEqual({ success: true })
  })

  it('envía secret, response y remoteip a siteverify', async () => {
    const { service, fetchFn } = makeService(() => reply({ success: true }))
    await service.verify({ secret: 'mi-secreto', token: 'mi-token', remoteIp: '1.2.3.4' })
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(TURNSTILE_VERIFY_URL)
    expect(init.method).toBe('POST')
    const body = init.body as URLSearchParams
    expect(body.get('secret')).toBe('mi-secreto')
    expect(body.get('response')).toBe('mi-token')
    expect(body.get('remoteip')).toBe('1.2.3.4')
  })

  it('no envía remoteip si no se conoce', async () => {
    const { service, fetchFn } = makeService(() => reply({ success: true }))
    await service.verify({ secret: 's', token: 't' })
    const body = (fetchFn.mock.calls[0] as [string, RequestInit])[1].body as URLSearchParams
    expect(body.has('remoteip')).toBe(false)
  })

  it('devuelve los códigos de error si el token no es válido', async () => {
    const { service } = makeService(() =>
      reply({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
    )
    expect(await service.verify({ secret: 's', token: 'tok' })).toEqual({
      success: false,
      errorCodes: ['timeout-or-duplicate'],
    })
  })

  it('tolera una respuesta de fallo sin error-codes', async () => {
    const { service } = makeService(() => reply({ success: false }))
    expect(await service.verify({ secret: 's', token: 'tok' })).toEqual({
      success: false,
      errorCodes: [],
    })
  })

  it.each([null, ''])('sin token (%j) falla sin llamar a Cloudflare', async (token) => {
    const { service, fetchFn } = makeService(() => reply({ success: true }))
    const res = await service.verify({ secret: 's', token })
    expect(res).toEqual({ success: false, errorCodes: ['missing-input-response'] })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('con un token de más de 2048 caracteres falla sin llamar a Cloudflare', async () => {
    const { service, fetchFn } = makeService(() => reply({ success: true }))
    const res = await service.verify({ secret: 's', token: 'x'.repeat(2049) })
    expect(res).toEqual({ success: false, errorCodes: ['invalid-input-response'] })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it.each(['invalid-input-secret', 'missing-input-secret'])(
    'lanza TurnstileError CONFIG si la clave del cliente es inválida (%s)',
    async (code) => {
      const { service } = makeService(() => reply({ success: false, 'error-codes': [code] }))
      await expect(service.verify({ secret: 'mala', token: 'tok' })).rejects.toMatchObject({
        name: 'TurnstileError',
        code: 'CONFIG',
      })
    },
  )

  it('lanza TurnstileError PROVIDER si falla la red, conservando la causa', async () => {
    const original = new Error('network down')
    const { service } = makeService(() => Promise.reject(original))
    await expect(service.verify({ secret: 's', token: 'tok' })).rejects.toMatchObject({
      code: 'PROVIDER',
      cause: original,
    })
  })

  it('lanza TurnstileError PROVIDER si Cloudflare responde con un error HTTP', async () => {
    const { service } = makeService(() => reply({ error: 'x' }, 500))
    const p = service.verify({ secret: 's', token: 'tok' })
    await expect(p).rejects.toBeInstanceOf(TurnstileError)
    await expect(p).rejects.toMatchObject({ code: 'PROVIDER' })
  })

  it('no escribe el secreto ni el token en los logs', async () => {
    const { service } = makeService(() => Promise.reject(new Error('boom')))
    await service.verify({ secret: 'SECRETO_UNICO', token: 'TOKEN_UNICO' }).catch(() => {})
    const logged = JSON.stringify((console.error as ReturnType<typeof vi.fn>).mock.calls)
    expect(logged).not.toContain('SECRETO_UNICO')
    expect(logged).not.toContain('TOKEN_UNICO')
  })
})
