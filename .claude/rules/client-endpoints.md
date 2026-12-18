---
paths:
  - "src/routes/**/*.ts"
  - "src/middleware/**/*.ts"
  - "src/index.ts"
---

# Endpoints de clientes

Un "endpoint de cliente" es cualquiera que llama la web de un cliente (formulario
de contacto, newsletter, reservas...). Todos siguen la misma convención.

## Reglas

1. **La ruta es siempre `/clients/:slug/...`** (por ejemplo
   `POST /clients/:slug/forms`). Nunca `/forms/:slug`, `/contacto`, etc.
2. **Se registran en `src/routes/clients.ts`**, no en `src/index.ts`. Ese router
   aplica una sola vez el middleware `src/middleware/client-context.ts`, que
   carga el cliente (`c.get('client')`) y resuelve el CORS. No volver a cargar el
   cliente dentro del endpoint: una consulta a la base por petición.
3. **El CORS de estas rutas sale de la base de datos** (tabla `client_origins`).
   No existe CORS global ni `ALLOWED_ORIGINS`: no volver a añadirlos. Dar de alta un
   cliente o una web es insertar filas en Neon, sin tocar `wrangler.toml`.
4. **Un endpoint solo responde si el cliente tiene esa funcionalidad habilitada**
   (por ejemplo `client.forms`; si es `null`, 404) y si el cliente está `active`
   (el middleware responde 403 a los suspendidos).
5. **Los destinatarios salen siempre de la configuración del cliente**
   (`client.owners`), nunca del cuerpo de la petición.
6. **Todo POST exige `Content-Type: application/json`** (415 si no). Así el
   navegador siempre hace la petición previa `OPTIONS` y el CORS por cliente
   puede cerrar el paso; con un POST "simple" no lo haría.
7. **El cuerpo se lee con tope de bytes** (`readBodyText` de `src/lib/read-body.ts`),
   nunca con `c.req.json()` directo (413 si se excede).
8. **Todo endpoint de formulario aplica el límite de envíos** (por visitante y por
   cliente, `src/services/rate-limit.ts`) después de validar el cuerpo y antes de
   Turnstile. Se comprueba primero el de visitante. Los valores están en
   `wrangler.toml`, nunca en el código.
9. **Todo endpoint de formulario verifica Turnstile** con la clave secreta del
   widget **del propio cliente** (`client.turnstileSecret`), después de validar el
   cuerpo y antes de enviar nada. Un token inválido es `403` con
   `code: "TURNSTILE_FAILED"`. La clave secreta y el token nunca se registran, ni
   se devuelven, ni van en un correo.
10. **Respuestas de error genéricas**; la causa real va a los logs
   (ver `errors-and-logging.md`).
11. **Las dependencias se inyectan** (`createXRoutes(deps)`) para probar el
   endpoint sin red ni base de datos.
12. **Si cambia el contrato** (campos reservados, límites, códigos de respuesta,
   URL), actualizar **en el mismo cambio** las guías de
   `docs/guias-frontend/` (`formularios.md`, y `turnstile.md` si afecta al
   widget): son los documentos que se copian al repo del frontend de cada
   cliente. Ahí no deben aparecer claves secretas.

## Por qué

- CORS por cliente evita que la web de un cliente use el formulario de otro, y
  que haya que editar dos listas al dar de alta un cliente.
- CORS solo protege frente a navegadores: Postman o curl no lo cumplen. Por eso
  existen además Turnstile (ya implementado) y los límites de envío (pendientes en el plan).
- Si el navegador no puede verificar el origen (cliente inexistente, origen no
  registrado, base caída), las respuestas 404, 403 y 503 llegan sin cabeceras
  CORS y la web las ve como error de CORS. Es esperado y está documentado en la
  guía del frontend.

## Cómo añadir un endpoint de cliente

1. Crear `src/routes/<nombre>.ts` con `createXRoutes(deps)` y rutas
   `/:slug/<nombre>` que lean `c.get('client')`.
2. Registrarlo en `src/routes/clients.ts` con `routes.route('/', createXRoutes(...))`.
3. Tests: respuesta correcta, validación, y que los destinatarios salen de la
   configuración. El CORS ya está cubierto por `src/routes/clients.test.ts`.
4. Actualizar o crear la guía del endpoint en `docs/guias-frontend/`.
5. Añadir la funcionalidad a la tabla "Funcionalidades" de `docs/alta-de-cliente.md`
   (qué necesita un cliente para usarla y qué tabla de ajustes lleva).
