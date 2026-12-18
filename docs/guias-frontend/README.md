# Guías para el frontend

Documentos para quien desarrolla la **web de un cliente** (o cualquier frontend)
que usa este backend. Están pensados para **copiarse tal cual** al repo del
frontend: no dependen del código del backend ni de ningún framework.

## Guías

| Guía | Para qué |
| ---- | -------- |
| [`formularios.md`](formularios.md) | Enviar un formulario de contacto al backend: endpoint, campos, respuestas y ejemplo completo |
| [`turnstile.md`](turnstile.md) | Proteger formularios con Cloudflare Turnstile (anti-bots): widget, token, pruebas, errores y rendimiento. Es general: sirve para cualquier endpoint que lo exija |

Si es la primera vez: lee `formularios.md` (incluye un ejemplo que ya integra
Turnstile) y después `turnstile.md` para entender el widget a fondo.

## Principio: independientes de la tecnología

Los ejemplos están en **HTML y JavaScript estándar** (DOM y `fetch`), que
funcionan igual en cualquier entorno. Si el frontend usa un framework (Astro,
Vite con React, React Router, etc.), la lógica es la misma y solo cambia dónde se
escribe: cada guía tiene una sección de notas por entorno con los principios, sin
depender de la API concreta de ninguna versión. Si una guía y la documentación
oficial de una librería discrepan, manda la documentación oficial; si discrepan
sobre el **contrato con el backend** (campos, códigos de respuesta), manda la
guía.

## Qué datos te da quien administra el backend

Para cada cliente, necesitas que te faciliten:

| Dato | Para qué |
| ---- | -------- |
| URL base del backend | A dónde enviar |
| `slug` del cliente | Identifica al cliente en la URL |
| Clave **pública** (`sitekey`) del widget de Turnstile del cliente | Para mostrar el widget |

Y tú debes darles la lista de **dominios** de la web (producción, `www`, pruebas)
para que los registren. Las claves **secretas** nunca llegan al frontend.

## Mantenimiento

Estas guías describen un contrato que vive en el backend. Si el backend cambia
(campos, límites, códigos de respuesta, URL), se actualizan **en el mismo
cambio**, y hay que volver a copiarlas a los repos de frontend que las tengan.

Contrato documentado por última vez para: formulario de contacto con Turnstile
obligatorio.
