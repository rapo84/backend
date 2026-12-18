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
3. **El CORS de estas rutas sale de la base de datos** (tabla `client_origins`),
   nunca de `ALLOWED_ORIGINS`. El CORS global de `src/index.ts` se salta
   `/clients/*`; no quitar esa excepción. Dar de alta un cliente o una web es
   insertar filas en Neon: no se toca `wrangler.toml`.
4. **Los destinatarios salen siempre de la configuración del cliente**
   (`client.owners`), nunca del cuerpo de la petición.
5. **Todo POST exige `Content-Type: application/json`** (415 si no). Así el
   navegador siempre hace la petición previa `OPTIONS` y el CORS por cliente
   puede cerrar el paso; con un POST "simple" no lo haría.
6. **El cuerpo se lee con tope de bytes** (`readBodyText` de `src/lib/read-body.ts`),
   nunca con `c.req.json()` directo (413 si se excede).
7. **Respuestas de error genéricas**; la causa real va a los logs
   (ver `errors-and-logging.md`).
8. **Las dependencias se inyectan** (`createXRoutes(deps)`) para probar el
   endpoint sin red ni base de datos.
9. **Si cambia el contrato** (campos reservados, límites, códigos de respuesta,
   URL), actualizar **en el mismo cambio** `docs/guia-frontend-formularios.md`:
   es el documento que se copia al repo del frontend de cada cliente.

## Por qué

- CORS por cliente evita que la web de un cliente use el formulario de otro, y
  que haya que editar dos listas al dar de alta un cliente.
- CORS solo protege frente a navegadores: Postman o curl no lo cumplen. Por eso
  existen además Turnstile y los límites de envío (pendientes en el plan).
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
4. Actualizar `docs/guia-frontend-formularios.md` (o crear la guía del nuevo
   endpoint).
