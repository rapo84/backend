# Integración con Neon (Postgres)

Aquí vive todo lo relacionado con la base de datos. Para qué se usa y qué
formularios la consumen, ver `../plan-formularios-email.md`.

| Archivo      | Contenido                                              |
| ------------ | ------------------------------------------------------ |
| `README.md`  | Este documento: cómo se integra Neon con el Worker     |
| `schema.sql` | SQL para crear (o recrear) las tablas                  |

Estado: **implementado** (`src/services/clients.ts`). Las migraciones de bases
ya existentes están en `migrations/`.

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

Está en `schema.sql`. Cuatro tablas, separando **quién es el cliente** de **lo que
cada funcionalidad necesita**:

| Tabla | Contenido | Obligatoria |
| ----- | --------- | ----------- |
| `clients` | `slug`, `name`, `phone` (opcional), `status`, `created_at` | Todo cliente |
| `client_owners` | Correos de contacto del cliente (1 a 50) | Todo cliente |
| `client_origins` | Webs desde las que se puede llamar (CORS) | Todo cliente |
| `client_form_settings` | Remitente, plantilla de confirmación y `turnstile_secret` | Solo clientes con formularios |

- **`clients`** es la identidad. El `slug` va en las URLs de las webs y **no se
  cambia nunca**; el `name` sí. `status` puede ser `active` o `suspended`: un
  cliente suspendido responde 403 en todas sus rutas (interruptor para pausarlo
  sin borrarlo). `phone` es de uso administrativo y el Worker **no lo lee**.
- **`client_owners`**: todo cliente tiene al menos un contacto (el código lo
  valida al cargarlo, y el ejemplo de alta lo inserta a la vez). La base de datos
  no puede imponerlo por sí sola. Estos correos también reciben los formularios.
  Si algún día un cliente necesita contactos distintos para cosas distintas
  (formularios vs. facturación), se añade entonces un campo que indique el
  propósito de cada correo.
- **`client_origins`**: las webs desde las que se puede llamar. Un cliente puede
  tener varias (con y sin `www`, dominio de pruebas...). Formato: esquema +
  dominio (+ puerto), **sin barra final**: `https://dominioa.com`. La base rechaza
  valores con barra final o sin `http(s)://`.
- **`client_form_settings`**: solo tienen fila los clientes que **tienen
  formularios habilitados**. Sin fila, `/clients/:slug/forms` responde 404 y el
  resto de rutas del cliente siguen funcionando. `turnstile_secret` es la clave
  secreta del widget de Turnstile **de ese cliente** (un widget por cliente); es un
  secreto: nunca se registra ni se devuelve en una respuesta. Cada funcionalidad
  futura (newsletter, reservas...) tendrá su propia tabla de ajustes, sin tocar
  `clients`.

Un cliente que solo lee datos (sin formularios) se da de alta sin la fila de
`client_form_settings` y no necesita widget de Turnstile.

El Worker solo carga lo que usa en tiempo de ejecución (`slug`, `name`, `status`,
contactos, orígenes y ajustes de formulario). Los datos administrativos como
`phone` se quedan en la base sin que el Worker los toque.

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

### Migraciones

Las migraciones están en `migrations/` (una por cambio, numeradas) y sirven para
bases que ya existían: `create table if not exists` no modifica tablas
existentes. Se ejecutan **una sola vez por rama** de Neon (dev y producción), con
la rama seleccionada. Las bases nuevas, creadas con el `schema.sql` actual, no las
necesitan.

| Archivo | Qué hace |
| ------- | -------- |
| `001-identity-and-form-settings.sql` | Añade a `clients` los campos de identidad (`name`, `phone`, `status`, `created_at`) y mueve los ajustes de formulario a `client_form_settings`, con la clave de Turnstile |

Lee los comentarios marcados con "REVISAR" antes de ejecutarla: en particular, copia
una clave de **prueba** de Turnstile a los clientes existentes, que en producción
los dejaría sin protección real.

**Orden al desplegar un cambio de esquema:** primero la migración en la rama de
producción y después el código que la usa. Si el código se despliega antes, la
consulta de clientes falla (columna o tabla inexistente) y todas las rutas de
clientes responden 503.

### Crear o recrear la base

1. Crear el proyecto en Neon (ya hecho) y copiar su cadena de conexión.
2. Abrir el editor SQL de Neon y ejecutar `schema.sql` completo.
3. Dar de alta clientes con el ejemplo comentado al final de `schema.sql`.

El script es idempotente (`create table if not exists`): se puede volver a
ejecutar sin romper nada. Si se cambia el esquema, actualizar `schema.sql`, este
documento y añadir una migración en el mismo cambio.

## Seguridad: datos sensibles y permisos

**Regla:** si en `clients` (o en cualquier tabla de esta base) se guardan algún día
**datos sensibles** (facturación, datos fiscales completos, contratos, notas
internas delicadas), el Worker **no debe conectarse con un rol que pueda leerlos**.
Hoy no hay ninguno: `phone` es opcional y administrativo, y el Worker no lo carga.

**Por qué:** `DATABASE_URL` da al Worker los permisos del rol con el que se creó, y
el rol por defecto del proyecto (`neondb_owner`) es el dueño de la base. Una
filtración de esa cadena, o un fallo en el Worker, expondría todo lo que haya en la
base junto con la configuración.

**Cómo, cuando llegue el momento** (según la documentación de Neon):
- Crear un **rol de Postgres limitado para el Worker** con SQL, que solo pueda leer
  las tablas que usa (`clients`, `client_owners`, `client_origins`,
  `client_form_settings`) y, si hiciera falta, ni siquiera todas las columnas. Los
  roles creados con SQL solo tienen privilegios básicos y hay que concederles cada
  permiso de forma explícita; los creados desde la consola de Neon, en cambio,
  son administradores. Ejemplo (adaptar nombres):

  ```sql
  create role backend_worker with login password '<contraseña>';
  grant connect on database neondb to backend_worker;
  grant usage on schema public to backend_worker;
  grant select on clients, client_owners, client_origins, client_form_settings
    to backend_worker;
  ```

  Con eso el Worker no podría tocar tablas nuevas ni escribir. Para limitar
  columnas se puede usar `grant select (columna, ...) on tabla to rol`.
- Los roles pertenecen a una **rama**: hay que crearlos en cada rama (dev y
  producción). Según la documentación, al crear una rama hija se copian los roles
  que existían en la rama padre en ese momento.
- La cadena de conexión del Worker pasaría a usar ese rol (`DATABASE_URL` nueva).
- Alternativa: guardar los datos administrativos sensibles en **otra base o
  proyecto** que el Worker nunca vea.

### Otro proyecto con sus propios permisos (por ejemplo, un panel de gestión)

Sí se puede, sin afectar al backend. En Postgres cada **rol** tiene su propia
contraseña y sus propios permisos. Un panel personal para gestionar clientes
usaría **su propio rol** (con permiso de escritura, por ejemplo) y su propia cadena
de conexión, mientras el Worker del backend sigue con el suyo, limitado. Son
independientes: resetear la contraseña de uno, o quitarle permisos, no afecta al
otro, y los dos pueden estar conectados a la vez.

Dos cuidados:
- **No compartir el rol dueño** (`neondb_owner`) entre proyectos: entonces
  comparten todos los permisos y la independencia desaparece.
- El panel necesita además **su propia autenticación de usuarios**: los permisos de
  la base de datos protegen los datos, pero no deciden quién puede abrir el panel.

## Advertencias

1. **Arranque en frío:** en el plan gratuito el cómputo se suspende tras 5
   minutos sin uso y no se puede desactivar. La primera consulta tras una pausa
   tarda unos cientos de milisegundos más. Aceptable para un formulario.
2. **Punto de fallo extra:** si Neon cae o se agota la cuota, los formularios
   fallan. Devolver un error claro al cliente. Opcional: caché en memoria de la
   configuración con una vida corta para no consultar la base en cada petición.
3. **Datos personales:** `client_owners` contiene correos de personas y
   `clients.phone` un teléfono. Guardar solo lo necesario. Para empezar **no se
   guarda el contenido de los mensajes de los formularios**. Si algún día se
   guardan, decidir cuánto tiempo se conservan. Ver también "Seguridad: datos
   sensibles y permisos".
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
