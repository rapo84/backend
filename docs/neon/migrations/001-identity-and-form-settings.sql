-- Migración 001: identidad del cliente y ajustes de formulario en su propia tabla.
--
-- Para bases de datos creadas con la PRIMERA versión de schema.sql, donde la tabla
-- `clients` tenía las columnas from_address, confirmation_subject y
-- confirmation_text. (`create table if not exists` de schema.sql no modifica tablas
-- existentes.) Las bases nuevas creadas con el schema.sql actual no la necesitan.
--
-- Qué hace:
--   1. Añade a `clients`: name, phone (opcional), status y created_at.
--   2. Crea `client_form_settings` y copia a ella los ajustes de formulario.
--   3. Quita esas columnas de `clients`.
--
-- Ejecutar UNA SOLA VEZ por rama de Neon (dev y producción), con la rama
-- seleccionada. NO es idempotente. Va en una transacción: si algo falla, no cambia nada.
--
-- ANTES de ejecutarla, revisa los valores marcados con "REVISAR".

begin;

-- 1. Identidad ----------------------------------------------------------------
alter table clients add column name       text;
alter table clients add column phone      text;
alter table clients add column status     text not null default 'active';
alter table clients add column created_at timestamptz not null default now();

-- REVISAR: nombre provisional (el slug). Cámbialo después con un update.
update clients set name = slug where name is null;
alter table clients alter column name set not null;

alter table clients add constraint clients_status_check
  check (status in ('active', 'suspended'));
alter table clients add constraint clients_slug_format
  check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 50);

-- 2. Ajustes de formulario en su propia tabla ----------------------------------
create table client_form_settings (
  client_id            int  primary key references clients(id) on delete cascade,
  from_address         text not null,
  confirmation_subject text not null,
  confirmation_text    text not null,
  turnstile_secret     text not null
);

-- REVISAR: se copia a TODOS los clientes existentes con la clave secreta de PRUEBA de
-- Turnstile (SIEMPRE valida, con cualquier token, incluso uno inventado).
--   - En la rama dev está bien.
--   - En producción un cliente con la clave de prueba queda SIN protección real,
--     porque CUALQUIER token pasaría la verificación. Úsala solo para un cliente
--     de pruebas que borrarás antes de salir a producción, o sustituye el valor por
--     la clave secreta REAL del widget de ese cliente (dashboard de Cloudflare).
insert into client_form_settings
  (client_id, from_address, confirmation_subject, confirmation_text, turnstile_secret)
select id, from_address, confirmation_subject, confirmation_text,
       '1x0000000000000000000000000000000AA'
from clients;

-- 3. Quitar de `clients` lo que ya vive en client_form_settings -----------------
alter table clients drop column from_address;
alter table clients drop column confirmation_subject;
alter table clients drop column confirmation_text;

commit;
