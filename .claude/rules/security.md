---
paths:
  - "src/**/*.ts"
---

# Seguridad

## Reglas

1. **Todo input se valida y se limita**: tamaño del cuerpo (`readBodyText`, 413), nº de
   campos, longitud de nombres y valores y tipo (solo texto) están en
   `src/services/form-emails.ts`. Los límites son constantes exportadas, no números
   sueltos.
2. **CORS no es una defensa**: solo protege frente a navegadores; Postman, curl o un
   servidor lo ignoran. Las defensas reales son Turnstile y el límite de envíos.
3. **Todo POST de cliente exige `Content-Type: application/json`** (415). Sin eso, un
   POST "simple" no hace la petición previa y CORS no protegería ni a los navegadores.
4. **Cadena de defensas, en este orden** y no se reordena sin motivo: cliente y origen
   (middleware) → formulario habilitado → `Content-Type` → tamaño → JSON → validación
   de campos → **límite de envíos** → **Turnstile** → envío de correos. Lo barato
   primero; el límite antes de Turnstile para no consultar a Cloudflare por quien ya
   está limitado; Turnstile después de validar para no gastar el token (es de un solo
   uso) en formularios inválidos.
5. **Turnstile**: un widget por cliente, con su clave secreta en
   `client_form_settings.turnstile_secret`. La clave secreta de prueba `1x…AA`
   **valida cualquier token** (comprobado), así que un cliente con esa clave **no está
   protegido**: solo en la rama `dev` o en un cliente de pruebas que se borra antes de
   salir a producción. Para probar el rechazo, usar la secreta `2x…AA`.
6. **Límite de envíos**: dos límites (visitante y cliente) en `wrangler.toml`. Es
   aproximado y local a cada ubicación de Cloudflare: frena abusos, no cuenta con
   exactitud. Si el limitador falla se deja pasar y se registra.
7. **Nada que refleje input**: las respuestas de error son genéricas o mensajes
   fijos; no se devuelven nombres de campos ni valores enviados por el usuario.
8. **No se loguea** contraseñas, claves, tokens, `DATABASE_URL` ni contenido de los
   mensajes (ver `errors-and-logging.md`).
9. **Consultas SQL siempre parametrizadas** (ver `database.md`).
10. **Un cliente suspendido o sin la funcionalidad habilitada no responde**: 403 y 404.

## Por qué

El endpoint es público y cada envío cuesta algo (correos, cuota de Resend, reputación
del dominio del cliente). Cada capa descarta un tipo de abuso antes de llegar a la
siguiente, y ninguna depende de que el atacante se comporte como un navegador.
