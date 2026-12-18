import { Hono } from 'hono'
import { logger } from 'hono/logger'
import type { Bindings } from './types'
import { clientRoutes } from './routes/clients'

const app = new Hono<{ Bindings: Bindings }>()

app.use('*', logger())

// No hay CORS global: todo lo que llama la web de un cliente va bajo /clients/:slug/...
// y su CORS sale de la base de datos, por cliente (ver src/middleware/client-context.ts).
app.get('/', (c) => c.json({ ok: true, message: 'Backend funcionando' }))

app.route('/clients', clientRoutes)

app.notFound((c) => c.json({ error: 'Ruta no encontrada' }, 404))

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Error interno' }, 500)
})

export default app
