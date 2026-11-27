-- =========================================================
-- 0014: Facturación Electrónica AFIP / ARCA multi-tenant
-- =========================================================
-- Qué hace esta migración (idempotente):
--  1. Crea `public.afip_configs` vinculada a cada comercio (`tenant_id`)
--     y al usuario que la configuró (`user_id`), con CUIT, punto de venta,
--     condición frente al IVA, certificados (.crt y .key), entorno y estado.
--  2. Configura RLS y permisos por columna para que `anon` y `authenticated`
--     NUNCA puedan leer `key_content` ni `cert_content` desde el frontend.
--     Solo las rutas API del servidor con `SUPABASE_SERVICE_ROLE_KEY`
--     pueden leer/escribir los certificados.
--  3. Agrega las columnas fiscales a `public.ventas`:
--     `afip_status`, `tipo_comprobante`, `punto_venta`, `numero_comprobante`,
--     `cae`, `cae_vencimiento`, `qr_data`, `afip_error`, datos del receptor
--     y fecha de emisión fiscal.
-- =========================================================

begin;

-- ---------------------------------------------------------
-- 1. Helper updated_at (por si no se ejecutó 0012 antes)
-- ---------------------------------------------------------
create or replace function public.update_modified_column()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------
-- 2. Tabla de configuración fiscal por comercio (multi-tenant)
-- ---------------------------------------------------------
create table if not exists public.afip_configs (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null unique default current_tenant_id() references public.tenants(id) on delete cascade,
  user_id             uuid not null default auth.uid() references auth.users(id) on delete cascade,
  cuit                text not null check (cuit ~ '^[0-9]{11}$'),
  punto_venta         int  not null check (punto_venta between 1 and 99999),
  condicion_iva       text not null check (condicion_iva in ('monotributo', 'responsable_inscripto')),
  razon_social        text,
  domicilio_comercial text,
  ingresos_brutos     text,
  inicio_actividades  date,
  cert_content        text,
  key_content         text,
  environment         text not null default 'homologacion' check (environment in ('homologacion', 'produccion')),
  enabled             boolean not null default false,
  last_test_at        timestamptz,
  last_test_ok        boolean,
  last_test_message   text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists ix_afip_configs_user_id on public.afip_configs(user_id);

drop trigger if exists update_afip_configs_modtime on public.afip_configs;
create trigger update_afip_configs_modtime
  before update on public.afip_configs
  for each row execute function public.update_modified_column();

-- ---------------------------------------------------------
-- 3. RLS + Seguridad por columna: certificados inaccesibles al cliente
-- ---------------------------------------------------------
alter table public.afip_configs enable row level security;

revoke all on public.afip_configs from public, anon, authenticated;

-- El cliente autenticado solo puede leer columnas públicas/operativas de su
-- propio comercio, excluyendo explícitamente `cert_content` y `key_content`.
-- La escritura y la lectura completa quedan reservadas a `service_role`.
grant select (
  id,
  tenant_id,
  user_id,
  cuit,
  punto_venta,
  condicion_iva,
  razon_social,
  domicilio_comercial,
  ingresos_brutos,
  inicio_actividades,
  environment,
  enabled,
  last_test_at,
  last_test_ok,
  last_test_message,
  created_at,
  updated_at
) on public.afip_configs to authenticated;

grant all on public.afip_configs to service_role;

drop policy if exists "tenant_select_afip_config_safe" on public.afip_configs;
create policy "tenant_select_afip_config_safe"
  on public.afip_configs
  for select
  to authenticated
  using (tenant_id = current_tenant_id());

-- ---------------------------------------------------------
-- 4. Columnas fiscales en `public.ventas`
-- ---------------------------------------------------------
alter table public.ventas
  add column if not exists afip_status            text not null default 'none',
  add column if not exists tipo_comprobante       int,
  add column if not exists punto_venta            int,
  add column if not exists numero_comprobante     int,
  add column if not exists cae                    text,
  add column if not exists cae_vencimiento        date,
  add column if not exists qr_data                text,
  add column if not exists afip_error             text,
  add column if not exists receptor_doc_tipo      int,
  add column if not exists receptor_doc_nro       text,
  add column if not exists receptor_condicion_iva int,
  add column if not exists afip_emitted_at        timestamptz;

alter table public.ventas drop constraint if exists ventas_afip_status_check;
alter table public.ventas
  add constraint ventas_afip_status_check
  check (afip_status in ('none', 'pending', 'authorized', 'error'));

create index if not exists ix_ventas_tenant_afip_status
  on public.ventas(tenant_id, afip_status, created_at desc)
  where afip_status <> 'none';

create unique index if not exists un_ventas_comprobante_afip
  on public.ventas(tenant_id, punto_venta, tipo_comprobante, numero_comprobante)
  where cae is not null;

commit;
