import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFormRateLimiter } from './rate-limit'

const limiter = (success: boolean | Error = true) => ({
  limit: vi.fn(async () => {
    if (success instanceof Error) throw success
    return { success }
  }),
})

const make = (ip: boolean | Error = true, client: boolean | Error = true) => {
  const FORM_LIMIT_IP = limiter(ip)
  const FORM_LIMIT_CLIENT = limiter(client)
  return {
    FORM_LIMIT_IP,
    FORM_LIMIT_CLIENT,
    service: createFormRateLimiter({
      FORM_LIMIT_IP: FORM_LIMIT_IP as unknown as RateLimit,
      FORM_LIMIT_CLIENT: FORM_LIMIT_CLIENT as unknown as RateLimit,
    }),
  }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('createFormRateLimiter.check', () => {
  it('permite si ninguno de los dos límites se ha superado', async () => {
    const { service } = make()
    expect(await service.check({ slug: 'cliente-a', ip: '1.2.3.4' })).toEqual({ allowed: true })
  })

  it('la clave de visitante incluye el cliente y la IP; la de cliente solo el slug', async () => {
    const { service, FORM_LIMIT_IP, FORM_LIMIT_CLIENT } = make()
    await service.check({ slug: 'cliente-a', ip: '1.2.3.4' })
    expect(FORM_LIMIT_IP.limit).toHaveBeenCalledWith({ key: 'cliente-a:1.2.3.4' })
    expect(FORM_LIMIT_CLIENT.limit).toHaveBeenCalledWith({ key: 'cliente-a' })
  })

  it('la misma IP en dos clientes distintos no comparte el límite de visitante', async () => {
    const { service, FORM_LIMIT_IP } = make()
    await service.check({ slug: 'cliente-a', ip: '1.2.3.4' })
    await service.check({ slug: 'cliente-b', ip: '1.2.3.4' })
    const keys = FORM_LIMIT_IP.limit.mock.calls.map((c: unknown[]) => (c[0] as { key: string }).key)
    expect(keys).toEqual(['cliente-a:1.2.3.4', 'cliente-b:1.2.3.4'])
  })

  it('rechaza con scope "ip" si se supera el límite de visitante, sin gastar el del cliente', async () => {
    const { service, FORM_LIMIT_CLIENT } = make(false, true)
    expect(await service.check({ slug: 'cliente-a', ip: '1.2.3.4' })).toEqual({
      allowed: false,
      scope: 'ip',
    })
    expect(FORM_LIMIT_CLIENT.limit).not.toHaveBeenCalled()
  })

  it('rechaza con scope "client" si se supera el límite del cliente', async () => {
    const { service } = make(true, false)
    expect(await service.check({ slug: 'cliente-a', ip: '1.2.3.4' })).toEqual({
      allowed: false,
      scope: 'client',
    })
  })

  it('sin IP conocida usa el cubo "unknown"', async () => {
    const { service, FORM_LIMIT_IP } = make()
    await service.check({ slug: 'cliente-a' })
    expect(FORM_LIMIT_IP.limit).toHaveBeenCalledWith({ key: 'cliente-a:unknown' })
  })

  it('si el limitador falla, deja pasar la petición y lo registra', async () => {
    const { service } = make(new Error('binding roto'))
    expect(await service.check({ slug: 'cliente-a', ip: '1.2.3.4' })).toEqual({ allowed: true })
    expect(console.error).toHaveBeenCalledWith(
      'El limitador de envíos falló; se permite la petición',
      expect.objectContaining({ slug: 'cliente-a' }),
    )
  })

  it('si el binding no está configurado, deja pasar y lo registra', async () => {
    const service = createFormRateLimiter({} as never)
    expect(await service.check({ slug: 'cliente-a', ip: '1.2.3.4' })).toEqual({ allowed: true })
    expect(console.error).toHaveBeenCalled()
  })
})
