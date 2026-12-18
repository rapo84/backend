# Guía: formularios de contacto que envían correos con el backend

Documento para quien desarrolla la **web de un cliente**. Explica lo necesario
para que sus formularios funcionen con el backend de correos. No hace falta
conocer el código del backend.

> **Estado:** el backend de este formulario está implementado y probado en local.
> Lo marcado como *(provisional)* puede cambiar; confirmarlo con quien administra
> el backend antes de dar la web por terminada.
>
> Este formulario está protegido con **Cloudflare Turnstile** (anti-bots). El
> detalle del widget está en [`turnstile.md`](turnstile.md); aquí tienes lo mínimo
> y un ejemplo completo.

## Qué hace el backend

Cuando un usuario envía el formulario de la web:

1. El **propietario de la web** recibe un correo con **todos los datos** que
   rellenó el usuario. Al responder a ese correo, la respuesta va directamente al
   usuario.
2. El **usuario** recibe un correo de confirmación ("hemos recibido tu
   solicitud…"), con el texto propio de esa web.

La web **no elige** a quién se envía nada: los destinatarios, el remitente y el
texto de la confirmación están configurados en el backend para cada cliente.

## Lo que necesitas antes de empezar

Pídele estas cosas a quien administra el backend:

| Dato | Para qué |
| ---- | -------- |
| **URL base del backend** | Ej. `https://backend.TU-SUBDOMINIO.workers.dev` |
| **`slug` del cliente** | Identifica a ese cliente. Ej. `cliente-a` |
| **`sitekey` de Turnstile del cliente** | Clave **pública** del widget anti-bots de ese cliente (ver `turnstile.md`) |
| **Que registre los orígenes de la web** | Sin esto, el navegador bloqueará las peticiones |
| **Que registre los dominios en el widget** | Sin esto, el widget no se mostrará |

Orígenes a registrar (todos los que se vayan a usar):

- Producción: `https://dominio.com` y, si aplica, `https://www.dominio.com`.
- Pruebas o staging, si existen.
- Desarrollo local, por ejemplo `http://localhost:4321` (se registra solo en el
  entorno de desarrollo del backend).

Un origen es **esquema + dominio (+ puerto), sin barra final ni ruta**:
`https://dominio.com` es correcto; `https://dominio.com/` no. Y `dominio.com` y
`www.dominio.com` son orígenes distintos.

## El endpoint

```
POST {URL_BASE}/clients/{slug}/forms
Content-Type: application/json
```

> **Importante: `Content-Type: application/json` es obligatorio.** Si falta o es
> otro (`text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data`),
> el backend responde **415** y no envía nada. Esto significa que **un `<form>`
> HTML con `action` y `method="post"` enviado de forma nativa NO funciona**: hay
> que enviarlo con JavaScript (`fetch`), como en el ejemplo de más abajo. La
> razón es de seguridad: con JSON, el navegador hace antes una comprobación previa
> (CORS) que impide que otra web use el formulario de este cliente.

El cuerpo es **un objeto JSON plano**: cada clave es un campo del formulario y
cada valor es su contenido.

```json
{
  "Nombre": "Ana Pérez",
  "email": "ana@ejemplo.com",
  "Teléfono": "600 123 456",
  "Mensaje": "Quisiera un presupuesto para una reforma.",
  "_form": "presupuesto"
}
```

## Reglas de los campos

**Puedes enviar los campos que quieras**, los que necesite esa web: más, menos o
distintos de este ejemplo. El backend no los conoce de antemano y los incluye
todos en el correo al propietario. Lo único que importa:

1. **`email` es obligatorio** y debe ser un correo válido. Se escribe en
   minúsculas, exactamente `email`. Es la dirección a la que llega la
   confirmación y a la que responderá el propietario.
2. **El nombre de cada campo es la etiqueta que verá el propietario.** Si envías
   `tel`, el correo dirá "tel". Usa nombres legibles: `Nombre`, `Teléfono`,
   `Mensaje`, `Empresa`…
3. **Solo texto.** Los números y los booleanos se convierten a texto. Los objetos
   y las listas **se rechazan** (error 400). Si tienes casillas múltiples, únelas
   tú en un texto: `"Opción A, Opción C"`.
4. **Los campos vacíos no aparecen** en el correo *(provisional)*. El orden de
   los campos del correo es el orden en que los envías.
5. **Límites** *(provisionales)*: máximo 30 campos; nombre de campo de hasta 50
   caracteres; valor de hasta 5000 caracteres; cuerpo total de hasta 50 KB. Si se
   superan, el backend responde 400.
6. **El backend no valida que un campo esté rellenado**, salvo `email`. Si el
   teléfono o el mensaje son obligatorios para esa web, valídalo en el navegador
   (atributo `required`, comprobaciones propias…).

### Campos reservados

Cualquier clave que **empiece por `_`** es de uso interno: no se muestra como dato
del formulario. No uses nombres que empiecen por `_` para campos normales.

| Campo | Para qué |
| ----- | -------- |
| `_form` | **Opcional.** Nombre del formulario del que viene el envío, útil cuando la web tiene varios (`contacto`, `presupuesto`, `newsletter`…). Aparece en el correo para que el propietario sepa de cuál viene |

Reglas de `_form`: solo letras, números, espacios, guion y guion bajo, hasta 50
caracteres. Si no las cumple, se ignora. Si no se envía, el correo usa un texto
genérico. **Recomendación:** pon siempre un `_form` distinto en cada formulario de
la web.

### Turnstile: `cf-turnstile-response` (obligatorio)

El campo **`cf-turnstile-response`** lleva el token del widget de Turnstile y es
**obligatorio**: sin él (o con un token caducado, usado o inválido) el backend
responde `403` con `code: "TURNSTILE_FAILED"` y no envía nada. No se muestra en el
correo.

Si el widget está **dentro del `<form>`** y recoges los datos con `FormData`, el
campo se añade solo. Mira el ejemplo de abajo y `turnstile.md`.

## Ejemplo completo

### HTML

```html
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>

<form id="form-contacto">
  <input type="text"  name="Nombre"   required />
  <input type="email" name="email"    required />
  <input type="tel"   name="Teléfono" />
  <textarea           name="Mensaje"  required></textarea>
  <input type="hidden" name="_form" value="contacto" />

  <!-- Widget anti-bots: DENTRO del form. Añade solo el campo cf-turnstile-response -->
  <div class="cf-turnstile" data-sitekey="TU_SITEKEY"></div>

  <button type="submit">Enviar</button>
  <p id="estado" role="status"></p>
</form>
```

### JavaScript

```js
const API = 'https://backend.TU-SUBDOMINIO.workers.dev'
const SLUG = 'cliente-a'

const form = document.getElementById('form-contacto')
const estado = document.getElementById('estado')

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  const boton = form.querySelector('button[type="submit"]')
  boton.disabled = true // evita envíos duplicados por doble clic
  estado.textContent = 'Enviando…'

  // Convierte los campos del formulario en un objeto plano { nombre: valor }
  // (incluye 'cf-turnstile-response', que añade el widget de Turnstile)
  const datos = Object.fromEntries(new FormData(form))

  if (!datos['cf-turnstile-response']) {
    estado.textContent = 'Espera un momento, estamos verificando…'
    boton.disabled = false
    return
  }

  try {
    const res = await fetch(`${API}/clients/${SLUG}/forms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos),
    })

    if (res.ok) {
      estado.textContent = 'Gracias, hemos recibido tu solicitud.'
      form.reset()
      window.turnstile?.reset() // el token es de un solo uso: pide uno nuevo
    } else {
      const data = await res.json().catch(() => ({}))
      estado.textContent = data.error ?? 'No se pudo enviar. Inténtalo de nuevo.'
      boton.disabled = false
      if (data.code === 'TURNSTILE_FAILED') window.turnstile?.reset()
    }
  } catch {
    estado.textContent = 'Error de conexión. Inténtalo de nuevo.'
    boton.disabled = false
  }
})
```

Notas sobre el ejemplo:

- `Object.fromEntries(new FormData(form))` **solo sirve para campos de un único
  valor**. Con casillas múltiples (`checkbox` con el mismo `name`) se queda con
  una sola; únelas tú antes de enviar.
- No es necesario que el formulario tenga `action` ni `method`: se envía por
  JavaScript.
- Es importante **no reenviar automáticamente** si falla: el propietario podría
  recibir el mismo correo varias veces.
- En desarrollo usa una `sitekey` **de prueba** (ver `turnstile.md`) y pide que el
  backend de desarrollo use la clave secreta de prueba correspondiente.

## Respuestas del backend *(provisional)*

| Código | Significado | Cuerpo |
| ------ | ----------- | ------ |
| `200` | Recibido y enviado al propietario | `{ "ok": true }` |
| `400` | Datos inválidos: falta `email`, `email` mal formado, valor que no es texto, límites superados | `{ "error": "..." }` |
| `403` | El origen de la web no está registrado para este cliente *(desde un navegador se ve como error de CORS)* | `{ "error": "Origen no permitido" }` |
| `403` | **Turnstile** no ha podido verificar el token (falta, caducado, usado o inválido). Reinicia el widget y reintenta | `{ "error": "...", "code": "TURNSTILE_FAILED" }` |
| `404` | El `slug` no existe, o ese cliente no tiene los formularios habilitados | `{ "error": "Cliente no encontrado" }` o `{ "error": "Formulario no habilitado para este cliente" }` |
| `403` | El cliente está suspendido *(desde un navegador se ve como error de CORS)* | `{ "error": "Cliente no disponible" }` |
| `413` | El cuerpo enviado es demasiado grande | `{ "error": "..." }` |
| `415` | Falta `Content-Type: application/json` | `{ "error": "..." }` |
| `429` | Demasiados envíos seguidos *(provisional)*: se ha superado el límite del visitante o del cliente. Espera un minuto | `{ "error": "...", "code": "RATE_LIMITED" }` y cabecera `Retry-After: 60` |
| `502` | El servicio de correo falló | `{ "error": "..." }` |
| `503` | El backend no pudo consultar su base de datos o contactar con Turnstile; reintentar más tarde | `{ "error": "..." }` |
| `500` | Error interno del backend | `{ "error": "Error interno" }` |

Muestra al usuario un mensaje amable en todos los casos de error; no enseñes el
texto técnico tal cual.

El `200` significa que el correo **se ha entregado al servicio de envío**, no que
ya esté en la bandeja del propietario.

## Si algo falla

- **El navegador dice "CORS" o la petición se bloquea:** el origen de la web no
  está registrado en el backend, o está mal escrito (barra final, `www` de más o
  de menos, `http` en lugar de `https`). Pide que lo revisen. Ojo: desde un
  navegador, un `slug` incorrecto (404), un origen no registrado (403) y un fallo
  temporal de la base de datos del backend (503) **se ven igual**, como un error
  de CORS sin mensaje. Para distinguirlos, prueba la misma petición con Postman o
  curl (sin cabecera `Origin`), donde sí se ve el mensaje.
- **403 con `code: "TURNSTILE_FAILED"`:** el token del widget falta, caducó (dura 5
  minutos), ya se usó o es inválido. Reinicia el widget (`turnstile.reset()`) y
  reintenta. Ver `turnstile.md`.
- **429 con `code: "RATE_LIMITED"`:** se enviaron demasiados formularios en poco
  tiempo *(límites provisionales: unos 3 por minuto por visitante y unos 20 por
  minuto en total por cliente)*. Muestra un mensaje amable ("inténtalo de nuevo en
  un minuto") y no reintentes automáticamente. El límite es aproximado y se aplica
  por ubicación de Cloudflare. Si ocurre en pruebas, espera un minuto.
- **404:** el `slug` está mal escrito o no existe, o ese cliente no tiene los
  formularios habilitados (pide que los activen).
- **415:** falta la cabecera `Content-Type: application/json`, o se está enviando
  el formulario de forma nativa (sin `fetch`). Ver el aviso de la sección "El
  endpoint".
- **400:** abre la pestaña Red de las herramientas de desarrollo y mira el campo
  `error` de la respuesta. Lo más habitual es un `email` vacío o inválido.
- **El correo no llega al propietario:** revisar spam. Si no está, pedir a quien
  administra el backend que lo compruebe en su servicio de envío.

## Seguridad: qué no hacer

- No pongas en el frontend **ninguna clave ni secreto**. La `sitekey` de Turnstile
  es pública y sí puede estar en el código; la clave **secreta** nunca. El
  backend no necesita nada sensible de la web.
- No envíes destinatarios, remitentes ni asuntos desde la web: el backend no los
  usa como tales (un campo llamado `to` solo aparecería como un dato más en el
  correo). Quien recibe el correo lo decide el backend.
- No muestres en pantalla el texto de error técnico que devuelva el backend.
