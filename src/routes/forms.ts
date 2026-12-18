import { Hono } from 'hono'
import type { Bindings } from '../types'
import { createClientService, ClientError } from '../services/clients'
import { createEmailService, EmailError } from '../services/email'
import { buildFormEmails, FormError, MAX_BODY_CHARS } from '../services/form-emails'
import { readBodyText } from '../lib/read-body'

/** Tope del cuerpo en bruto: MAX_BODY_CHARS caracteres, hasta 4 bytes cada uno en UTF-8. */
const MAX_BODY_BYTES = MAX_BODY_CHARS * 4

type Env = Bindings
type ClientsApi = Pick<ReturnType<typeof createClientService>, 'getClientBySlug'>
type EmailApi = Pick<ReturnType<typeof createEmailService>, 'sendEmail'>

export type FormRoutesDeps = {
  clients: (env: Env) => ClientsApi
  email: (env: Env) => EmailApi
}

const defaultDeps: FormRoutesDeps = {
  clients: (env) => createClientService(env),
  email: (env) => createEmailService(env),
}

/**
 * Endpoints de formularios de clientes. Se montan bajo /clients (ver docs/plan-formularios-email.md).
 * Las dependencias se inyectan para poder probar la ruta sin red ni base de datos.
 *
 * Las respuestas son siempre genéricas: la causa real de un fallo va solo a los
 * logs (ver .claude/rules/errors-and-logging.md).
 */
export function createFormRoutes(deps: FormRoutesDeps = defaultDeps) {
  const routes = new Hono<{ Bindings: Bindings }>()

  routes.post('/:slug/forms', async (c) => {
    const slug = c.req.param('slug')

    // 1. Cliente. El slug solo identifica la configuración; los destinatarios salen de ella.
    let client
    try {
      client = await deps.clients(c.env).getClientBySlug(slug)
    } catch (e) {
      console.error('No se pudo cargar el cliente', { slug, error: e })
      if (e instanceof ClientError && e.code === 'DATABASE')
        return c.json({ error: 'Servicio no disponible, inténtalo más tarde' }, 503)
      return c.json({ error: 'Error interno' }, 500)
    }
    if (!client) return c.json({ error: 'Cliente no encontrado' }, 404)

    // 2. Cuerpo. Exigir application/json fuerza al navegador a hacer la petición
    //    previa (OPTIONS) de CORS; un POST "simple" (text/plain) no la haría.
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

    // 3. Validación y construcción de los dos correos.
    let emails
    try {
      emails = buildFormEmails(client, body)
    } catch (e) {
      if (e instanceof FormError) return c.json({ error: e.message }, 400)
      throw e
    }

    // 4. Correo al propietario: es el importante. Si falla, el formulario falla.
    const email = deps.email(c.env)
    try {
      await email.sendEmail(emails.owner)
    } catch (e) {
      console.error('No se pudo enviar el correo al propietario', { slug, error: e })
      if (e instanceof EmailError && e.code === 'PROVIDER')
        return c.json({ error: 'No se pudo enviar el mensaje, inténtalo más tarde' }, 502)
      return c.json({ error: 'Error interno' }, 500)
    }

    // 5. Confirmación al usuario: si falla, no se hace fallar el formulario
    //    (el propietario ya recibió el mensaje).
    try {
      await email.sendEmail(emails.confirmation)
    } catch (e) {
      console.error('No se pudo enviar la confirmación al usuario', { slug, error: e })
    }

    return c.json({ ok: true })
  })

  return routes
}

export const formRoutes = createFormRoutes()
