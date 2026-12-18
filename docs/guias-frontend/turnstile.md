# Guía: Cloudflare Turnstile en el frontend

Turnstile es la protección **anti-bots** de Cloudflare: comprueba que quien envía
un formulario es una persona. Esta guía es **general**: sirve para cualquier
formulario o acción del backend que exija Turnstile, no solo el de contacto. El
contrato concreto de cada endpoint está en su propia guía (por ejemplo,
`formularios.md`).

> Los ejemplos usan HTML y JavaScript estándar. Si usas un framework, lee antes
> la sección [Notas por entorno](#notas-por-entorno).

## Cómo funciona, en un minuto

1. La página carga un script de Cloudflare y muestra un **widget** (casi siempre
   invisible o casi invisible).
2. El widget ejecuta una comprobación en el navegador y genera un **token**.
3. Tu formulario envía ese token al backend junto con los demás datos, en el
   campo **`cf-turnstile-response`**.
4. El backend pregunta a Cloudflare si el token es válido. Si no lo es, rechaza el
   envío con un `403`.

Tú solo tienes que hacer los pasos 1 a 3. El 4 lo hace el backend.

**El token** (según la documentación de Cloudflare):
- Dura **5 minutos** desde que se genera.
- Se puede usar **una sola vez**.
- Si caduca o ya se usó, hay que pedir uno nuevo (`reset`, más abajo).

## Qué necesitas

Quien administra el backend crea un **widget de Turnstile por cada cliente** en su
cuenta de Cloudflare y te da:

| Dato | Qué es | Dónde se usa |
| ---- | ------ | ------------ |
| **`sitekey`** | Clave **pública** del widget | En tu HTML/JS. Puede verse en el código de la página, es normal |
| *(secreta)* | Clave secreta del widget | **Nunca** llega al frontend: la guarda el backend |

Y tú le das la lista de **dominios** donde se mostrará el widget (por ejemplo
`dominio.com` y `www.dominio.com`). Cloudflare solo lo mostrará en esos dominios.
Un widget admite un máximo de 10 dominios en el plan gratuito.

Una `sitekey` **es de un widget concreto**: no la reutilices en la web de otro
cliente.

## Integración mínima

Dos cosas: el script, y un `<div>` **dentro del `<form>`**.

```html
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>

<form id="mi-formulario">
  <!-- tus campos -->
  <div class="cf-turnstile" data-sitekey="TU_SITEKEY"></div>
  <button type="submit">Enviar</button>
</form>
```

Qué pasa: el script encuentra el `<div class="cf-turnstile">`, dibuja el widget y,
cuando termina la comprobación, añade **dentro del formulario** un campo oculto
llamado `cf-turnstile-response` con el token. Si recoges los datos con `FormData`,
**el token va incluido automáticamente**:

```js
const datos = Object.fromEntries(new FormData(form)) // incluye 'cf-turnstile-response'
```

Por eso el `<div>` tiene que estar **dentro** del `<form>`.

Si todavía no ha terminado la comprobación cuando el usuario pulsa enviar, el
campo estará vacío. Compruébalo antes de enviar:

```js
if (!datos['cf-turnstile-response']) {
  estado.textContent = 'Espera un momento, estamos verificando…'
  return
}
```

## Tras enviar: reiniciar el widget

Como el token es de un solo uso, **después de cada intento de envío hay que pedir
uno nuevo**:

```js
window.turnstile?.reset()   // sin argumentos reinicia el primer widget de la página
```

- Tras un envío correcto (después de `form.reset()`, que vacía el campo oculto).
- Tras una respuesta `403` con `code: "TURNSTILE_FAILED"`.
- Si el token caduca antes de enviar: el widget avisa con el callback
  `expired-callback` (ver renderizado explícito).

Un error de validación del formulario (`400`) **no gasta el token** en el backend
de contacto, así que el usuario puede corregir y reenviar sin reiniciar. Aun así,
reiniciar siempre tras un fallo es inofensivo y más sencillo.

## Renderizado explícito (control total)

Útil cuando el formulario se crea con JavaScript, cuando hay varios widgets en la
misma página o cuando quieres reaccionar a eventos. Cambia el script y dibujas el
widget tú:

```html
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>
<div id="contenedor-turnstile"></div>
```

```js
let widgetId
let token = null

function montarTurnstile() {
  widgetId = window.turnstile.render('#contenedor-turnstile', {
    sitekey: 'TU_SITEKEY',
    callback: (t) => { token = t },                       // token listo
    'expired-callback': () => { token = null },            // caducó (5 min)
    'timeout-callback': () => { token = null },            // la comprobación se agotó
    'error-callback': (codigo) => console.error('Turnstile:', codigo),
  })
}

// Al enviar, añade el token al cuerpo tú mismo:
//   body: JSON.stringify({ ...datos, 'cf-turnstile-response': token })
// y después:  window.turnstile.reset(widgetId); token = null
```

Con renderizado explícito, el campo oculto lo gestionas tú: lees el token del
callback (o con `turnstile.getResponse(widgetId)`) y lo envías como
`cf-turnstile-response`.

## Modos del widget

Se eligen al crear el widget, en el dashboard de Cloudflare (lo hace quien
administra el backend). Según la documentación:

| Modo | Qué ve el visitante |
| ---- | ------------------- |
| **Managed** (recomendado) | Normalmente nada. Solo si Cloudflare lo considera sospechoso, aparece una casilla para marcar. Sin imágenes ni texto que descifrar |
| **Non-interactive** | Un widget con un indicador de carga; nunca pide interacción |
| **Invisible** | Nada visible |

**Privacidad:** para usar el modo invisible, Cloudflare exige mencionar su
*Turnstile Privacy Addendum* en la política de privacidad de la web. Conviene
revisar con el cliente qué debe decir su política de privacidad en cualquier modo.

Reserva espacio en el diseño para el widget, para que la página no "salte" cuando
aparezca.

## Rendimiento

- El script se carga con `async defer`: **no bloquea** el pintado de la página.
- Por defecto, la comprobación se ejecuta **en segundo plano al cargar el widget**,
  de modo que el token ya esté listo cuando el usuario envíe.
- Con renderizado explícito puedes retrasarla: la opción `execution: 'execute'`
  prepara el widget pero **no ejecuta la comprobación hasta que llamas a
  `turnstile.execute()`** (por ejemplo, al pulsar "Enviar"). Según la documentación
  de Cloudflare, esto puede mejorar la carga inicial y es útil en formularios de
  varios pasos. A cambio, el envío espera a que termine la comprobación.
- Idea adicional (no viene de la documentación): en páginas donde el formulario
  queda lejos del inicio, carga el script solo cuando el formulario se acerque a
  la pantalla o reciba el foco.

Cloudflare no publica en esa documentación una cifra del coste del script, así que
si el rendimiento es crítico, mídelo en tu página (herramientas de rendimiento del
navegador).

## Probar en desarrollo

Cloudflare ofrece **claves de prueba** para desarrollar sin un widget real:

| `sitekey` de prueba | Comportamiento |
| ------------------- | -------------- |
| `1x00000000000000000000AA` | Siempre pasa (visible) |
| `1x00000000000000000000BB` | Siempre pasa (invisible) |
| `2x00000000000000000000AB` | Siempre falla (visible): para probar el manejo de errores |
| `2x00000000000000000000BB` | Siempre falla (invisible) |
| `3x00000000000000000000FF` | Fuerza un desafío interactivo (visible): para probar la interacción |

Estas claves generan un token ficticio (`XXXX.DUMMY.TOKEN.XXXX`). **Solo funcionan
si el backend, en ese entorno, usa también una clave secreta de prueba.** Pide a
quien administra el backend que el cliente de pruebas del entorno de desarrollo
esté configurado así. Según la documentación de Cloudflare, las claves secretas
reales rechazan el token ficticio.

Ojo con lo que significa "siempre pasa": la clave secreta de prueba que siempre
valida **acepta cualquier token**, incluso uno inventado. Comprobado con la API de
Cloudflare: `token-falso` se acepta igual que el ficticio. Por eso en desarrollo
no sirve para comprobar que un token falso se rechaza; para probar los fallos usa
la `sitekey` que siempre falla (`2x...`), o pide que el backend use la clave
secreta que siempre falla.

Recomendación: guarda la `sitekey` en la configuración o variable de entorno de
tu proyecto, con la de prueba en desarrollo y la real en producción. Así no hay
que tocar código al desplegar.

## Si algo falla

| Síntoma | Causa probable |
| ------- | -------------- |
| El widget no aparece o muestra un error | El dominio de la página no está registrado en el widget, o la `sitekey` es de otro widget. Pide que lo revisen |
| Respuesta `403` con `code: "TURNSTILE_FAILED"` | Token ausente, caducado, ya usado o inválido. Reinicia el widget (`reset`) y reintenta |
| El token llega vacío | El usuario envió antes de que terminara la comprobación, o el `<div>` no está dentro del `<form>` |
| `503` | El backend no pudo contactar con Cloudflare. Reintentar más tarde |
| `500` | Problema de configuración en el backend (por ejemplo, clave secreta incorrecta del cliente). Avisar a quien administra el backend |
| Funciona con la `sitekey` de prueba y falla con la real | El backend de ese entorno sigue usando una clave secreta de prueba (o al revés). Deben coincidir |

Para ver el motivo exacto en el navegador, usa el `error-callback` del
renderizado explícito y la consola. Los códigos de error de Cloudflare no se
devuelven al usuario: solo quien administra el backend ve el detalle en sus
registros.

## Notas por entorno

La lógica es siempre la misma; cambia dónde la escribes. Los nombres de las APIs
de cada framework cambian con las versiones, así que aquí van **principios**, no
código específico.

- **Páginas estáticas o con poco JavaScript** (por ejemplo, Astro con páginas
  estáticas): basta la integración mínima de arriba, con el script y el `<div>` en
  el HTML. Si el formulario está en un componente interactivo ("isla"), aplica lo
  de componentes.
- **Componentes (React y similares):** usa renderizado explícito. Dibuja el
  widget **cuando el componente ya está montado en el navegador** y **elimínalo o
  reinícialo al desmontarlo** (`turnstile.remove(widgetId)` o `reset`), para no
  dejar widgets duplicados. Guarda el `widgetId` y el token en el estado del
  componente.
- **Renderizado en servidor (SSR):** `window.turnstile` no existe en el servidor.
  No lo uses al renderizar en el servidor: ejecútalo solo en el navegador (en el
  efecto de montaje o equivalente). Evita también que el servidor y el navegador
  generen HTML distinto para el widget.
- **Navegación sin recarga (SPA):** el script debe cargarse **una sola vez** para
  toda la aplicación. Al volver a una página con formulario, vuelve a dibujar el
  widget (el anterior se destruyó al salir).
- **Librerías ya hechas:** existen envoltorios de la comunidad para varios
  frameworks. Son opcionales y su mantenimiento depende de terceros: comprueba que
  siguen activos antes de adoptarlos. Con la API estándar de esta guía no
  necesitas ninguno.
- **Configuración:** la `sitekey` va en las variables de entorno del proyecto, no
  escrita en el código de los componentes.

## Qué no hacer

- No pongas la clave **secreta** en el frontend. Solo la `sitekey`.
- No reutilices un token: es de un solo uso.
- No confíes en Turnstile para ocultar información: protege el envío, no el
  contenido de la página.
- No lo desactives "para probar" en producción; usa las claves de prueba en
  desarrollo.
