-- Esquema de la base de datos (Neon / Postgres) para los clientes.
-- Se puede ejecutar completo en el editor SQL de Neon para recrear la base.
-- Es idempotente: se puede volver a ejecutar sin romper lo que ya existe.
-- Si cambias algo, actualiza también docs/neon/README.md y añade una migración
-- en docs/neon/migrations/ para las bases que ya existían.

-- Identidad del cliente. Solo lo mínimo para saber quién es.
create table if not exists clients (
  id         serial primary key,
  -- Identificador corto y estable que va en las URLs: /clients/:slug/...
  -- No se cambia nunca: está escrito en las webs de los clientes.
  slug       text unique not null
             check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 50),
  -- Nombre comercial (este sí se puede cambiar)
  name       text not null,
  -- Teléfono de contacto. Opcional y de uso administrativo: el Worker no lo lee.
  phone      text,
  -- 'suspended' hace que todas las rutas del cliente respondan 403
  status     text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now()
);

-- Contactos del cliente. OBLIGATORIO: todo cliente tiene al menos uno (el código
-- lo valida al cargarlo y el alta de más abajo los inserta a la vez). El máximo (50)
-- se comprueba en el código. También reciben los correos de los formularios.
create table if not exists client_owners (
  client_id int  not null references clients(id) on delete cascade,
  email     text not null,
  primary key (client_id, email)
);

-- Orígenes (webs) desde los que se puede llamar a los endpoints del cliente (CORS).
-- Un cliente puede tener varios: con y sin www, dominio de pruebas, etc.
-- Formato: esquema + dominio (+ puerto), SIN barra final ni ruta.
-- Ej.: 'https://dominioa.com' (correcto), 'https://dominioa.com/' (incorrecto).
create table if not exists client_origins (
  client_id int  not null references clients(id) on delete cascade,
  origin    text not null check (origin ~ '^https?://[^/\s]+$'),
  primary key (client_id, origin)
);

-- Ajustes de la funcionalidad "formularios". SOLO existe fila para los clientes que
-- la tienen habilitada: sin fila, /clients/:slug/forms responde 404.
-- Cada funcionalidad futura (newsletter, reservas...) tendrá su propia tabla.
create table if not exists client_form_settings (
  client_id            int  primary key references clients(id) on delete cascade,
  -- Remitente, de un dominio verificado en Resend: 'Web A <hola@dominioa.com>'
  from_address         text not null,
  -- Correo de confirmación que recibe quien rellena el formulario
  confirmation_subject text not null,
  confirmation_text    text not null,
  -- Clave SECRETA del widget de Cloudflare Turnstile de este cliente (un widget por
  -- cliente). Es un secreto: no se muestra ni se registra nunca.
  turnstile_secret     text not null
);

-- Ejemplo de alta de un cliente CON formularios (descomentar y adaptar).
-- Inserta cliente, contacto, orígenes y ajustes de formulario de una vez.
--
-- with c as (
--   insert into clients (slug, name, phone)
--   values ('cliente-a', 'Cliente A S.L.', null)
--   returning id
-- ), o as (
--   insert into client_owners (client_id, email)
--   select id, unnest(array['contacto@dominioa.com']) from c
-- ), g as (
--   insert into client_origins (client_id, origin)
--   select id, unnest(array['https://dominioa.com', 'https://www.dominioa.com']) from c
-- )
-- insert into client_form_settings
--   (client_id, from_address, confirmation_subject, confirmation_text, turnstile_secret)
-- select id,
--        'Web A <hola@dominioa.com>',
--        'Hemos recibido tu solicitud',
--        'Gracias por escribirnos. Te responderemos lo antes posible.',
--        '1x0000000000000000000000000000000AA'   -- clave de PRUEBA de Turnstile (solo desarrollo)
-- from c;
--
-- Para un cliente SIN formularios, omite el último insert (client_form_settings).
