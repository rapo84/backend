import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import type { Bindings } from './types'
import { stripeRoutes } from './routes/stripe'
import { supabaseRoutes } from './routes/supabase'

const app = new Hono<{ Bindings: Bindings }>()

app.use('*', logger())

// CORS: solo las webs listadas en ALLOWED_ORIGINS pueden llamar al backend
app.use('*', async (c, next) => {
  const allowed = c.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
  return cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })(c, next)
})

app.get('/', (c) => c.json({ ok: true, message: 'Backend funcionando' }))

app.route('/stripe', stripeRoutes)
app.route('/items', supabaseRoutes)

app.notFound((c) => c.json({ error: 'Ruta no encontrada' }, 404))

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Error interno' }, 500)
})

export default app
