---
paths:
  - "wrangler.toml"
  - ".dev.vars*"
  - "src/types.ts"
  - "src/index.ts"
---

# Secretos y configuración

## Reglas

1. **Los secretos solo viven en `.dev.vars` (local) y en Cloudflare** (dashboard o
   `npx wrangler secret put`). Nunca en `wrangler.toml`, en el código ni en git.
   `.dev.vars` está en `.gitignore`.
2. **Secretos actuales del Worker: solo dos**: `RESEND_API_KEY` y `DATABASE_URL`.
   Las claves de Turnstile de cada cliente no son variables de entorno: están en Neon.
3. **Configuración no secreta** va en `wrangler.toml`: bindings (`[[ratelimits]]`),
   observabilidad y, si algún día hay, `[vars]`. Hoy no hay `[vars]`.
4. **Al añadir o quitar una variable o binding, en el mismo cambio**: `src/types.ts`
   (`Bindings`), `.dev.vars.example` (con valores de ejemplo, nunca reales), el README
   y, si hace falta, el dashboard de Cloudflare.
5. **Con el repo conectado a Cloudflare, `wrangler.toml` manda**: lo que se cambie a
   mano en el dashboard (variables, observabilidad) puede sobrescribirse en el
   siguiente despliegue. Mantener el archivo sincronizado con lo que se quiere.
6. **Local y producción separados**: `.dev.vars` apunta a la rama `dev` de Neon, nunca
   a producción. Las variables de las vistas previas (*preview*) son una lista aparte
   en el dashboard y no se heredan.
7. **No leer ni mostrar valores de secretos** al depurar: `.dev.vars` y el dashboard
   no se pegan en chats, issues ni logs. Para comprobar que existe, basta ver el
   nombre.
8. **Los `namespace_id` de `[[ratelimits]]` son números únicos en la cuenta de
   Cloudflare** (hoy 1001 y 1002); dos bindings con el mismo número comparten
   contador.

## Por qué

Un secreto en git queda en el historial aunque se borre luego. Y con despliegue desde
git, el archivo es la fuente de verdad: configurar a mano en el dashboard produce
diferencias que reaparecen en cada despliegue.
