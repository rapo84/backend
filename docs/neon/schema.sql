-- Esquema de la base de datos (Neon / Postgres) para la configuración de clientes.
-- Se puede ejecutar completo en el editor SQL de Neon para recrear la base.
-- Es idempotente: se puede volver a ejecutar sin romper lo que ya existe.
-- Si cambias algo, actualiza también docs/neon/README.md.

create table if not exists clients (
  id                   serial primary key,
  -- Identificador corto que va en la ruta: POST /forms/:slug
  slug                 text unique not null,
  -- Remitente, de un dominio verificado en Resend: 'Web A <hola@dominioa.com>'
  from_address         text not null,
  -- Origen permitido por CORS: 'https://dominioa.com'
  origin               text not null,
  -- Correo de confirmación que recibe el usuario
  confirmation_subject text not null,
  confirmation_text    text not null
);

-- Propietarios que reciben el correo del formulario.
-- El máximo (50) se comprueba en el código, no aquí.
create table if not exists client_owners (
  client_id int  not null references clients(id) on delete cascade,
  email     text not null,
  primary key (client_id, email)
);

-- Ejemplo de alta de un cliente (descomentar y adaptar):
--
-- with c as (
--   insert into clients (slug, from_address, origin, confirmation_subject, confirmation_text)
--   values (
--     'cliente-a',
--     'Web A <hola@dominioa.com>',
--     'https://dominioa.com',
--     'Hemos recibido tu solicitud',
--     'Gracias por escribirnos. Te responderemos lo antes posible.'
--   )
--   returning id
-- )
-- insert into client_owners (client_id, email)
-- select id, unnest(array['contacto@dominioa.com']) from c;
