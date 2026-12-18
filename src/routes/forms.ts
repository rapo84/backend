import { Hono } from 'hono'
import type { ClientAppEnv } from '../middleware/client-context'
import { createEmailService, EmailError } from '../services/email'
import { buildFormEmails, FormError, MAX_BODY_CHARS } from '../services/form-emails'
import { readBodyText } from '../lib/read-body'

/** Tope del cuerpo en bruto: MAX_BODY_CHARS caracteres, hasta 4 bytes cada uno en UTF-8. */
const MAX_BODY_BYTES = MAX_BODY_CHARS * 4

export type EmailApi = Pick<ReturnType<typeof createEmailService>, 'sendEmail'>

export type FormRoutesDeps = {
  email: (env: ClientAppEnv['Bindings']) => EmailApi
}

/**
 * Endpoint de formularios de clientes: `POST /clients/:slug/forms`.
 *
 * Se registra dentro del router de clientes (src/routes/clients.ts), cuyo
 * middleware ya ha cargado el cliente (`c.get('client')`) y resuelto el CORS.
 * Las dependencias se inyectan para poder probarlo sin red.
 *
 * Las respuestas de error son genéricas: la causa real va solo a los logs
 * (ver .claude/rules/errors-and-logging.md).
 */
export function createFormRoutes(deps: FormRoutesDeps) {
  const routes = new Hono<ClientAppEnv>()

  routes.post('/:slug/forms', async (c) => {
    const client = c.get('client')

    // Exigir application/json fuerza al navegador a hacer la petición previa
    // (OPTIONS) de CORS; un POST "simple" (text/plain) no la haría.
    const contentType = c.req.header('content-type')?.toLowerCase() ?? ''
    if (!contentType.startsWith('application/json'))
      return c.json({ error: 'Content-Type debe ser application/json' }, 415)

    const raw = await readBodyText(c.req.raw, MAX_BODY_BYTES)
    if (raw === null) return c.json({ error: 'El formulario es demasiado grande' }, 413)

    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return c.json({ error: 'El cuerpo no es un JSON válido' }, 400)
    }

    // Validación y construcción de los dos correos.
    let emails
    try {
      emails = buildFormEmails(client, body)
    } catch (e) {
      if (e instanceof FormError) return c.json({ error: e.message }, 400)
      throw e
    }

    // Correo al propietario: es el importante. Si falla, el formulario falla.
    const email = deps.email(c.env)
    try {
      await email.sendEmail(emails.owner)
    } catch (e) {
      console.error('No se pudo enviar el correo al propietario', { slug: client.slug, error: e })
      if (e instanceof EmailError && e.code === 'PROVIDER')
        return c.json({ error: 'No se pudo enviar el mensaje, inténtalo más tarde' }, 502)
      return c.json({ error: 'Error interno' }, 500)
    }

    // Confirmación al usuario: si falla, no se hace fallar el formulario
    // (el propietario ya recibió el mensaje).
    try {
      await email.sendEmail(emails.confirmation)
    } catch (e) {
      console.error('No se pudo enviar la confirmación al usuario', {
        slug: client.slug,
        error: e,
      })
    }

    return c.json({ ok: true })
  })

  return routes
}
