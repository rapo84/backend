# Plan: formularios de contacto con Resend para varios clientes

Estado: **borrador para revisar**, nada de esto está implementado todavía.
Última actualización: la configuración de clientes irá en Neon (Postgres).

## Objetivo

Un único endpoint del backend que usan las webs de varios clientes. Cuando un
usuario rellena el formulario de una web:

1. Se envía un correo a los **propietarios** de esa web (hasta 50) con los datos
   que rellenó el usuario.
2. Se envía un correo de **confirmación al usuario** ("hemos recibido tu
   solicitud, te responderemos lo antes posible"), con el texto y el remitente
   propios de cada web.

## Qué dice la documentación de Resend

- **Rate limit por defecto: 10 peticiones por segundo por equipo**, compartido
  entre todas las claves de API. Al pasarlo responde `429`. Se puede pedir un
  aumento al soporte. (Es posible que el "2 por segundo" que se recordaba fuera
  un límite anterior; no se comprobó cuándo cambió.)
- Un correo admite **hasta 50 destinatarios** en `to`. Varios propietarios en un
  solo correo cuentan como **una** petición.
- **API batch**: hasta 100 correos por petición, pero es **atómica** (si uno
  falla la validación, fallan todos) y no admite adjuntos.
- **Idempotency key**: evita duplicados al reintentar; caduca a las 24 horas y
  tiene un máximo de 256 caracteres.
- Pendiente de revisar: cuotas diarias/mensuales y número máximo de dominios
  según el plan de Resend (no consultado).

Con 2 correos por formulario se aguantan unos 5 formularios por segundo en el
peor caso, de sobra para webs de clientes normales.

## Estado actual del código

Ya existe (`src/services/email.ts`):

- `sendEmail` con `from`, `to` (string o lista, máx. 50), `replyTo` e
  `idempotencyKey`.
- Validación de formato de correos y `EmailError` (`VALIDATION` / `PROVIDER`).
- Tests del servicio (`npm test`).
- (El endpoint de prueba `POST /email/test` se eliminó en el paso 8.)

Falta:

- Configuración por cliente.
- Endpoint de formulario.
- Escapado de HTML del contenido del usuario.
- Protección anti-spam.

## Diseño propuesto

### Configuración por cliente

**Decisión tomada: la configuración vive en una base de datos Postgres en
Neon**, una fila por cliente. Todo lo relativo a la base de datos (conexión,
secretos, esquema SQL, advertencias y pasos) está en `docs/neon/`. La forma de
cada cliente, una vez cargada en el código (`src/services/clients.ts`), es:

```ts
type ClientConfig = {
  slug: string                 // 'cliente-a', va en la ruta; no cambia nunca
  name: string                 // nombre comercial
  status: 'active' | 'suspended'
  owners: string[]             // contactos, de 1 a 50; reciben los formularios
  origins: string[]            // ['https://dominioa.com', 'https://www.dominioa.com']
  forms: FormSettings | null   // null = el cliente no tiene formularios
}

type FormSettings = {
  from: string                 // 'Web A <hola@dominioa.com>'
  confirmation: { subject: string; text: string }
  turnstileSecret: string      // widget de Turnstile de este cliente
}
```

**Separación identidad / funcionalidad:** `clients` solo identifica al cliente
(`slug`, `name`, `phone` opcional, `status`, `created_at`). Lo que necesita cada
funcionalidad vive en su propia tabla (`client_form_settings` para formularios;
las futuras tendrán la suya). Así una web que solo lee datos se da de alta sin
remitente ni clave de Turnstile, y `/clients/:slug/forms` responde 404 para ella.
Contactos (`client_owners`) y orígenes (`client_origins`) son obligatorios para
todos. Un cliente `suspended` responde 403 en todas sus rutas. El Worker solo carga
lo que usa: `phone` y otros datos administrativos no se leen.

- Los destinatarios de los propietarios salen **siempre de esta configuración**,
  nunca del body de la petición.
- Validar que `owners` tenga entre 1 y el máximo permitido, con correos válidos.
- Los correos de los propietarios son datos personales: no van a git ni a
  `wrangler.toml`.

**Límite de propietarios: 50 por cliente**, el máximo que admite Resend por
correo. Es poco probable llegar a ese número, pero no cuesta tenerlo. Se define
en una única constante (`MAX_OWNERS`) usada por la validación y los tests.

### Base de datos (Neon)

Documentada aparte en [`docs/neon/`](neon/README.md): cómo se conecta desde el
Worker, secretos, advertencias y pasos de implementación. El SQL para crear y
recrear las tablas está en [`docs/neon/schema.sql`](neon/schema.sql).

### Rutas de clientes y CORS

**Regla general:** todo endpoint que llama la web de un cliente va bajo el prefijo
`/clients/:slug/...` y su CORS sale **siempre de la base de datos** (`client_origins`).
Esto vale para el formulario de contacto y para cualquier endpoint futuro:

```
POST /clients/:slug/forms      formulario de contacto (este plan)
/clients/:slug/newsletter      (futuro)
/clients/:slug/reservas        (futuro)
```

Un único middleware, `app.use('/clients/:slug/*', ...)`, resuelve el CORS de todas
esas rutas. Añadir una funcionalidad nueva es colgar la ruta de ese prefijo, sin
tocar `wrangler.toml`. Dar de alta un cliente o una web es insertar filas en Neon
(propietarios y orígenes). El prefijo `/clients/` es una convención; se puede cambiar
por otro antes de implementar.

**No hay CORS global ni `ALLOWED_ORIGINS`** (eliminados en el paso 8):

| Ruta | CORS |
| ---- | ---- |
| `/clients/:slug/*` (cualquier endpoint de cliente) | Base de datos (`client_origins`) |
| `/` | No necesita |
| Webhooks (los llama un servidor, no un navegador) | No interviene CORS |

**Desarrollo en local:** para probar desde `localhost`, insertar
`http://localhost:4321` (o el puerto que sea) como origen de un cliente de prueba
en la **rama de desarrollo** de Neon. Así producción no lo tiene.

**Implementado (paso 3b):** el CORS global de `src/index.ts` se salta las rutas
`/clients/*`, y el middleware `src/middleware/client-context.ts` (aplicado una
sola vez en `src/routes/clients.ts` con `routes.use('/:slug/*', ...)`) hace, por
cada petición, con **una sola consulta** a la base:

1. Carga el cliente por `slug` (404 si no existe, 503 si falla la base).
2. Si la petición trae `Origin`, debe coincidir **exactamente** con uno de los
   orígenes del cliente; si no, **403** y no se envía nada. Sin `Origin`
   (Postman, curl, servidores) pasa: CORS solo protege frente a navegadores.
3. Responde la petición previa `OPTIONS` (204) y añade las cabeceras CORS.

Un endpoint nuevo se registra en `src/routes/clients.ts` y recibe el cliente ya
cargado (`c.get('client')`) y el CORS ya resuelto, sin tocar `ALLOWED_ORIGINS`.

Consecuencia para el navegador: como el origen solo se puede verificar cuando el
cliente existe y la base responde, los errores **404 (cliente inexistente), 403
(origen no permitido) y 503 (base caída)** llegan **sin cabeceras CORS**, así que
la web los verá como un error de CORS y no podrá leer el mensaje. Es esperado.

El detalle del mecanismo está en `docs/neon/README.md`, sección "CORS por
cliente".

### Campos del formulario: genéricos

Los campos habituales son nombre, email, teléfono y mensaje, pero cada web puede
tener más, menos o distintos, y puede tener **varios formularios**. Por eso el
backend **no conoce los campos de antemano**: recibe un objeto JSON y pone en el
correo al propietario **todos los campos que lleguen**, sea cual sea su número o
nombre. Añadir o quitar un campo en la web de un cliente no requiere tocar el
backend ni la base de datos (no hay tabla de campos).

Lo único que el backend exige:

- **`email`**: obligatorio y con formato válido. Es el destinatario de la
  confirmación y el `replyTo` del correo al propietario.
- **Límites duros** (valores provisionales, se fijan al implementar): máximo 30
  campos, nombre de campo de hasta 50 caracteres, valor de hasta 5000, y un tope
  al tamaño total del cuerpo (p. ej. 50 KB).
- **Solo texto**: números y booleanos se convierten a texto; objetos y listas se
  rechazan con 400.
- **Todo escapado** en el correo: nombres de campo y valores.
- **Asunto fijo por cliente**, sin texto del usuario (salvo `_form`, ver abajo).
- **Respeta el orden** en que llegan los campos y **omite los vacíos**.

**Campos reservados:** cualquier clave que empiece por `_` es de uso interno, no
se muestra como dato del formulario y no puede usarse para otra cosa.

- `_form` (opcional): nombre del formulario del que viene el envío, para cuando
  una misma web tiene varios ("contacto", "presupuesto"...). Aparece en el cuerpo
  del correo y, **ya saneado**, en el asunto: solo letras, números, espacios,
  guion y guion bajo, hasta 50 caracteres; si no cumple, se ignora. Si falta, se
  usa un texto genérico.
- `cf-turnstile-response`: token de Turnstile (obligatorio, ver "Turnstile");
  no se incluye en el correo.

**Qué se pierde frente a validar campos en el servidor:** el backend no puede
exigir que teléfono o mensaje estén rellenos (eso lo valida el formulario en el
navegador y se puede saltar con Postman; lo peor que pasa es un correo
incompleto), y los nombres de los campos hacen de etiquetas, así que la web debe
usar nombres legibles. Si algún cliente necesitara validación en servidor, se
puede añadir entonces.

**Guías para quien desarrolla la web del cliente:** carpeta
[`guias-frontend/`](guias-frontend/README.md): `formularios.md` (este endpoint) y
`turnstile.md` (el widget, general para cualquier endpoint). Están escritas para
copiarlas al repo del frontend y no dependen de ningún framework. Cada vez que
cambie el contrato (campos reservados, límites, respuestas, URL) hay que
actualizarlas.

### Turnstile (anti-bots)

**Implementado (paso 6).** Un **widget de Cloudflare Turnstile por cliente**; la
clave secreta de cada uno vive en `client_form_settings.turnstile_secret` (Neon),
solo para los clientes con formularios. Razones de
elegir un widget por cliente y no uno compartido: el plan gratuito limita a 10
hostnames por widget (con `dominio.com` y `www` se agotaría con unos 5 clientes) y
20 widgets por cuenta; un widget propio da estadísticas separadas y permite
revocar uno sin afectar a los demás; y cambiarlo más tarde obligaría a tocar la
`sitekey` de cada web ya publicada.

Flujo en el endpoint, **después** de validar el formulario y **antes** de enviar
nada: se lee `cf-turnstile-response` del cuerpo y se verifica con la clave del
cliente (`src/services/turnstile.ts`). Va después de validar para que un error de
validación (400) no gaste el token, que es de un solo uso.

| Situación | Respuesta |
| --------- | --------- |
| Token válido | Continúa el envío |
| Token ausente, caducado, usado o inválido | `403` con `code: "TURNSTILE_FAILED"` |
| No se puede contactar con Cloudflare | `503` genérico |
| La clave secreta del cliente es inválida | `500` genérico (error de configuración, se registra) |

Un cliente con ajustes de formulario pero sin `turnstile_secret` es configuración
inválida (500), nunca un formulario sin protección en silencio. Un cliente sin
ajustes de formulario no tiene endpoint de formularios (404) ni necesita widget.

**Seguridad:** la clave secreta es un secreto: no se registra, no se devuelve y no
va en ningún correo (hay tests). Quien consiga `DATABASE_URL` las tendría todas;
si más adelante hiciera falta, se podrían cifrar con una clave guardada como
secreto del Worker.

**Claves de prueba** (documentación de Cloudflare): la secreta
`1x0000000000000000000000000000000AA` siempre valida, y **acepta cualquier token,
incluso uno inventado** (comprobado contra la API de Cloudflare: `token-falso` y el
token ficticio pasan igual). Una clave de prueba en producción deja ese cliente sin
protección real, porque cualquier envío pasaría: úsala solo en la rama `dev` o en
un cliente de pruebas que se borrará antes de salir a producción. Para probar que
un token malo se rechaza, usar la secreta de prueba que siempre falla,
`2x0000000000000000000000000000000AA` (responde `invalid-input-response`), o
quitar el campo del token (se rechaza sin consultar a Cloudflare).

Pendiente: el servidor podría comparar además el `hostname` que devuelve
Cloudflare con los orígenes del cliente; no se hace porque con las claves de
prueba no se conoce qué hostname devuelven.

### Endpoint

`POST /clients/:slug/forms`.

Flujo:

1. Identificar al cliente por el `slug` de la ruta; si no existe, 404; si está
   suspendido, 403. Si falla la base de datos, 503 genérico. Si el cliente no
   tiene formularios habilitados (`forms` es null), 404.
2. **Exigir `Content-Type: application/json`**; si no, 415. Es una decisión de
   seguridad: un POST "simple" (`text/plain`, formulario nativo) se envía sin la
   petición previa `OPTIONS` de CORS, y entonces cualquier web podría usar el
   formulario de un cliente. Con JSON, el navegador siempre hace esa petición
   previa y el CORS por cliente puede cerrar el paso. Consecuencia para el
   frontend: no vale un `<form>` nativo, hay que enviar con `fetch`.
3. Leer el cuerpo con un **tope en bytes** (413 si lo supera) y parsear el JSON
   (400 si no es válido).
4. Validar los campos del formulario y el `email` del usuario (400 con el motivo).
5. **Correo al propietario** (el importante): `to` = lista de propietarios,
   `replyTo` = email del usuario, contenido con los datos del formulario
   **escapados**. Si falla, 502 genérico y no se envía la confirmación.
6. **Correo de confirmación al usuario**: plantilla del cliente. Si falla, no
   hay que hacer fallar todo el formulario: el propietario ya recibió el
   contacto; se registra y se responde 200.
7. `idempotencyKey` para evitar duplicados si el navegador reintenta: **pendiente
   de decidir** cómo generarla (derivarla del contenido descartaría en silencio
   un segundo envío legítimo con el mismo texto).

Las respuestas de error son genéricas; la causa real va solo a los logs (ver la
regla `errors-and-logging.md`).

El CORS de este endpoint no lo gestiona el middleware global: ver "CORS: global
vs por cliente".

Se prefieren **dos envíos separados** frente al batch: al ser atómico, un
problema con el correo del usuario haría que el propietario perdiera el
contacto. Dos peticiones quedan muy por debajo de 10 por segundo.

### Límite de envíos

**Implementado (paso 7)** con el *binding* de **Rate Limiting de Cloudflare**
(`src/services/rate-limit.ts`; se declara en `wrangler.toml`, `[[ratelimits]]`,
y requiere Wrangler 4.36.0 o superior). Dos límites, ajustables solo en
`wrangler.toml`, sin tocar código:

| Límite | Clave | Valor | Para qué |
| ------ | ----- | ----- | -------- |
| Por visitante | `slug:IP` | 3 por minuto | Frena a un emisor abusivo |
| Por cliente | `slug` | 20 por minuto | Protege a cada cliente de una avalancha, venga de donde venga |

Respuesta al superarlo: `429` con `code: "RATE_LIMITED"` y `Retry-After: 60`.

**Dónde va en el flujo:** después de validar el formulario y **antes** de Turnstile.
Después de validar, para que peticiones inválidas no gasten el cupo de otros; antes
de Turnstile, para no llamar a Cloudflare por quien ya está limitado. Y se comprueba
**primero el de visitante**: si fuera al revés, una IP abusiva gastaría el cupo
compartido del cliente y bloquearía a sus usuarios legítimos.

**Limitaciones (documentación de Cloudflare):**
- Es **aproximado** ("permisivo, eventualmente consistente"): sirve para frenar
  abusos, no para contar con exactitud.
- El contador es **local a cada ubicación** de Cloudflare.
- El periodo solo puede ser 10 o 60 segundos (no "3 por hora").
- Cloudflare desaconseja usar solo la IP como clave (muchas personas comparten una);
  por eso la clave de visitante incluye el cliente y existe además el límite por cliente.

**Si el limitador falla** (o no está configurado) se deja pasar la petición y se
registra el error: preferimos no bloquear formularios legítimos; Turnstile sigue
protegiendo. Hay que mirar los logs si se sospecha que no está activo.

### Seguridad

- **Correo a terceros / spam:** el email de confirmación sale del campo `email`
  del formulario, el único destinatario que viene del navegador. Un atacante
  podría hacer que el backend envíe mensajes a un tercero desde el dominio del
  cliente. Mitigaciones:
  - Protección anti-bots (Turnstile de Cloudflare).
  - Límite de envíos (ver "Límite de envíos").
  - Confirmación **sin texto libre del usuario** (como mucho su nombre ya
    sanitizado).
- **CORS no basta:** solo protege frente a navegadores; Postman o curl lo
  ignoran.
- **`Content-Type: application/json` obligatorio (415):** sin esto, CORS no
  protegería ni siquiera frente a navegadores (los POST "simples" no hacen la
  petición previa). Ver el flujo del endpoint.
- **HTML:** escapar todo lo que escribe el usuario antes de meterlo en el correo
  del propietario (evita inyección de enlaces y HTML).
- **Cabeceras:** no poner texto libre del usuario en el asunto sin quitar saltos
  de línea.

## Decisiones pendientes

1. ~~¿Dónde se guarda la configuración de clientes?~~ **Resuelta: base de datos
   en Neon.**
2. ~~¿Qué campos tiene el formulario?~~ **Resuelta:** los habituales son
   nombre, email, teléfono y mensaje, pero **cambian según la web de cada
   cliente**. El backend acepta campos genéricos (solo `email` es obligatorio,
   con límites duros) y un campo reservado `_form` para distinguir formularios.
   Ver "Campos del formulario: genéricos".
3. ~~¿Se añade Turnstile desde el principio?~~ **Resuelta: no.** Primero se dejó
   el formulario funcionando sin Turnstile y se añadió después, en un paso
   aparte, para poder ver cómo se comporta antes y después (es la primera vez
   que se usa). ~~¿Widget compartido o por cliente?~~ **Resuelta: uno por
   cliente** (ver "Turnstile (anti-bots)").
4. ~~¿`ALLOWED_ORIGINS` global o por cliente?~~ **Resuelta:** los endpoints de
   clientes (`/clients/:slug/*`) toman siempre los orígenes de la tabla
   `client_origins`; `ALLOWED_ORIGINS` no se usa para ellos. Hasta que exista la
   base de datos sigue en `wrangler.toml` (se edita y un push despliega). Ver
   "Rutas de clientes y CORS".
5. ~~¿Máximo de propietarios por cliente?~~ **Resuelta: 50.**

## Pasos de implementación (cuando se decida)

0. Base de datos: seguir los pasos de `docs/neon/README.md`.
1. Tipos y carga/validación de la configuración de clientes desde la base
   (de 1 a `MAX_OWNERS` = 50 propietarios).
2. Función para escapar HTML y construir los correos (propietario y
   confirmación).
3. Endpoint `POST /clients/:slug/forms` con validación de campos.
3b. **CORS por cliente** *(hecho)*: `src/index.ts` excluye `/clients/*` del CORS
   global y `src/middleware/client-context.ts` resuelve el CORS por cliente
   (también en `OPTIONS`). Dar de alta un cliente nuevo, o añadir un endpoint
   nuevo bajo `/clients/:slug/`, no requiere tocar `ALLOWED_ORIGINS`.
4. Tests: CORS (origen del cliente permitido, origen de otro cliente rechazado,
   `OPTIONS` previo correcto, `/clients/*` no afectado por `ALLOWED_ORIGINS`),
   cliente desconocido, `email` ausente o inválido, límites (nº de campos, longitud
   de nombre y valor, tamaño total), valores no textuales rechazados, campos
   reservados `_...` no mostrados, `_form` saneado, orden de campos y vacíos
   omitidos, escapado de HTML, más de 50 propietarios
   rechazado, fallo de la confirmación sin fallar el formulario, idempotencia.
5. **Comprobar que todo funciona de punta a punta sin Turnstile** (con un cliente
   de prueba cuyo propietario sea tu propio correo; no dar la URL a clientes
   reales todavía, porque sin anti-bots el endpoint se puede usar para spam).
6. **Turnstile** *(hecho en código; pendiente de probar)*, en un paso aparte.
   Antes de probarlo hay que ejecutar la migración
   `docs/neon/migrations/001-identity-and-form-settings.sql` en cada rama de Neon. Probar
   el endpoint antes y después del cambio para ver exactamente qué aporta.
7. **Límite de envíos** *(hecho)*, en un paso aparte: ver "Límite de envíos".
8. **Retirar `/email/test`** *(hecho)*. Se eliminó el endpoint, el CORS global y
   `ALLOWED_ORIGINS`; las variables `EMAIL_TEST_TO` y `EMAIL_FROM` ya no existen:
   el remitente es obligatorio en cada envío y lo define cada cliente
   (`client_form_settings.from_address`). Los secretos del Worker son solo
   `RESEND_API_KEY` y `DATABASE_URL`.
9. **Reglas para agentes** *(hecho)*: ver sección siguiente.

## Reglas para agentes

**Hecho (paso 9).** Las convenciones están escritas donde los agentes de IA las leen
automáticamente, para que no dependan de la memoria de nadie.

**Dónde:** `.claude/rules/`, la carpeta de Claude Code para instrucciones del
proyecto divididas en un archivo por tema. Según su documentación, las reglas sin
`paths:` se cargan al empezar la sesión, y las que llevan `paths:` en la cabecera
YAML solo cuando Claude lee o edita un archivo que coincide, para no gastar
contexto de más. Son guía, no se hacen cumplir a la fuerza (para eso están los
hooks y los permisos).

Nota: si también se usa otro agente (por ejemplo el de Cursor), tiene su propia
carpeta (`.cursor/rules/`); no se ha comprobado aquí. Si hace falta, se puede
mantener `AGENTS.md` o duplicar lo esencial.

**Archivos** (uno por tema, cortos, con el porqué de cada regla). Todos creados en
`.claude/rules/`:

| Archivo | Qué recoge |
| ------- | ---------- |
| `client-endpoints.md` (`paths: src/routes/**`) | **Ya creada** en `.claude/rules/`. Todo endpoint que llama la web de un cliente va bajo `/clients/:slug/...`; su CORS sale de `client_origins` (no hay CORS global ni `ALLOWED_ORIGINS`); todo POST de cliente exige `Content-Type: application/json` (415 si no) y lee el cuerpo con tope de bytes; todo endpoint de formulario verifica Turnstile con la clave del propio cliente (403 `TURNSTILE_FAILED`); si cambia el contrato del endpoint (campos reservados, límites, respuestas), actualizar las guías de `docs/guias-frontend/` |
| `email.md` (`paths: src/services/email*, form-emails*, src/routes/**`) | **Ya creada.** Todo envío pasa por `src/services/email.ts`, nunca se llama a Resend directamente; los destinatarios de propietarios salen de la configuración, nunca del body; escapar el HTML de lo que escribe el usuario; dos envíos separados (propietario primero) en lugar de batch; `idempotencyKey` |
| `database.md` (`paths: src/services/clients*.ts, docs/neon/**`) | **Ya creada** en `.claude/rules/`. Consultas parametrizadas; todo cambio de esquema = `schema.sql` + migración numerada + README; migración en producción antes que el código; `clients` solo identidad; el Worker carga solo lo que usa; con datos sensibles, rol limitado para el Worker; un rol por proyecto |
| `secrets-and-config.md` (`paths: wrangler.toml, .dev.vars*, src/types.ts, src/index.ts`) | **Ya creada.** Secretos solo en `.dev.vars` y en el dashboard o `wrangler secret put`, nunca en `wrangler.toml` ni en git; no secretos en `[vars]`; al añadir una variable, actualizar `.dev.vars.example` y `Bindings` en `src/types.ts` |
| `errors-and-logging.md` (`paths: src/**/*.ts`) | **Ya creada** en `.claude/rules/`. Los servicios lanzan error propio con `code` y adjuntan siempre el original como `cause`; se registra la causa real con `console.error`; la respuesta HTTP es genérica; nunca secretos ni mensajes de usuarios en los logs |
| `security.md` (`paths: src/**/*.ts`) | **Ya creada.** Validar y limitar la longitud de todo input; CORS no sustituye a Turnstile ni a los límites de envío; no poner texto libre del usuario en el asunto sin quitar saltos de línea |
| `conventions.md` (sin `paths`: se carga siempre) | **Ya creada.** Documentos y comentarios en español; archivos en UTF-8 (el README ya se rompió una vez por la codificación); cada servicio nuevo lleva tests con Vitest; ejecutar `npm run typecheck` y `npm test` antes de dar algo por terminado; **un commit por funcionalidad terminada y con los tests en verde** (nunca mezclar dos funcionalidades; no hacer push sin pedirlo, porque un push a `main` despliega) |

Cada regla se escribió contra el código ya implementado. Si el código cambia, la
regla se actualiza en el mismo cambio (ver `conventions.md`).
