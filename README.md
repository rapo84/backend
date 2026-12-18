# Backend (Hono + Cloudflare Workers)

API con Hono desplegada como Cloudflare Worker. Gestiona los formularios de contacto
de las webs de varios clientes: valida el envío, lo protege con Turnstile y límites de
envío, y manda los correos con Resend. La configuración de cada cliente vive en Neon
(Postgres).

## Estructura

```
src/
  index.ts                  App principal: rutas y errores
  types.ts                  Tipos de secretos y bindings
  middleware/
    client-context.ts       Carga el cliente por slug y resuelve su CORS
  routes/
    clients.ts              Router de /clients/:slug/... (aquí se registran los endpoints)
    forms.ts                POST /clients/:slug/forms
  services/
    clients.ts              Configuración de clientes (Neon)
    email.ts                Único punto de envío (Resend)
    form-emails.ts          Valida el formulario y construye los correos
    turnstile.ts            Verificación anti-bots (Cloudflare Turnstile)
    rate-limit.ts           Límite de envíos
  lib/
    read-body.ts            Lectura del cuerpo con tope de bytes
docs/
  alta-de-cliente.md        Pasos para dar de alta un cliente nuevo (Resend, Turnstile, Neon)
  plan-formularios-email.md Diseño y decisiones
  neon/                     Base de datos: esquema SQL, migraciones y notas
  guias-frontend/           Guías para copiar al repo del frontend de cada cliente
.claude/rules/              Reglas del proyecto para agentes de IA
wrangler.toml               Configuración del Worker (bindings, observabilidad)
.dev.vars.example           Plantilla de secretos para local
```

## Empezar

```bash
npm install
cp .dev.vars.example .dev.vars   # rellena RESEND_API_KEY y DATABASE_URL (rama dev de Neon)
npm run dev                      # http://localhost:8787
npm test                         # tests (Vitest)
npm run typecheck
```

Prueba: `curl http://localhost:8787/`

## Secretos

Solo hay dos. Nunca subas claves a git.

| Secreto | Local | Producción |
| ------- | ----- | ---------- |
| `RESEND_API_KEY` | `.dev.vars` | Dashboard de Cloudflare o `npx wrangler secret put RESEND_API_KEY` |
| `DATABASE_URL` | `.dev.vars` (rama `dev` de Neon) | Dashboard de Cloudflare o `npx wrangler secret put DATABASE_URL` (rama de producción) |

Las claves secretas de Turnstile de cada cliente no son variables de entorno: están en
la base de datos (`client_form_settings`).

## Clientes

Todo lo que llama la web de un cliente va bajo `/clients/:slug/...`. Dar de alta un
cliente es insertar filas en Neon: no se toca código ni `wrangler.toml`. Los pasos
completos (Resend, Turnstile, base de datos, pruebas y entrega al frontend) están en
`docs/alta-de-cliente.md`. El CORS de cada cliente sale de su tabla de orígenes.

La guía para quien desarrolla la web del cliente está en `docs/guias-frontend/`.

## Desplegar

```bash
npx wrangler login   # solo la primera vez
npm run deploy
```

Wrangler te dará una URL tipo `https://backend.TU-USUARIO.workers.dev`.

Si el repo está conectado a Cloudflare (Workers & Pages > Import a repository), cada
`git push` a `main` despliega. Antes de desplegar un cambio de esquema, ejecuta la
migración en la rama de producción de Neon (ver `docs/neon/README.md`).

## Límite de envíos

Los dos límites (por visitante y por cliente) se configuran en `wrangler.toml`,
sección `[[ratelimits]]`.
