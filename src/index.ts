import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import type { Bindings } from './types'
import { emailRoutes } from './routes/email'
import { clientRoutes } from './routes/clients'

const app = new Hono<{ Bindings: Bindings }>()

app.use('*', logger())

// CORS: solo las webs listadas en ALLOWED_ORIGINS pueden llamar al backend.
// No se aplica a /clients/*: ahí el CORS sale de la base de datos, por cliente
// (ver src/middleware/client-context.ts).
app.use('*', async (c, next) => {
  if (c.req.path.startsWith('/clients/')) return next()
  const allowed = c.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
  return cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })(c, next)
})

app.get('/', (c) => c.json({ ok: true, message: 'Backend funcionando' }))

app.route('/email', emailRoutes)
app.route('/clients', clientRoutes)

app.notFound((c) => c.json({ error: 'Ruta no encontrada' }, 404))

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Error interno' }, 500)
})

export default app
