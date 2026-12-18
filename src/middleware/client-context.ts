import { cors } from 'hono/cors'
import type { MiddlewareHandler } from 'hono'
import type { Bindings } from '../types'
import { ClientError, type ClientConfig, type createClientService } from '../services/clients'

export type ClientsApi = Pick<ReturnType<typeof createClientService>, 'getClientBySlug'>

/** Entorno de Hono para rutas de cliente: el cliente cargado va en `c.get('client')`. */
export type ClientAppEnv = {
  Bindings: Bindings
  Variables: { client: ClientConfig }
}

/**
 * Middleware de todas las rutas `/clients/:slug/*`:
 *
 * 1. Carga el cliente por `slug` (una sola consulta por petición). 404 si no
 *    existe; 403 si está suspendido; 503 si falla la base de datos.
 * 2. CORS por cliente: si la petición trae `Origin`, debe coincidir exactamente
 *    con uno de los orígenes del cliente (tabla `client_origins`); si no, 403.
 *    Las peticiones sin `Origin` (Postman, curl, servidores) pasan: CORS solo
 *    protege frente a navegadores, el resto lo cubren Turnstile y los límites.
 * 3. Responde la petición previa `OPTIONS` del navegador.
 *
 * Sustituye al CORS global (`ALLOWED_ORIGINS`), que no se aplica a `/clients/*`.
 * Ver docs/plan-formularios-email.md, "Rutas de clientes y CORS".
 */
export function clientContext(
  getClients: (env: Bindings) => ClientsApi,
): MiddlewareHandler<ClientAppEnv> {
  return async (c, next) => {
    const slug = c.req.param('slug') ?? ''

    let client: ClientConfig | null
    try {
      client = await getClients(c.env).getClientBySlug(slug)
    } catch (e) {
      console.error('No se pudo cargar el cliente', { slug, error: e })
      if (e instanceof ClientError && e.code === 'DATABASE')
        return c.json({ error: 'Servicio no disponible, inténtalo más tarde' }, 503)
      return c.json({ error: 'Error interno' }, 500)
    }
    if (!client) return c.json({ error: 'Cliente no encontrado' }, 404)
    // Un cliente suspendido no responde en ninguna de sus rutas.
    if (client.status !== 'active') return c.json({ error: 'Cliente no disponible' }, 403)

    const origin = c.req.header('Origin')
    if (origin !== undefined && !client.origins.includes(origin))
      return c.json({ error: 'Origen no permitido' }, 403)

    c.set('client', client)

    // El origen ya está validado: se refleja tal cual (o no se añade cabecera si no hay).
    return cors({
      origin: (o) => o,
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
      maxAge: 600,
    })(c, next)
  }
}
