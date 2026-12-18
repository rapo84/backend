---
paths:
  - "src/**/*.ts"
---

# Errores y logs

Objetivo: cuando algo falla, la causa real tiene que poder verse en los logs, y
nunca en la respuesta que recibe quien llama al backend.

## Reglas

1. **Los servicios lanzan un error propio con `code`** (`EmailError`,
   `ClientError`...), no el error crudo de la librería. El endpoint usa el `code`
   para decidir el código HTTP.
2. **Al convertir un error, se adjunta siempre el original como `cause`:**
   `throw new ClientError('mensaje', 'DATABASE', { cause: e })`. Nunca descartar
   el error original.
3. **Al capturar un fallo inesperado, se registra con `console.error`** el error
   real (o el que lleva el `cause`). No tragarse errores con un `catch` vacío.
   El `onError` global de `src/index.ts` registra lo que llegue hasta él.
4. **La respuesta HTTP es genérica:** nunca devolver `err.message`, `err.cause`
   ni el error de Neon o Resend al navegador. Mensajes como `Error interno` o
   `No se pudo enviar`. El detalle va solo al log.
5. **Los errores esperados no son fallos del sistema** (cliente inexistente → 404,
   datos inválidos → 400): se responden con un mensaje claro y no se registran
   como error.
6. **Qué no escribir nunca en los logs:** contraseñas, claves de API,
   `DATABASE_URL`, ni el contenido de los mensajes que escriben los usuarios.
   Registrar identificadores (slug, id de envío), no datos personales.
7. **Todo servicio nuevo que convierta errores lleva un test** que compruebe que
   la causa se conserva (`rejects.toMatchObject({ cause: original })`).

## Dónde ver la causa

- Local: en la terminal de `npm run dev`.
- Producción: dashboard de Cloudflare, Observabilidad → Logs (activados en
  `wrangler.toml`).

## Por qué

Sin `cause`, un error que pasa por varias capas pierde el motivo real (contraseña
incorrecta, red caída, cuota agotada) y solo queda un mensaje genérico. Y si el
detalle se devolviera al navegador, se filtrarían datos internos a cualquiera que
llame al endpoint.
