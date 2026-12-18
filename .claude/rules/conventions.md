# Convenciones del proyecto

## Reglas

1. **Idioma**: documentos, comentarios y mensajes de error visibles en **español**.
   Nombres de código en inglés cuando ya lo están (`getClientBySlug`, `FormSettings`).
2. **Archivos en UTF-8.** El README llegó a romperse por la codificación. Tras crear
   o editar un archivo de texto con acentos, comprobar que sigue siendo UTF-8 válido.
3. **Estructura**: las rutas son finas (validan la forma y deciden la respuesta); la
   lógica vive en `src/services/`. Cada servicio es una función
   `createXService(env, dependenciaInyectable?)` para probarlo sin red, y los
   endpoints reciben sus dependencias (`createXRoutes(deps)`).
4. **Tests con Vitest**: todo servicio y todo endpoint nuevo lleva sus tests. Los
   servicios externos (Resend, Neon, Turnstile, Rate Limiting) se simulan; ningún test
   automático usa red, envía correos ni toca la base de datos.
5. **Antes de dar algo por terminado**: `npm run typecheck` y `npm test` en verde.
6. **Un commit por funcionalidad terminada y con los tests en verde.** No mezclar dos
   funcionalidades en un commit. El mensaje, en español, explica qué cambia y por qué.
7. **No hacer commit ni push sin que lo pida quien manda.** Un `git push` a `main`
   **despliega** (el repo está conectado a Cloudflare).
8. **Documentación en el mismo cambio que el código**: `docs/plan-formularios-email.md`,
   `docs/neon/`, `docs/alta-de-cliente.md` y las guías de `docs/guias-frontend/` (que
   se copian al repo del frontend de cada cliente) se actualizan junto con lo que
   describen. Si una funcionalidad nueva exige algo al dar de alta un cliente, se
   añade a `docs/alta-de-cliente.md` (tabla "Funcionalidades").
9. **Verificar contra la documentación oficial** antes de afirmar cómo funciona una
   librería o servicio (Cloudflare, Resend, Neon, Turnstile). Si algo no se ha
   comprobado, decirlo. Si una prueba real contradice la documentación (pasó con las
   claves de prueba de Turnstile), manda la prueba y se corrige el documento.
10. **Pruebas con servicios reales**: en `dev`, con un servidor temporal en un puerto
    libre, y deteniéndolo al terminar. Sin enviar correos salvo que se pida.

## Por qué

Pequeños commits con tests en verde permiten volver atrás con seguridad. La
documentación y las guías del frontend describen un contrato; si se desactualizan,
el frontend deja de funcionar sin que el backend lo note.
