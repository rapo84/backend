# Backend (Hono + Cloudflare Workers)

API con Hono desplegada como Cloudflare Worker. Envía correos con Resend.

## Estructura

```
src/
  index.ts          App principal: CORS, rutas, errores
  types.ts          Tipos de variables de entorno
  routes/
    email.ts        /email/test (prueba de Resend)
  services/
    email.ts        Capa única de envío (Resend) + tests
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
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM
npx wrangler secret put EMAIL_TEST_TO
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

## Despliegue automático (opcional)

En el panel de Cloudflare: Workers & Pages > Create > Import a repository,
y se desplegará con cada `git push`.

## Email (Resend)

Toda la lógica de envío vive en `src/services/email.ts`
(`createEmailService(env).sendEmail(...)`). Cada caso de uso tendrá su
endpoint, que arma el contenido y llama a esa capa.

Tests: `npm test`.

Prueba manual (Postman): `POST http://localhost:8787/email/test` con body JSON
opcional `{ "subject": "...", "message": "..." }`. Siempre envía a
`EMAIL_TEST_TO`.
