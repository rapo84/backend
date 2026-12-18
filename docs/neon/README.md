# Integración con Neon (Postgres)

Aquí vive todo lo relacionado con la base de datos. Para qué se usa y qué
formularios la consumen, ver `../plan-formularios-email.md`.

| Archivo      | Contenido                                              |
| ------------ | ------------------------------------------------------ |
| `README.md`  | Este documento: cómo se integra Neon con el Worker     |
| `schema.sql` | SQL para crear (o recrear) las tablas                  |

Estado: **diseño, aún no implementado**.

## Para qué sirve

Guarda la configuración de cada cliente (remitente, propietarios, origen
permitido y plantilla de confirmación) para poder añadir o cambiar clientes sin
redesplegar el Worker y sin meter correos personales en git.

## Cómo se conecta desde el Worker

Los Workers no abren conexiones TCP normales. Neon ofrece el driver
`@neondatabase/serverless`; su función `neon()` envía cada consulta por HTTP, en
una sola petición, sin conexiones ni pools que gestionar:

```ts
import { neon } from '@neondatabase/serverless'

const sql = neon(c.env.DATABASE_URL)
const rows = await sql`SELECT * FROM clients WHERE slug = ${slug}`
```

Reglas:

- Usar siempre las plantillas con `${}`: los valores viajan como parámetros. Nunca
  concatenar texto a mano en la consulta (inyección SQL).
- `neon()` sirve para consultas sueltas. Si algún día hacen falta transacciones
  interactivas, el driver ofrece `Pool` y `Client` por WebSocket (no hace falta
  ahora).

## Configuración y secretos

`DATABASE_URL` es la cadena de conexión de Neon (la copias del dashboard de
Neon). **Da acceso total a la base de datos**: es un secreto.

| Entorno      | Dónde se define                                                      |
| ------------ | -------------------------------------------------------------------- |
| Local        | `.dev.vars` (no se sube a git)                                       |
| Producción   | Dashboard de Cloudflare (Secreto) o `npx wrangler secret put DATABASE_URL` |

Nunca en `wrangler.toml` ni en git. Al implementarlo hay que añadir también
`DATABASE_URL` a `.dev.vars.example` y a `Bindings` en `src/types.ts`.

## Esquema

Está en `schema.sql`. Tres tablas:

- `clients`: una fila por cliente (`slug`, `from_address`,
  `confirmation_subject`, `confirmation_text`).
- `client_owners`: los correos que reciben el formulario de cada cliente.
- `client_origins`: las webs desde las que se puede llamar al formulario de cada
  cliente (CORS). Un cliente puede tener varias (con y sin `www`, dominio de
  pruebas...). Formato: esquema + dominio (+ puerto), **sin barra final**:
  `https://dominioa.com`. La base rechaza valores con barra final o sin
  `http(s)://`.

### CORS por cliente

Todos los endpoints de clientes viven bajo `/clients/:slug/...` (por ejemplo
`POST /clients/:slug/forms`) y su CORS sale siempre de la tabla `client_origins`. El
cliente se identifica por el `slug` de la ruta. El navegador envía antes una
petición `OPTIONS` a esa misma URL, así que el `slug` está disponible en ambas.
El backend busca los orígenes de ese cliente y, si la petición trae `Origin`,
solo permite el acceso cuando coincide **exactamente** con uno (si no, 403). Sin
cabecera `Origin` (Postman, curl, servidores) la petición pasa. Un único
middleware (`src/middleware/client-context.ts`, aplicado en
`src/routes/clients.ts`) cubre todos los endpoints de clientes, actuales y
futuros, y carga el cliente una sola vez por petición. Añadir un cliente o una web es insertar filas, sin redesplegar. Cada
petición (y su comprobación previa) consulta la base: una caché en memoria de
unos minutos lo reduce.

`ALLOWED_ORIGINS` de `wrangler.toml` ya no se usa para rutas de clientes. Las
reglas **no se apilan**: el middleware CORS global de `src/index.ts`
(`app.use('*', ...)`) debe excluir `/clients/*`; si no, rechazaría los orígenes de los
clientes por no estar en `ALLOWED_ORIGINS`. Ver `../plan-formularios-email.md`,
sección "Rutas de clientes y CORS".

Para probar en local, insertar `http://localhost:4321` como origen de un cliente
de prueba en la rama de desarrollo de Neon.

CORS solo controla a los navegadores; no sustituye a Turnstile ni a los límites
de envío.

**Máximo de propietarios por cliente: 50**, que es lo que admite Resend por correo.
Se comprueba en el código al cargar la configuración, no en la base de datos. Se
define en una única constante (`MAX_OWNERS`) que usan la validación y los tests.

### Si ya ejecutaste la versión anterior del esquema

La primera versión tenía una columna `clients.origin`. Como `create table if not
exists` no modifica tablas existentes, hay que migrar a mano: ejecutar el bloque
`client_origins` de `schema.sql`, copiar los valores y borrar la columna:

```sql
insert into client_origins (client_id, origin)
select id, origin from clients;

alter table clients drop column origin;
```

Si aún no habías ejecutado nada, ignora este apartado.

### Crear o recrear la base

1. Crear el proyecto en Neon (ya hecho) y copiar su cadena de conexión.
2. Abrir el editor SQL de Neon y ejecutar `schema.sql` completo.
3. Dar de alta clientes con el ejemplo comentado al final de `schema.sql`.

El script es idempotente (`create table if not exists`): se puede volver a
ejecutar sin romper nada. Si se cambia el esquema, actualizar `schema.sql` y este
documento en el mismo cambio.

## Advertencias

1. **Arranque en frío:** en el plan gratuito el cómputo se suspende tras 5
   minutos sin uso y no se puede desactivar. La primera consulta tras una pausa
   tarda unos cientos de milisegundos más. Aceptable para un formulario.
2. **Punto de fallo extra:** si Neon cae o se agota la cuota, los formularios
   fallan. Devolver un error claro al cliente. Opcional: caché en memoria de la
   configuración con una vida corta para no consultar la base en cada petición.
3. **Datos personales:** `client_owners` contiene correos de personas. Para
   empezar **no se guarda el contenido de los mensajes de los formularios**. Si
   algún día se guardan, decidir cuánto tiempo se conservan.
4. **Desarrollo y producción separados:** Neon permite ramas de la base. Usar una
   rama de desarrollo en `.dev.vars` para no tocar producción. (Pendiente de
   comprobar el procedimiento exacto en la documentación de Neon.)
5. **Plan gratuito:** según la documentación, 1 GB de almacenamiento por
   proyecto. Otros límites no revisados.

## Pasos de implementación

1. Ejecutar `schema.sql` en Neon (rama de desarrollo primero).
2. `npm install @neondatabase/serverless`.
3. Añadir `DATABASE_URL` a `.dev.vars`, `.dev.vars.example` y `src/types.ts`.
4. Crear `src/services/clients.ts`: busca un cliente por `slug`, une sus
   propietarios y valida que haya entre 1 y `MAX_OWNERS` con correos válidos.
5. Tests del servicio con el cliente de base de datos simulado, igual que se hizo
   con Resend: cliente inexistente, sin propietarios, más de `MAX_OWNERS`,
   correo inválido.
6. Cargar `DATABASE_URL` como secreto en Cloudflare antes de desplegar.
