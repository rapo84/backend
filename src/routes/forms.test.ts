import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFormRoutes, type FormRoutesDeps } from './forms'
import type { createEmailService } from '../services/email'
import { ClientError, type ClientConfig } from '../services/clients'
import { EmailError } from '../services/email'
import { MAX_BODY_CHARS } from '../services/form-emails'
import type { Bindings } from '../types'

const client: ClientConfig = {
  slug: 'cliente-a',
  from: 'Web A <hola@dominioa.com>',
  owners: ['uno@dominioa.com', 'dos@dominioa.com'],
  origins: ['https://dominioa.com'],
  confirmation: { subject: 'Hemos recibido tu solicitud', text: 'Gracias por escribirnos.' },
}

type EmailApi = Pick<ReturnType<typeof createEmailService>, 'sendEmail'>

const env = {} as Bindings
const valid = { Nombre: 'Ana', email: 'ana@ejemplo.com', Mensaje: 'Hola', _form: 'contacto' }

const setup = (
  opts: {
    client?: ClientConfig | null | Error
    sendEmail?: ReturnType<typeof vi.fn>
  } = {},
) => {
  const getClientBySlug = vi.fn(async () => {
    const c = opts.client === undefined ? client : opts.client
    if (c instanceof Error) throw c
    return c
  })
  const sendEmail = opts.sendEmail ?? vi.fn().mockResolvedValue({ id: 'x' })
  const deps: FormRoutesDeps = {
    clients: () => ({ getClientBySlug }),
    email: () => ({ sendEmail: sendEmail as unknown as EmailApi['sendEmail'] }),
  }
  const app = createFormRoutes(deps)
  const post = (
    body: BodyInit | null,
    headers: Record<string, string> = { 'Content-Type': 'application/json' },
    slug = 'cliente-a',
  ) => app.request(`/${slug}/forms`, { method: 'POST', headers, body }, env)
  return { post, getClientBySlug, sendEmail }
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
    expect(owner).toMatchObject({ to: client.owners, replyTo: 'ana@ejemplo.com', from: client.from })
    expect(confirmation).toMatchObject({
      to: 'ana@ejemplo.com',
      subject: 'Hemos recibido tu solicitud',
    })
  })

  it('busca el cliente por el slug de la ruta', async () => {
    const { post, getClientBySlug } = setup()
    await post(JSON.stringify(valid))
    expect(getClientBySlug).toHaveBeenCalledWith('cliente-a')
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

  it('404 si el cliente no existe, sin enviar nada', async () => {
    const { post, sendEmail } = setup({ client: null })
    const res = await post(JSON.stringify(valid), undefined, 'no-existe')
    expect(res.status).toBe(404)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('503 genérico si falla la base de datos, sin filtrar la causa', async () => {
    const { post, sendEmail } = setup({
      client: new ClientError('No se pudo consultar la base de datos', 'DATABASE', {
        cause: new Error('password authentication failed'),
      }),
    })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(text).not.toContain('password')
    expect(text).not.toContain('base de datos')
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('500 genérico si la configuración del cliente es inválida', async () => {
    const { post } = setup({ client: new ClientError('sin propietarios', 'INVALID_CONFIG') })
    const res = await post(JSON.stringify(valid))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Error interno' })
  })

  it('registra la causa real en los logs cuando falla la carga del cliente', async () => {
    const cause = new Error('password authentication failed')
    const { post } = setup({ client: new ClientError('x', 'DATABASE', { cause }) })
    await post(JSON.stringify(valid))
    expect(console.error).toHaveBeenCalledWith(
      'No se pudo cargar el cliente',
      expect.objectContaining({ slug: 'cliente-a', error: expect.objectContaining({ cause }) }),
    )
  })

  it('415 si el Content-Type no es application/json', async () => {
    const { post, sendEmail } = setup()
    const res = await post(JSON.stringify(valid), { 'Content-Type': 'text/plain' })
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
    const sendEmail = vi.fn().mockRejectedValue(new EmailError('Falta EMAIL_FROM', 'VALIDATION'))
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
