import { describe, it, expect, vi } from 'vitest'
import { createEmailService, EmailError, type EmailClient } from './email'

const env = { RESEND_API_KEY: 're_test' }
const FROM = 'App <no-reply@example.com>'

const makeClient = (result: Awaited<ReturnType<EmailClient['emails']['send']>>) => {
  const send = vi.fn().mockResolvedValue(result)
  return { client: { emails: { send } } as EmailClient, send }
}

describe('createEmailService.sendEmail', () => {
  it('envía con el remitente indicado y devuelve el id', async () => {
    const { client, send } = makeClient({ data: { id: 'abc' }, error: null })
    const res = await createEmailService(env, client).sendEmail({
      from: FROM,
      to: 'a@b.com',
      subject: 'Hola',
      text: 'cuerpo',
    })
    expect(res).toEqual({ id: 'abc' })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: FROM, to: ['a@b.com'], subject: 'Hola' }),
      undefined,
    )
  })

  it('usa el remitente de cada llamada y pasa la idempotencyKey', async () => {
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
    ['destinatario inválido', { from: FROM, to: 'nope', subject: 's', text: 't' }],
    ['sin destinatarios', { from: FROM, to: [], subject: 's', text: 't' }],
    ['más de 50 destinatarios', { from: FROM, to: Array(51).fill('a@b.com'), subject: 's', text: 't' }],
    ['sin asunto', { from: FROM, to: 'a@b.com', subject: '  ', text: 't' }],
    ['sin contenido', { from: FROM, to: 'a@b.com', subject: 's' }],
  ])('rechaza %s sin llamar a Resend', async (_n, input) => {
    const { client, send } = makeClient({ data: { id: 'x' }, error: null })
    await expect(createEmailService(env, client).sendEmail(input)).rejects.toMatchObject({
      name: 'EmailError',
      code: 'VALIDATION',
    })
    expect(send).not.toHaveBeenCalled()
  })

  it.each([['vacío', ''], ['solo espacios', '   ']])(
    'rechaza un remitente %s sin llamar a Resend',
    async (_n, from) => {
      const { client, send } = makeClient({ data: { id: 'x' }, error: null })
      await expect(
        createEmailService(env, client).sendEmail({ from, to: 'a@b.com', subject: 's', text: 't' }),
      ).rejects.toMatchObject({ code: 'VALIDATION', message: 'Falta el remitente' })
      expect(send).not.toHaveBeenCalled()
    },
  )

  it('convierte un error de Resend en EmailError PROVIDER', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeClient({ data: null, error: { message: 'domain not verified' } })
    const p = createEmailService(env, client).sendEmail({ from: FROM, to: 'a@b.com', subject: 's', text: 't' })
    await expect(p).rejects.toBeInstanceOf(EmailError)
    await expect(p).rejects.toMatchObject({ code: 'PROVIDER', message: 'domain not verified' })
  })

  it('conserva el error original de Resend como cause', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const original = { message: 'domain not verified', name: 'validation_error' }
    const { client } = makeClient({ data: null, error: original })
    const p = createEmailService(env, client).sendEmail({ from: FROM, to: 'a@b.com', subject: 's', text: 't' })
    await expect(p).rejects.toMatchObject({ cause: original })
  })
})
