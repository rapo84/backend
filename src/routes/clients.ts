import { Hono } from 'hono'
import { clientContext, type ClientAppEnv, type ClientsApi } from '../middleware/client-context'
import { createClientService } from '../services/clients'
import { createEmailService } from '../services/email'
import { createTurnstileService } from '../services/turnstile'
import { createFormRoutes, type EmailApi, type TurnstileApi } from './forms'

export type ClientRoutesDeps = {
  clients: (env: ClientAppEnv['Bindings']) => ClientsApi
  email: (env: ClientAppEnv['Bindings']) => EmailApi
  turnstile: (env: ClientAppEnv['Bindings']) => TurnstileApi
}

const defaultDeps: ClientRoutesDeps = {
  clients: (env) => createClientService(env),
  email: (env) => createEmailService(env),
  turnstile: () => createTurnstileService(),
}

/**
 * Router de todo lo que llama la web de un cliente: se monta en `/clients`.
 *
 * Convención (ver docs/plan-formularios-email.md): todo endpoint de cliente va
 * bajo `/clients/:slug/...`. El middleware se aplica una sola vez aquí, así que
 * cualquier endpoint nuevo registrado en este router tiene automáticamente el
 * cliente cargado y su CORS resuelto, sin tocar `ALLOWED_ORIGINS`.
 */
export function createClientRoutes(deps: ClientRoutesDeps = defaultDeps) {
  const routes = new Hono<ClientAppEnv>()

  routes.use('/:slug/*', clientContext(deps.clients))

  routes.route('/', createFormRoutes({ email: deps.email, turnstile: deps.turnstile }))
  // Aquí se registrarán los endpoints futuros: newsletter, reservas...

  return routes
}

export const clientRoutes = createClientRoutes()
