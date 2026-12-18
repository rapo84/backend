import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createClientRoutes } from './clients'
import type { EmailApi, RateLimitApi, TurnstileApi } from './forms'
import type { ClientConfig } from '../services/clients'
import { EmailError } from '../services/email'
import { TurnstileError } from '../services/turnstile'
import { MAX_BODY_CHARS } from '../services/form-emails'
import type { Bindings } from '../types'

const client: ClientConfig = {
  slug: 'cliente-a',
  name: 'Cliente A',
  status: 'active',
  owners: ['uno@dominioa.com', 'dos@dominioa.com'],
  origins: ['https://dominioa.com'],
  forms: {
    from: 'Web A <hola@dominioa.com>',
    confirmation: { subject: 'Hemos recibido tu solicitud', text: 'Gracias por escribirnos.' },
    turnstileSecret: 'secreto-turnstile-de-a',
  },
}

const env = {} as Bindings
const valid = {
  Nombre: 'Ana',
  email: 'ana@ejemplo.com',
  Mensaje: 'Hola',
  _form: 'contacto',
  'cf-turnstile-response': 'token-valido',
}

const setup = (
  opts: {
    sendEmail?: ReturnType<typeof vi.fn>
    verify?: ReturnType<typeof vi.fn>
    check?: ReturnType<typeof vi.fn>
    client?: ClientConfig
  } = {},
) => {
  const current = opts.client ?? client
  const getClientBySlug = vi.fn(async (slug: string) => (slug === current.slug ? current : null))
  const sendEmail = opts.sendEmail ?? vi.fn().mockResolvedValue({ id: 'x' })
  const verify = opts.verify ?? vi.fn().mockResolvedValue({ success: true })
  const check = opts.check ?? vi.fn().mockResolvedValue({ allowed: true })
  const app = createClientRoutes({
    clients: () => ({ getClientBySlug }),
    email: () => ({ sendEmail: sendEmail as unknown as EmailApi['sendEmail'] }),
    turnstile: () => ({ verify: verify as unknown as TurnstileApi['verify'] }),
    rateLimit: () => ({ check: check as unknown as RateLimitApi['check'] }),
  })
  // Sin cabecera Origin (como Postman o curl): el CORS se prueba en clients.test.ts
  const post = (
    body: BodyInit | null,
    headers: Record<string, string> = { 'Content-Type': 'application/json' },
  ) => app.request('/cliente-a/forms', { method: 'POST', headers, body }, env)
  return { post, getClientBySlug, sendEmail, verify, check }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /:slug/forms', () => {
  it('envía el correo al propietario y la confirmación al usuario, y responde 200', async () => {
    const { post, sendEmail } = setup()
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(sendEmail).toHaveBeenCalledTimes(2)
    const [owner] = sendEmail.mock.calls[0]
    const [confirmation] = sendEmail.mock.calls[1]
    expect(owner).toMatchObject({
      to: client.owners,
      replyTo: 'ana@ejemplo.com',
      from: client.forms?.from,
    })
    expect(confirmation).toMatchObject({
      to: 'ana@ejemplo.com',
      subject: 'Hemos recibido tu solicitud',
    })
  })

  it('el correo al propietario se envía antes que la confirmación', async () => {
    const { post, sendEmail } = setup()
    await post(JSON.stringify(valid))
    expect(sendEmail.mock.calls[0][0].to).toEqual(client.owners)
    expect(sendEmail.mock.calls[1][0].to).toBe('ana@ejemplo.com')
  })

  it('los destinatarios salen de la configuración, no del cuerpo', async () => {
    const { post, sendEmail } = setup()
    await post(
      JSON.stringify({ ...valid, to: 'atacante@malo.com', owners: 'atacante@malo.com' }),
    )
    const [owner] = sendEmail.mock.calls[0]
    expect(owner.to).toEqual(client.owners)
    expect(owner.to).not.toContain('atacante@malo.com')
  })

  it('415 si el Content-Type no es application/json', async () => {
    const { post, sendEmail } = setup()
    const res = await post(JSON.stringify(valid), { 'Content-Type': 'text/plain' })
    expect(res.status).toBe(415)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('415 si es un formulario nativo (urlencoded)', async () => {
    const { post, sendEmail } = setup()
    const res = await post('email=ana%40ejemplo.com', {
      'Content-Type': 'application/x-www-form-urlencoded',
    })
    expect(res.status).toBe(415)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('415 si no hay Content-Type', async () => {
    const { post } = setup()
    const res = await post(new Uint8Array(new TextEncoder().encode(JSON.stringify(valid))), {})
    expect(res.status).toBe(415)
  })

  it('acepta application/json con charset', async () => {
    const { post } = setup()
    const res = await post(JSON.stringify(valid), {
      'Content-Type': 'application/json; charset=utf-8',
    })
    expect(res.status).toBe(200)
  })

  it('400 si el JSON no es válido', async () => {
    const { post, sendEmail } = setup()
    const res = await post('{no es json')
    expect(res.status).toBe(400)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('400 con el motivo si falta el email', async () => {
    const { post, sendEmail } = setup()
    const res = await post(JSON.stringify({ Nombre: 'Ana' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Falta el campo "email"' })
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('413 si el cuerpo supera el tope, sin enviar nada', async () => {
    const { post, sendEmail } = setup()
    const res = await post(
      JSON.stringify({ email: 'a@b.com', Mensaje: 'x'.repeat(MAX_BODY_CHARS * 4 + 10) }),
    )
    expect(res.status).toBe(413)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('502 genérico si falla el envío al propietario, y no envía la confirmación', async () => {
    const sendEmail = vi
      .fn()
      .mockRejectedValue(
        new EmailError('domain not verified', 'PROVIDER', { cause: { name: 'validation_error' } }),
      )
    const { post } = setup({ sendEmail })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(502)
    expect(await res.text()).not.toContain('domain not verified')
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it('500 si el envío al propietario falla por un error que no es del proveedor', async () => {
    const sendEmail = vi.fn().mockRejectedValue(new EmailError('Falta el remitente', 'VALIDATION'))
    const { post } = setup({ sendEmail })
    expect((await post(JSON.stringify(valid))).status).toBe(500)
  })

  it('si falla la confirmación, responde 200 igualmente y lo registra', async () => {
    const sendEmail = vi
      .fn()
      .mockResolvedValueOnce({ id: 'owner' })
      .mockRejectedValueOnce(new EmailError('rebote', 'PROVIDER'))
    const { post } = setup({ sendEmail })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(console.error).toHaveBeenCalledWith(
      'No se pudo enviar la confirmación al usuario',
      expect.objectContaining({ slug: 'cliente-a' }),
    )
  })

  it('no escribe en los logs el contenido del mensaje del usuario', async () => {
    const sendEmail = vi.fn().mockRejectedValue(new EmailError('x', 'PROVIDER'))
    const { post } = setup({ sendEmail })
    await post(JSON.stringify({ ...valid, Mensaje: 'TEXTO_PRIVADO_UNICO' }))
    const logged = JSON.stringify((console.error as ReturnType<typeof vi.fn>).mock.calls)
    expect(logged).not.toContain('TEXTO_PRIVADO_UNICO')
    expect(logged).not.toContain('ana@ejemplo.com')
  })
})

describe('clientes sin formularios habilitados', () => {
  it('404 con un mensaje claro y sin enviar nada ni verificar Turnstile', async () => {
    const { post, sendEmail, verify } = setup({ client: { ...client, forms: null } })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Formulario no habilitado para este cliente' })
    expect(sendEmail).not.toHaveBeenCalled()
    expect(verify).not.toHaveBeenCalled()
  })
})

describe('límite de envíos', () => {
  it('comprueba el límite con el slug del cliente y la IP del visitante', async () => {
    const { post, check } = setup()
    await post(JSON.stringify(valid), {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.7',
    })
    expect(check).toHaveBeenCalledWith({ slug: 'cliente-a', ip: '203.0.113.7' })
  })

  it('429 con code RATE_LIMITED y Retry-After si se supera, sin Turnstile ni correos', async () => {
    const check = vi.fn().mockResolvedValue({ allowed: false, scope: 'ip' })
    const { post, verify, sendEmail } = setup({ check })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ code: 'RATE_LIMITED' })
    expect(res.headers.get('Retry-After')).toBe('60')
    expect(verify).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('429 también si el que se supera es el límite del cliente', async () => {
    const check = vi.fn().mockResolvedValue({ allowed: false, scope: 'client' })
    const { post } = setup({ check })
    expect((await post(JSON.stringify(valid))).status).toBe(429)
  })

  it('va DESPUÉS de validar: un formulario inválido (400) no gasta el límite', async () => {
    const { post, check } = setup()
    const res = await post(JSON.stringify({ Nombre: 'Ana', 'cf-turnstile-response': 'tok' }))
    expect(res.status).toBe(400)
    expect(check).not.toHaveBeenCalled()
  })

  it('va ANTES de Turnstile: se comprueba el límite antes de verificar el token', async () => {
    const order: string[] = []
    const check = vi.fn(async () => (order.push('limite'), { allowed: true }))
    const verify = vi.fn(async () => (order.push('turnstile'), { success: true }))
    const { post } = setup({ check, verify })
    await post(JSON.stringify(valid))
    expect(order).toEqual(['limite', 'turnstile'])
  })

  it('un cliente sin formularios responde 404 sin gastar el límite', async () => {
    const { post, check } = setup({ client: { ...client, forms: null } })
    await post(JSON.stringify(valid))
    expect(check).not.toHaveBeenCalled()
  })
})

describe('Turnstile', () => {
  it('verifica con la clave secreta del cliente, el token y la IP', async () => {
    const { post, verify } = setup()
    await app_post_with_ip(post, valid)
    expect(verify).toHaveBeenCalledWith({
      secret: 'secreto-turnstile-de-a',
      token: 'token-valido',
      remoteIp: '203.0.113.7',
    })
  })

  it('403 con code TURNSTILE_FAILED si la verificación falla, sin enviar nada', async () => {
    const verify = vi.fn().mockResolvedValue({ success: false, errorCodes: ['timeout-or-duplicate'] })
    const { post, sendEmail } = setup({ verify })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'TURNSTILE_FAILED' })
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('403 si no se envía token (el servicio devuelve fallo)', async () => {
    const verify = vi.fn().mockResolvedValue({ success: false, errorCodes: ['missing-input-response'] })
    const { post, sendEmail } = setup({ verify })
    const { 'cf-turnstile-response': _omit, ...sinToken } = valid
    const res = await post(JSON.stringify(sinToken))
    expect(res.status).toBe(403)
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({ token: null }))
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('no gasta el token si el formulario es inválido (400 antes de verificar)', async () => {
    const { post, verify, sendEmail } = setup()
    const res = await post(JSON.stringify({ Nombre: 'Ana', 'cf-turnstile-response': 'tok' }))
    expect(res.status).toBe(400)
    expect(verify).not.toHaveBeenCalled()
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('503 genérico si no se puede contactar con Turnstile, sin enviar nada', async () => {
    const verify = vi
      .fn()
      .mockRejectedValue(new TurnstileError('No se pudo contactar con Turnstile', 'PROVIDER'))
    const { post, sendEmail } = setup({ verify })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(503)
    expect(await res.text()).not.toContain('Turnstile')
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('500 genérico si la clave del cliente es inválida, y se registra', async () => {
    const verify = vi
      .fn()
      .mockRejectedValue(new TurnstileError('clave inválida', 'CONFIG', { cause: ['invalid-input-secret'] }))
    const { post, sendEmail } = setup({ verify })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Error interno' })
    expect(sendEmail).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(
      'No se pudo verificar Turnstile',
      expect.objectContaining({ slug: 'cliente-a' }),
    )
  })

  it('el token y la clave secreta no aparecen en los correos ni en los logs', async () => {
    const verify = vi.fn().mockRejectedValue(new TurnstileError('x', 'CONFIG'))
    const { post } = setup({ verify })
    await post(JSON.stringify({ ...valid, 'cf-turnstile-response': 'TOKEN_UNICO' }))
    const logged = JSON.stringify((console.error as ReturnType<typeof vi.fn>).mock.calls)
    expect(logged).not.toContain('TOKEN_UNICO')
    expect(logged).not.toContain('secreto-turnstile-de-a')

    const ok = setup()
    await ok.post(JSON.stringify({ ...valid, 'cf-turnstile-response': 'TOKEN_UNICO' }))
    expect(JSON.stringify(ok.sendEmail.mock.calls)).not.toContain('TOKEN_UNICO')
    expect(JSON.stringify(ok.sendEmail.mock.calls)).not.toContain('secreto-turnstile-de-a')
  })
})

// POST con la cabecera que Cloudflare añade con la IP del visitante
async function app_post_with_ip(
  post: (body: BodyInit | null, headers?: Record<string, string>) => Response | Promise<Response>,
  body: unknown,
) {
  return post(JSON.stringify(body), {
    'Content-Type': 'application/json',
    'CF-Connecting-IP': '203.0.113.7',
  })
}
