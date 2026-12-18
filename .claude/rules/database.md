---
paths:
  - "src/services/clients*.ts"
  - "docs/neon/**"
---

# Base de datos (Neon)

Toda la documentación está en `docs/neon/` (README, `schema.sql`, `migrations/`).

## Reglas

1. **Consultas siempre parametrizadas** (plantillas con `${}` del driver `neon()`).
   Nunca concatenar texto a mano en el SQL.
2. **Todo cambio de esquema se hace en el mismo cambio** en tres sitios:
   `docs/neon/schema.sql` (estado final), una **migración numerada** nueva en
   `docs/neon/migrations/` (para bases que ya existían) y `docs/neon/README.md`.
   `create table if not exists` no modifica tablas existentes, por eso hace falta
   la migración.
3. **Orden al desplegar un cambio de esquema:** primero la migración en la rama de
   producción de Neon y después el código que la usa. Al revés, todas las rutas de
   clientes responden 503.
4. **El Worker solo carga lo que usa.** Los datos administrativos (por ejemplo
   `clients.phone`) no se seleccionan en el código del Worker.
5. **`clients` es solo identidad.** Lo que necesita una funcionalidad va en su
   propia tabla de ajustes (como `client_form_settings`), con fila únicamente para
   los clientes que la tienen habilitada. No añadir columnas de una funcionalidad
   a `clients`.
6. **Contactos y orígenes son obligatorios para todo cliente**; el máximo de
   contactos es `MAX_OWNERS` (una única constante).
7. **Las claves secretas (por ejemplo `turnstile_secret`) no se seleccionan para
   nada que las devuelva, ni se escriben en logs, respuestas ni correos.**
8. **Datos sensibles:** si se guardan en esta base datos sensibles (facturación,
   datos fiscales completos, contratos...), el Worker **no debe conectarse con un
   rol que pueda leerlos**: crear un rol limitado con SQL y usarlo en
   `DATABASE_URL`, o guardarlos en otra base. Ver "Seguridad: datos sensibles y
   permisos" en `docs/neon/README.md`.
9. **Otros proyectos** (por ejemplo, un panel de gestión) usan **su propio rol** de
   Postgres, nunca el rol dueño compartido.
10. **Desarrollo y producción separados:** `.dev.vars` apunta a la rama `dev`, nunca
    a producción.

## Por qué

Las migraciones numeradas evitan que una base ya existente se quede con un esquema
distinto del que espera el código. Separar identidad de funcionalidades permite dar
de alta clientes que solo usan una parte del backend sin inventar datos. Y limitar
el rol del Worker reduce el daño si se filtra `DATABASE_URL`.
