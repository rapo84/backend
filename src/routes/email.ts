import { Hono } from 'hono'
import type { Bindings } from '../types'
import { createEmailService, EmailError } from '../services/email'

export const emailRoutes = new Hono<{ Bindings: Bindings }>()

// Endpoint de PRUEBA para validar la integración con Resend desde Postman.
// Siempre envía a EMAIL_TEST_TO (nunca a un destinatario del body) para que
// no pueda usarse para enviar correo a terceros. Elimínalo cuando haya
// endpoints reales por caso de uso (p. ej. /email/contacto, /email/bienvenida).
emailRoutes.post('/test', async (c) => {
  if (!c.env.EMAIL_TEST_TO)
    return c.json({ error: 'Falta EMAIL_TEST_TO' }, 500)

  const body = await c.req
    .json<{ subject?: string; message?: string }>()
    .catch(() => ({}) as { subject?: string; message?: string })

  try {
    const result = await createEmailService(c.env).sendEmail({
      to: c.env.EMAIL_TEST_TO,
      subject: body.subject ?? 'Correo de prueba',
      text: body.message ?? 'Si lees esto, la integración con Resend funciona.',
    })
    return c.json({ ok: true, id: result.id })
  } catch (e) {
    if (e instanceof EmailError)
      return c.json({ error: e.message }, e.code === 'VALIDATION' ? 400 : 502)
    throw e
  }
})
