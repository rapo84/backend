import { describe, it, expect, vi } from 'vitest'
import { createEmailService, EmailError, type EmailClient } from './email'

const env = { RESEND_API_KEY: 're_test', EMAIL_FROM: 'App <no-reply@example.com>' }

const makeClient = (result: Awaited<ReturnType<EmailClient['emails']['send']>>) => {
  const send = vi.fn().mockResolvedValue(result)
  return { client: { emails: { send } } as EmailClient, send }
}

describe('createEmailService.sendEmail', () => {
  it('envía con el remitente por defecto y devuelve el id', async () => {
    const { client, send } = makeClient({ data: { id: 'abc' }, error: null })
    const res = await createEmailService(env, client).sendEmail({
      to: 'a@b.com',
      subject: 'Hola',
      text: 'cuerpo',
    })
    expect(res).toEqual({ id: 'abc' })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: env.EMAIL_FROM, to: ['a@b.com'], subject: 'Hola' }),
      undefined,
    )
  })

  it('permite sobrescribir from y pasa la idempotencyKey', async () => {
    const { client, send } = makeClient({ data: { id: '1' }, error: null })
    await createEmailService(env, client).sendEmail({
      to: ['a@b.com', 'c@d.com'],
      subject: 'x',
      html: '<p>x</p>',
      from: 'Otro <otro@example.com>',
      idempotencyKey: 'k1',
    })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'Otro <otro@example.com>', to: ['a@b.com', 'c@d.com'] }),
      { idempotencyKey: 'k1' },
    )
  })

  it.each([
    ['destinatario inválido', { to: 'nope', subject: 's', text: 't' }],
    ['sin destinatarios', { to: [], subject: 's', text: 't' }],
    ['más de 50 destinatarios', { to: Array(51).fill('a@b.com'), subject: 's', text: 't' }],
    ['sin asunto', { to: 'a@b.com', subject: '  ', text: 't' }],
    ['sin contenido', { to: 'a@b.com', subject: 's' }],
  ])('rechaza %s sin llamar a Resend', async (_n, input) => {
    const { client, send } = makeClient({ data: { id: 'x' }, error: null })
    await expect(createEmailService(env, client).sendEmail(input)).rejects.toMatchObject({
      name: 'EmailError',
      code: 'VALIDATION',
    })
    expect(send).not.toHaveBeenCalled()
  })

  it('falla si no hay remitente', async () => {
    const { client } = makeClient({ data: { id: 'x' }, error: null })
    await expect(
      createEmailService({ RESEND_API_KEY: 'k', EMAIL_FROM: '' }, client).sendEmail({
        to: 'a@b.com',
        subject: 's',
        text: 't',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('convierte un error de Resend en EmailError PROVIDER', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeClient({ data: null, error: { message: 'domain not verified' } })
    const p = createEmailService(env, client).sendEmail({ to: 'a@b.com', subject: 's', text: 't' })
    await expect(p).rejects.toBeInstanceOf(EmailError)
    await expect(p).rejects.toMatchObject({ code: 'PROVIDER', message: 'domain not verified' })
  })

  it('conserva el error original de Resend como cause', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const original = { message: 'domain not verified', name: 'validation_error' }
    const { client } = makeClient({ data: null, error: original })
    const p = createEmailService(env, client).sendEmail({ to: 'a@b.com', subject: 's', text: 't' })
    await expect(p).rejects.toMatchObject({ cause: original })
  })
})
