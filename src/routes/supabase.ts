import { Hono } from 'hono'
import { createClient } from '@supabase/supabase-js'
import type { Bindings } from '../types'

export const supabaseRoutes = new Hono<{ Bindings: Bindings }>()

// Ejemplo con una tabla llamada "items" (columnas: id, name).
// Cámbiala por una tabla real de tu proyecto.
const getSupabase = (env: Bindings) =>
  createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

supabaseRoutes.get('/', async (c) => {
  const { data, error } = await getSupabase(c.env).from('items').select('*')
  if (error) return c.json({ error: error.message }, 500)
  return c.json(data)
})

supabaseRoutes.post('/', async (c) => {
  const { name } = await c.req.json<{ name: string }>()
  if (!name) return c.json({ error: 'Falta name' }, 400)

  const { data, error } = await getSupabase(c.env)
    .from('items')
    .insert({ name })
    .select()
    .single()

  if (error) return c.json({ error: error.message }, 500)
  return c.json(data, 201)
})
