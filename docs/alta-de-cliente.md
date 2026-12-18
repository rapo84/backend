# Alta de un cliente nuevo

Guía paso a paso para cuando un cliente te pide una web nueva y hay que dejar todo
listo en este backend. Sirve también como **lista de comprobación** de lo que hace
falta para que funcionen las funcionalidades del repo.

> **Mantenimiento:** cada vez que se añada una funcionalidad nueva al backend
> (newsletter, reservas...), hay que añadir a este documento lo que necesita un
> cliente para usarla. Ver [Funcionalidades](#funcionalidades-y-qué-necesita-cada-una).

## Resumen

```
1. Datos del cliente          ──► reunir la información
2. Resend                     ──► verificar el dominio del remitente (si no se verifica un dominio se una el generico de @sorotechnology.es)
3. Turnstile (Cloudflare)     ──► crear el widget del cliente
4. Neon (base de datos)       ──► dar de alta al cliente (primero dev, luego producción)
5. Probar                     ──► Postman / curl, y después la web real
6. Entregar al frontend       ──► slug, sitekey, URL y las guías
```

Orden recomendado: **dev antes que producción**, y no entregar nada al frontend hasta
que la prueba de producción funcione.

## 0. Antes de empezar: lo que necesitas del cliente

| Dato | Ejemplo | Para qué |
| ---- | ------- | -------- |
| Nombre comercial | `Cliente A S.L.` | `clients.name` |
| `slug` | `cliente-a` | Identificador en las URLs. Solo minúsculas, números y guiones; **no se cambia nunca** porque queda escrito en la web del cliente |
| Teléfono de contacto | `600 123 456` | `clients.phone` (opcional, administrativo) |
| Correo(s) de contacto | `contacto@dominioa.com` | `client_owners`. **Al menos uno**, hasta 50. Reciben los formularios |
| Dominios de la web | `dominioa.com`, `www.dominioa.com` | Orígenes (CORS) y hostnames del widget. Incluye staging si existe |
| Dominio del remitente | `dominioa.com` | Debe verificarse en Resend |
| ¿Qué funcionalidades usa? | formularios | Decide qué filas se crean (ver el final) |

**Elige bien el `slug`:** corto, legible y definitivo (`cliente-a`, no `cliente-a-2026`).

## 1. Resend: verificar el dominio del remitente

El correo sale desde una dirección del dominio del cliente (por ejemplo
`Web A <hola@dominioa.com>`). Resend solo envía desde **dominios verificados**.

1. En el panel de Resend, añade el dominio del cliente.
2. Resend te da unos registros DNS (los de verificación de remitente, como SPF y DKIM).
   Hay que crearlos en el DNS del dominio del cliente: **lo hace quien gestione su
   DNS**, así que pídeselo con antelación; puede tardar.
3. Espera a que Resend marque el dominio como verificado.
4. Decide la dirección del remitente: `Nombre visible <hola@dominioa.com>`.

Cuidados:
- Sin dominio verificado, el formulario responderá **502** al intentar enviar.
- `onboarding@resend.dev` solo sirve para pruebas, y con él solo se puede enviar al
  correo de tu propia cuenta de Resend.
- No he comprobado si tu plan de Resend limita el número de dominios: míralo antes de
  prometerle muchos clientes.

## 2. Turnstile: crear el widget del cliente

Un **widget por cliente**: su clave secreta va en la base de datos y su clave pública
se la das al frontend. (Por qué uno por cliente: ver `plan-formularios-email.md`,
sección "Turnstile".)

1. En el dashboard de Cloudflare, abre **Turnstile** y crea un widget nuevo. (Los
   nombres exactos de las opciones pueden cambiar; esto es lo que hay que configurar.)
2. **Nombre:** algo reconocible, por ejemplo `cliente-a`.
3. **Hostnames:** los dominios de la web **tal cual, sin `https://` ni barra**:
   `dominioa.com` y `www.dominioa.com`. Añade los dos por separado y comprueba al
   probar que funciona en ambos. Un widget admite hasta **10 hostnames** en el plan
   gratuito.
4. **Modo:** *Managed* (recomendado): normalmente no se ve nada, y solo si Cloudflare
   sospecha aparece una casilla. Si eliges *Invisible*, el cliente debe mencionar el
   *Turnstile Privacy Addendum* de Cloudflare en su política de privacidad.
5. Al crearlo, Cloudflare te da dos claves:
   - **Site key** (pública): va al frontend.
   - **Secret key** (secreta): va a la base de datos. **No la pegues en chats, correos
     ni documentos**; guárdala en tu gestor de contraseñas.

Límites del plan gratuito: **20 widgets por cuenta** y 10 hostnames por widget. Con un
widget por cliente, ese es el tope de clientes antes de pasar a un plan superior.

**Para desarrollo local no se crea ningún widget real:** se usan las claves de prueba
de Cloudflare. Ver [Pruebas](#5-probar).

## 3. Neon: dar de alta al cliente

Hazlo **primero en la rama `dev`** (con valores de prueba) y después en la rama de
**producción** (con los reales). En el editor SQL de Neon, **comprobando arriba qué
rama está seleccionada**.

### Plantilla: cliente con formularios

Sustituye los valores entre `<...>`. Inserta cliente, contactos, orígenes y ajustes de
formulario **de una vez**:

```sql
with c as (
  insert into clients (slug, name, phone)
  values ('<slug>', '<Nombre comercial>', null)        -- phone es opcional
  returning id
), o as (
  insert into client_owners (client_id, email)
  select id, unnest(array['<contacto1@dominio.com>']) from c   -- 1 a 50 correos
), g as (
  insert into client_origins (client_id, origin)
  select id, unnest(array[
    'https://<dominio.com>',
    'https://www.<dominio.com>'
  ]) from c
)
insert into client_form_settings
  (client_id, from_address, confirmation_subject, confirmation_text, turnstile_secret)
select id,
       '<Nombre visible> <hola@dominio.com>',
       'Hemos recibido tu solicitud',
       'Gracias por escribirnos. Te responderemos lo antes posible.',
       '<SECRET KEY del widget de este cliente>'
from c;
```

### Valores según la rama

| Campo | Rama `dev` | Producción |
| ----- | ---------- | ---------- |
| `origins` | Incluye `http://localhost:4321` (o el puerto que use el frontend) | **Solo** los dominios reales; **sin `localhost`** |
| `from_address` | `Prueba <onboarding@resend.dev>` si el dominio aún no está verificado | El del dominio verificado |
| `turnstile_secret` | `1x0000000000000000000000000000000AA` (clave de prueba) | La secret key **real** del widget |
| `owners` | Tu propio correo | Los reales del cliente |

⚠️ **La clave secreta de prueba `1x…AA` valida cualquier token**, así que un cliente
con ella en producción **no tiene protección anti-bots**. Nunca en producción.

### Reglas de formato (la base las exige)

- `slug`: minúsculas, números y guiones; sin guion al principio ni al final; hasta 50.
- Orígenes: `https://dominio.com`, **sin barra final ni ruta**. `dominio.com` y
  `www.dominio.com` son orígenes distintos, y `http` y `https` también.
- Al menos 1 contacto y como máximo 50, con formato de correo válido.

### Cliente sin formularios

Si la web del cliente solo lee datos y no tiene formulario, omite el último `insert`
(`client_form_settings`) y **no hace falta widget de Turnstile ni dominio en Resend**.
Un cliente sin fila de formularios responde 404 en `/forms`, y el resto de sus rutas
funciona.

### Comprobar que quedó bien

```sql
select c.slug, c.name, c.status,
       (select count(*) from client_owners  where client_id = c.id) as contactos,
       (select count(*) from client_origins where client_id = c.id) as origenes,
       exists (select 1 from client_form_settings where client_id = c.id) as con_formularios
from clients c
where c.slug = '<slug>';
```

(No selecciono la clave secreta a propósito.)

## 4. Cloudflare: lo que ya debe estar a nivel de Worker

No se hace por cliente, pero conviene confirmar la primera vez:

- Secretos del Worker en producción: `RESEND_API_KEY` y `DATABASE_URL` (la cadena de
  la rama de **producción** de Neon).
- El esquema (`docs/neon/schema.sql`) y las migraciones aplicadas en la rama de
  producción.
- El repo conectado: un `git push` a `main` despliega.

## 5. Probar

### 5.1 Con Postman o curl (sin navegador)

Sustituye `<BASE>` por la URL del Worker y `<slug>` por el del cliente.

| Prueba | Esperado |
| ------ | -------- |
| `OPTIONS <BASE>/clients/<slug>/forms` con `Origin: https://<dominio.com>`, `Access-Control-Request-Method: POST`, `Access-Control-Request-Headers: content-type` | `204` con `Access-Control-Allow-Origin: https://<dominio.com>` |
| La misma con `Origin: https://malo.com` | `403`, sin cabecera `Access-Control-Allow-Origin` |
| `POST <BASE>/clients/<slug>/forms` con `Content-Type: application/json` y un cuerpo válido sin `cf-turnstile-response` | `403` con `code: "TURNSTILE_FAILED"` (Turnstile rechaza, no se envía nada) |
| `GET <BASE>/clients/no-existe/forms` (POST) | `404` |

Cuerpo de ejemplo:
```json
{ "Nombre": "Prueba", "email": "tu-correo@ejemplo.com", "Mensaje": "Hola", "_form": "contacto" }
```

Solo en **dev**, con la clave secreta de prueba `1x…AA`: añade
`"cf-turnstile-response": "XXXX.DUMMY.TOKEN.XXXX"` y debe responder `200` y llegar dos
correos (al contacto y la confirmación a `email`). Para ver un rechazo real, usa la
secreta `2x0000000000000000000000000000000AA` (siempre falla).

### 5.2 Desde la web real, en un navegador

Es lo único que prueba el widget de verdad. Con la web publicada (o en staging, si su
dominio está registrado):

1. El widget de Turnstile carga y no muestra errores en la consola.
2. Enviar el formulario responde bien y llegan **los dos correos** (revisa spam).
3. Al enviar varias veces seguidas aparece el límite de envíos (429).
4. Revisa los **registros** del Worker (Observabilidad → Logs en Cloudflare) por si hay
   errores que el usuario no ve.

### Límites a tener presentes al probar

- **3 envíos por minuto por visitante** y **20 por minuto por cliente** (valores en
  `wrangler.toml`). Si te salta un 429 probando, espera un minuto.
- El límite es aproximado y local a cada ubicación de Cloudflare.

## 6. Entregar al frontend

Lo que se le da a quien desarrolla la web del cliente (**ninguno es secreto**):

| Dato | Valor |
| ---- | ----- |
| URL base del backend | `https://backend.<tu-subdominio>.workers.dev` |
| `slug` | `<slug>` |
| `sitekey` de Turnstile (pública) | La **Site key** del widget de este cliente |
| Para desarrollo | Las `sitekey` de prueba, y avisarle de que el entorno de desarrollo usa la clave secreta de prueba |
| Las guías | Copiar **toda la carpeta `docs/guias-frontend/`** al repo del frontend |

**Nunca** se le da la clave secreta de Turnstile ni nada de la base de datos.

## Cambios posteriores

| Quiero... | Cómo |
| --------- | ---- |
| Añadir una web o dominio al cliente | `insert into client_origins` con el origen exacto, y añadir el hostname al widget en Cloudflare |
| Cambiar el remitente | `update client_form_settings set from_address = '...'` (el dominio debe estar verificado en Resend) |
| Cambiar los correos de contacto | `insert` / `delete` en `client_owners` (siempre debe quedar al menos uno) |
| Cambiar el texto de la confirmación | `update client_form_settings set confirmation_subject = ..., confirmation_text = ...` |
| Suspender al cliente | `update clients set status = 'suspended' where slug = '...'` → todas sus rutas responden 403 |
| Reactivarlo | `update clients set status = 'active' where slug = '...'` |
| Rotar la clave de Turnstile | Obtener la nueva en el widget de Cloudflare y `update client_form_settings set turnstile_secret = '...'` (revisa en la documentación de Cloudflare cómo se rota) |
| Quitar un cliente | `delete from clients where slug = '...'` (borra en cascada contactos, orígenes y ajustes). Después, borrar su widget en Cloudflare |
| Cambiar el `slug` | **No.** Está escrito en la web del cliente; habría que cambiarlo allí a la vez |

Los cambios en la base de datos se aplican **al instante**, sin redesplegar.

## Antes de salir a producción por primera vez

- [ ] La migración y el esquema están ejecutados en la rama de **producción** de Neon.
- [ ] `DATABASE_URL` (producción) y `RESEND_API_KEY` están como secretos en Cloudflare.
- [ ] El cliente de pruebas `cliente-test` está **borrado** de producción, o tiene un
      widget real (con la clave `1x…AA` no tiene protección).
- [ ] Ningún cliente de producción tiene `localhost` en sus orígenes.
- [ ] Ningún cliente de producción usa la clave secreta de prueba de Turnstile.
- [ ] El dominio de cada remitente está verificado en Resend.
- [ ] Se probó desde la web real en un navegador (apartado 5.2).

## Funcionalidades y qué necesita cada una

> Esta tabla crece con el repo. Al añadir una funcionalidad, se añade aquí una fila y,
> si hace falta, sus pasos.

| Funcionalidad | Ruta | Necesita el cliente | Fila de ajustes |
| ------------- | ---- | ------------------- | --------------- |
| Formulario de contacto | `POST /clients/:slug/forms` | Dominio verificado en Resend, widget de Turnstile propio, contacto(s), orígenes | `client_form_settings` |
| *(futuras)* | `/clients/:slug/...` | *(rellenar al implementarlas)* | Su propia tabla de ajustes |

Todo cliente, tenga la funcionalidad que tenga, necesita siempre: **fila en `clients`,
al menos un contacto en `client_owners` y sus orígenes en `client_origins`**.

## Si algo falla

| Síntoma | Causa probable |
| ------- | -------------- |
| El navegador dice "CORS" | El origen no está en `client_origins`, está mal escrito (barra final, `www`, `http`/`https`), el `slug` no existe, el cliente está suspendido o la base de datos no responde. Desde un navegador **todos se ven igual**: prueba con Postman sin `Origin` para ver el mensaje real |
| `404` en `/forms` | El `slug` está mal, o el cliente no tiene fila en `client_form_settings` |
| `403` `TURNSTILE_FAILED` | Token ausente, caducado, usado o inválido; o la clave secreta del cliente no corresponde al widget de su `sitekey`; o el widget no tiene el dominio en sus hostnames |
| `500` | Configuración inválida del cliente (sin contactos, ajustes incompletos, clave de Turnstile vacía o inválida). Mira los logs |
| `502` | Resend rechazó el envío: dominio sin verificar o remitente incorrecto |
| `503` | No se pudo consultar la base de datos o contactar con Turnstile |
| `429` | Se superó el límite de envíos; esperar un minuto |
| Funciona en `dev` y no en producción | Las ramas de Neon son independientes: ¿está dado de alta el cliente **en producción**? ¿`DATABASE_URL` de producción en Cloudflare? |

Los detalles de cada código de respuesta para el frontend están en
`docs/guias-frontend/formularios.md`. Las decisiones de diseño, en
`docs/plan-formularios-email.md`, y todo lo de la base de datos, en `docs/neon/`.
