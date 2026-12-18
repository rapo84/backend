---
paths:
  - "src/services/email*.ts"
  - "src/services/form-emails*.ts"
  - "src/routes/**/*.ts"
---

# Correo (Resend)

## Reglas

1. **Todo envío pasa por `src/services/email.ts`** (`createEmailService(env).sendEmail`).
   Nada más importa `resend` ni habla con su API.
2. **El remitente es obligatorio en cada llamada** (`from`) y lo define el cliente
   (`client.forms.from`). No hay remitente global por defecto ni variable `EMAIL_FROM`.
3. **Los destinatarios de los propietarios salen siempre de la configuración del
   cliente** (`client.owners`), nunca del cuerpo de la petición. La única dirección que
   viene del navegador es la de quien rellena el formulario, y solo recibe la
   confirmación.
4. **Todo lo que escribe el usuario se escapa al HTML** (`escapeHtml`, y `toHtml` si
   hay saltos de línea) antes de meterlo en un correo, tanto nombres de campo como
   valores. El correo de texto plano lleva los valores tal cual.
5. **La confirmación al usuario no contiene texto libre suyo**: solo la plantilla del
   cliente.
6. **El asunto nunca lleva texto libre del usuario.** La única excepción es `_form`,
   y solo ya saneado (letras, números, espacios, guion y guion bajo, hasta 50
   caracteres). Los asuntos de plantilla se dejan en una sola línea.
7. **Dos envíos separados, el del propietario primero**; no usar la API *batch* de
   Resend: es atómica, y un problema con el correo del usuario haría que el
   propietario perdiera el contacto. Si falla la confirmación, el formulario no falla
   (se registra).
8. **Los errores se convierten en `EmailError`** con `code` (`VALIDATION` o `PROVIDER`)
   y el original como `cause` (ver `errors-and-logging.md`).
9. **Los tests simulan a Resend** con el cliente inyectable (`EmailClient`); ninguna
   prueba automática envía correos reales.

## Límites de Resend a tener presentes (documentación de Resend)

- Un correo admite hasta **50 destinatarios** (por eso `MAX_OWNERS = 50`).
- El límite por defecto es **10 peticiones por segundo por equipo**, compartido entre
  todas las claves de API; pasarlo da un `429`.
- Las *idempotency keys* caducan a las 24 horas y tienen un máximo de 256 caracteres.
  Pendiente de decidir cómo generarlas: derivarlas del contenido descartaría en
  silencio un segundo envío legítimo con el mismo texto.

## Por qué

Una única capa de envío permite probarlo todo sin red y garantiza el escapado y los
límites en un solo sitio. Un remitente por cliente evita enviar desde un dominio que
no es el suyo. Y no confiar en destinatarios del cuerpo evita que el backend se use
para enviar correo a terceros.
