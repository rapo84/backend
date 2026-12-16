# Backend (Hono + Cloudflare Workers)

API con Hono desplegada como Cloudflare Worker. Integra Stripe y Supabase.

## Estructura

```
src/
  index.ts          App principal: CORS, rutas, errores
  types.ts          Tipos de variables de entorno
  routes/
    stripe.ts       /stripe/checkout y /stripe/webhook
    supabase.ts     /items (ejemplo GET y POST)
wrangler.toml       Configuración del Worker
.dev.vars.example   Plantilla de secretos para local
```

## Empezar

```bash
npm install
cp .dev.vars.example .dev.vars   # rellena tus claves
npm run dev                      # http://localhost:8787
```

Prueba: `curl http://localhost:8787/`

## Secretos en producción

Nunca subas claves a git. Guárdalas en Cloudflare:

```bash
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

## Desplegar

```bash
npx wrangler login   # solo la primera vez
npm run deploy
```

Wrangler te dará una URL tipo `https://backend.TU-USUARIO.workers.dev`.

## CORS

Edita `ALLOWED_ORIGINS` en `wrangler.toml` con los dominios de tus webs
(separados por comas). Añade ahí tu dominio de producción.

## Webhook de Stripe

En el panel de Stripe crea un webhook apuntando a
`https://TU-WORKER/stripe/webhook`, evento `checkout.session.completed`,
y copia su secreto (`whsec_...`) a `STRIPE_WEBHOOK_SECRET`.
Para probar en local: `stripe listen --forward-to localhost:8787/stripe/webhook`.

## Despliegue automático (opcional)

En el panel de Cloudflare: Workers & Pages > Create > Import a repository,
y se desplegará con cada `git push`.
