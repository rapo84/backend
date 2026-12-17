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
- Endpoint de prueba `POST /email/test`, que siempre envía a `EMAIL_TEST_TO`.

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
cada cliente, una vez cargada en el código, sería:

```ts
type ClientConfig = {
  slug: string                 // 'cliente-a', va en la ruta
  from: string                 // 'Web A <hola@dominioa.com>'
  owners: string[]             // de 1 a 50
  origin: string               // 'https://dominioa.com'
  confirmation: { subject: string; text: string }
}
```

- Los destinatarios de los propietarios salen **siempre de esta configuración**,
  nunca del body de la petición.
- Validar que `owners` tenga entre 1 y el máximo permitido, con correos válidos.
- Los correos de los propietarios son datos personales: no van a git ni a
  `wrangler.toml`.

**Límite de propietarios: 50 por cliente**, el máximo que admite Resend por
correo. Es poco probable llegar a ese número, pero no cuesta tenerlo. Se define
en una única constante (`MAX_OWNERS`) usada por la validación y los tests.

## Base de datos (Neon)

Documentada aparte en [`docs/neon/`](neon/README.md): cómo se conecta desde el
Worker, secretos, advertencias y pasos de implementación. El SQL para crear y
recrear las tablas está en [`docs/neon/schema.sql`](neon/schema.sql).

### Endpoint

`POST /forms/:clienteId` (nombre provisional).

Flujo:

1. Identificar al cliente por el id de la ruta; si no existe, 404.
2. Validar los campos del formulario y el `email` del usuario.
3. **Correo al propietario** (el importante): `to` = lista de propietarios,
   `replyTo` = email del usuario, contenido con los datos del formulario
   **escapados**.
4. **Correo de confirmación al usuario**: plantilla del cliente. Si falla, no
   hay que hacer fallar todo el formulario: el propietario ya recibió el
   contacto.
5. Usar `idempotencyKey` para evitar duplicados si el navegador reintenta.

Se prefieren **dos envíos separados** frente al batch: al ser atómico, un
problema con el correo del usuario haría que el propietario perdiera el
contacto. Dos peticiones quedan muy por debajo de 10 por segundo.

### Seguridad

- **Correo a terceros / spam:** el email de confirmación sale del campo `email`
  del formulario, el único destinatario que viene del navegador. Un atacante
  podría hacer que el backend envíe mensajes a un tercero desde el dominio del
  cliente. Mitigaciones:
  - Protección anti-bots (Turnstile de Cloudflare).
  - Límite de envíos por IP y por correo.
  - Confirmación **sin texto libre del usuario** (como mucho su nombre ya
    sanitizado).
- **CORS no basta:** solo protege frente a navegadores; Postman o curl lo
  ignoran.
- **HTML:** escapar todo lo que escribe el usuario antes de meterlo en el correo
  del propietario (evita inyección de enlaces y HTML).
- **Cabeceras:** no poner texto libre del usuario en el asunto sin quitar saltos
  de línea.

## Decisiones pendientes

1. ~~¿Dónde se guarda la configuración de clientes?~~ **Resuelta: base de datos
   en Neon.**
2. ¿Qué campos tiene el formulario? (nombre, email, mensaje, teléfono...) ¿Es el
   mismo para todos los clientes o cambia por web?
3. ¿Se añade Turnstile desde el principio o se deja funcionando primero y se
   añade después?
4. ¿`ALLOWED_ORIGINS` sigue siendo global o se separa por cliente? Con la base
   de datos podría salir de la columna `origin` (CORS dinámico por cliente).
5. ~~¿Máximo de propietarios por cliente?~~ **Resuelta: 50.**

## Pasos de implementación (cuando se decida)

0. Base de datos: seguir los pasos de `docs/neon/README.md`.
1. Tipos y carga/validación de la configuración de clientes desde la base
   (de 1 a `MAX_OWNERS` = 50 propietarios).
2. Función para escapar HTML y construir los correos (propietario y
   confirmación).
3. Endpoint `POST /forms/:clienteId` con validación de campos.
4. Tests: cliente desconocido, campos inválidos, escapado de HTML, más de 50 propietarios
   rechazado, fallo de la confirmación sin fallar el formulario, idempotencia.
5. Anti-spam (Turnstile) y límite de envíos.
6. Retirar o proteger `/email/test` antes de producción.
