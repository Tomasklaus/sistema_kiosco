-- =========================================================
-- 0018: Módulo de Combos con Descuento Automático de Stock Real
-- =========================================================
-- Contexto:
--  1. Crea las tablas multi-tenant `public.combos` y `public.combo_items` con
--     índices y políticas RLS coherentes con `public.current_tenant_id()`.
--  2. Adapta `public.venta_items` para registrar ventas de combos (`combo_id`,
--     `combo_componentes`, y `producto_id` nullable).
--  3. Reemplaza `public.registrar_venta` (misma firma de 6 argumentos que 0017)
--     para aceptar ítems individuales (`producto_id`) y combos (`combo_id`),
--     consolidar el descuento real de stock en `public.productos` y guardar el
--     detalle en `venta_items` y `movimientos_caja`.
--  4. Actualiza `anular_venta`, `detalle_venta_para_caja` y
--     `bitacora_venta_al_registrar` para desglosar los componentes de combos.
--
-- Idempotente: se puede volver a correr sin romper nada.
-- =========================================================

begin;

-- ---------------------------------------------------------
-- 1. Tabla combos
-- ---------------------------------------------------------
create table if not exists public.combos (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.current_tenant_id() references public.tenants(id) on delete cascade,
  nombre        text not null,
  descripcion   text,
  precio_venta  numeric(12,2) not null check (precio_venta >= 0),
  codigo_barras text,
  emoji         text,
  acceso_rapido boolean not null default false,
  activo        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, codigo_barras)
);

comment on table public.combos is
  'Combos o promociones armadas con múltiples productos del catálogo.';

create index if not exists ix_combos_tenant_activo
  on public.combos (tenant_id, activo);

create index if not exists ix_combos_tenant_nombre
  on public.combos (tenant_id, nombre);

-- ---------------------------------------------------------
-- 2. Tabla combo_items
-- ---------------------------------------------------------
create table if not exists public.combo_items (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default public.current_tenant_id() references public.tenants(id) on delete cascade,
  combo_id    uuid not null references public.combos(id) on delete cascade,
  producto_id uuid not null references public.productos(id) on delete restrict,
  cantidad    numeric(12,3) not null check (cantidad > 0),
  unique (combo_id, producto_id)
);

comment on table public.combo_items is
  'Productos componentes y cantidades que descuenta cada unidad vendida del combo.';

create index if not exists ix_combo_items_combo
  on public.combo_items (combo_id);

create index if not exists ix_combo_items_tenant_producto
  on public.combo_items (tenant_id, producto_id);

-- ---------------------------------------------------------
-- 3. RLS y permisos multi-tenant
-- ---------------------------------------------------------
alter table public.combos enable row level security;
alter table public.combo_items enable row level security;

drop policy if exists "tenant_select" on public.combos;
drop policy if exists "tenant_insert" on public.combos;
drop policy if exists "tenant_update" on public.combos;
drop policy if exists "tenant_delete" on public.combos;

create policy "tenant_select" on public.combos
  for select using (tenant_id = public.current_tenant_id());
create policy "tenant_insert" on public.combos
  for insert with check (tenant_id = public.current_tenant_id());
create policy "tenant_update" on public.combos
  for update
  using (tenant_id = public.current_tenant_id())
  with check (tenant_id = public.current_tenant_id());
create policy "tenant_delete" on public.combos
  for delete using (tenant_id = public.current_tenant_id());

drop policy if exists "tenant_select" on public.combo_items;
drop policy if exists "tenant_insert" on public.combo_items;
drop policy if exists "tenant_update" on public.combo_items;
drop policy if exists "tenant_delete" on public.combo_items;

create policy "tenant_select" on public.combo_items
  for select using (tenant_id = public.current_tenant_id());
create policy "tenant_insert" on public.combo_items
  for insert with check (
    tenant_id = public.current_tenant_id()
    and exists (
      select 1 from public.combos c
       where c.id = combo_id and c.tenant_id = public.current_tenant_id()
    )
    and exists (
      select 1 from public.productos p
       where p.id = producto_id and p.tenant_id = public.current_tenant_id()
    )
  );
create policy "tenant_update" on public.combo_items
  for update
  using (tenant_id = public.current_tenant_id())
  with check (
    tenant_id = public.current_tenant_id()
    and exists (
      select 1 from public.combos c
       where c.id = combo_id and c.tenant_id = public.current_tenant_id()
    )
    and exists (
      select 1 from public.productos p
       where p.id = producto_id and p.tenant_id = public.current_tenant_id()
    )
  );
create policy "tenant_delete" on public.combo_items
  for delete using (tenant_id = public.current_tenant_id());

grant select, insert, update, delete on public.combos to authenticated;
grant select, insert, update, delete on public.combo_items to authenticated;

-- ---------------------------------------------------------
-- 4. Adaptación de venta_items para soportar combos
-- ---------------------------------------------------------
alter table public.venta_items
  alter column producto_id drop not null;

alter table public.venta_items
  add column if not exists combo_id uuid references public.combos(id) on delete set null,
  add column if not exists combo_componentes jsonb;

comment on column public.venta_items.combo_id is
  'Combo vendido (null cuando la línea corresponde a un producto individual).';
comment on column public.venta_items.combo_componentes is
  'Snapshot de productos descontados por el combo: [{producto_id, nombre, unidad_venta, cantidad_por_combo, cantidad_total, precio_costo}].';

create index if not exists ix_venta_items_tenant_combo
  on public.venta_items (tenant_id, combo_id)
  where combo_id is not null;

alter table public.venta_items drop constraint if exists venta_items_origen_valido;
alter table public.venta_items
  add constraint venta_items_origen_valido
  check (producto_id is not null or combo_id is not null or combo_componentes is not null);

-- ---------------------------------------------------------
-- 5. RPC registrar_venta con soporte de combos e idempotencia
-- ---------------------------------------------------------
drop function if exists public.registrar_venta(jsonb, metodo_pago, numeric, uuid);
drop function if exists public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid);
drop function if exists public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid, timestamptz);

create or replace function public.registrar_venta(
  p_items jsonb,
  p_metodo metodo_pago,
  p_monto_recibido numeric default null,
  p_cliente_id uuid default null,
  p_idempotency_key uuid default null,
  p_offline_created_at timestamptz default null
) returns uuid language plpgsql as $$
declare
  v_tenant uuid;
  v_turno uuid;
  v_total_productos numeric(12,2) := 0;
  v_total_combos numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_venta uuid;
  v_vuelto numeric(12,2);
  v_items_prod jsonb := '[]'::jsonb;
  v_items_combo jsonb := '[]'::jsonb;
  v_invalidas_prod integer := 0;
  v_invalidas_combo integer := 0;
  v_cant_prod integer := 0;
  v_cant_combo integer := 0;
  v_prod_encontrados integer := 0;
  v_combo_encontrados integer := 0;
  v_combo_sin_items integer := 0;
begin
  if auth.uid() is null then
    raise exception 'No autenticado';
  end if;

  v_tenant := public.current_tenant_id();
  if v_tenant is null then
    raise exception 'No se pudo determinar el comercio del usuario';
  end if;

  -- Check de idempotencia ANTES de cualquier validación/mutación
  if p_idempotency_key is not null then
    perform pg_advisory_xact_lock(hashtext(v_tenant::text || ':' || p_idempotency_key::text));

    select id into v_venta
      from public.ventas
     where tenant_id = v_tenant
       and idempotency_key = p_idempotency_key
     limit 1;

    if v_venta is not null then
      return v_venta;
    end if;
  end if;

  if not public.suscripcion_operativa() then
    raise exception 'Tu suscripción o período de prueba está pausado o vencido. Reactivalo desde Configuración.';
  end if;

  select id into v_turno
    from public.turnos_caja
   where estado = 'abierto'
     and usuario_apertura = auth.uid();

  if v_turno is null then
    raise exception 'No tenés un turno de caja abierto';
  end if;

  if p_metodo = 'cuenta_corriente' and p_cliente_id is null then
    raise exception 'Una venta a cuenta requiere cliente';
  end if;

  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'La venta no tiene items';
  end if;

  -- Validar formato básico de productos y combos
  if exists (
    select 1 from jsonb_array_elements(p_items) i
     where (
       nullif(i->>'combo_id', '') is null
       and (
         nullif(i->>'producto_id', '') is null
         or (i->>'producto_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       )
     )
     or (
       nullif(i->>'combo_id', '') is not null
       and (i->>'combo_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
     or (i->>'cantidad') is null
     or (i->>'cantidad') !~ '^[0-9]+(\.[0-9]{1,3})?$'
     or (i->>'cantidad')::numeric <= 0
  ) then
    raise exception 'Hay items con una cantidad inválida en la venta';
  end if;

  -- Consolidar productos individuales
  select coalesce(jsonb_agg(jsonb_build_object('producto_id', producto_id, 'cantidad', cantidad)), '[]'::jsonb),
         count(*) filter (where cantidad is null),
         count(*)
    into v_items_prod, v_invalidas_prod, v_cant_prod
    from (
      select (i->>'producto_id')::uuid as producto_id,
             public.cantidad_valida_venta((i->>'producto_id')::uuid,
                                          sum((i->>'cantidad')::numeric)) as cantidad
        from jsonb_array_elements(p_items) i
       where nullif(i->>'combo_id', '') is null
       group by 1
    ) s;

  if v_invalidas_prod > 0 then
    raise exception 'Hay items con una cantidad inválida en la venta (los productos por unidad se venden en enteros)';
  end if;

  -- Consolidar combos (siempre cantidades enteras >= 1)
  select coalesce(jsonb_agg(jsonb_build_object('combo_id', combo_id, 'cantidad', cantidad)), '[]'::jsonb),
         count(*) filter (where cantidad is null),
         count(*)
    into v_items_combo, v_invalidas_combo, v_cant_combo
    from (
      select (i->>'combo_id')::uuid as combo_id,
             case
               when sum((i->>'cantidad')::numeric) >= 1
                and sum((i->>'cantidad')::numeric) = trunc(sum((i->>'cantidad')::numeric))
               then sum((i->>'cantidad')::numeric)
               else null
             end as cantidad
        from jsonb_array_elements(p_items) i
       where nullif(i->>'combo_id', '') is not null
       group by 1
    ) s;

  if v_invalidas_combo > 0 then
    raise exception 'Los combos se venden únicamente en cantidades enteras mayores o iguales a 1';
  end if;

  -- Validar existencia y calcular total de productos individuales
  if v_cant_prod > 0 then
    select count(*), coalesce(sum(round(p.precio_venta * (i->>'cantidad')::numeric, 2)), 0)
      into v_prod_encontrados, v_total_productos
      from jsonb_array_elements(v_items_prod) i
      join public.productos p
        on p.id = (i->>'producto_id')::uuid
       and p.tenant_id = v_tenant;

    if v_prod_encontrados <> v_cant_prod then
      raise exception 'Productos inválidos';
    end if;
  end if;

  -- Validar existencia, estado y componentes de combos
  if v_cant_combo > 0 then
    select count(*), coalesce(sum(round(c.precio_venta * (i->>'cantidad')::numeric, 2)), 0)
      into v_combo_encontrados, v_total_combos
      from jsonb_array_elements(v_items_combo) i
      join public.combos c
        on c.id = (i->>'combo_id')::uuid
       and c.tenant_id = v_tenant
       and (p_offline_created_at is not null or c.activo = true);

    if v_combo_encontrados <> v_cant_combo then
      raise exception 'Uno o más combos no existen o están desactivados';
    end if;

    select count(*)
      into v_combo_sin_items
      from jsonb_array_elements(v_items_combo) i
     where not exists (
       select 1
         from public.combo_items ci
        where ci.combo_id = (i->>'combo_id')::uuid
          and ci.tenant_id = v_tenant
     );

    if v_combo_sin_items > 0 then
      raise exception 'Hay combos en la venta que no tienen productos configurados';
    end if;
  end if;

  v_total := round(coalesce(v_total_productos, 0) + coalesce(v_total_combos, 0), 2);
  if v_cant_prod = 0 and v_cant_combo = 0 then
    raise exception 'La venta no tiene items';
  end if;

  if p_metodo = 'efectivo' and p_monto_recibido is not null then
    if p_offline_created_at is null then
      if p_monto_recibido < v_total then
        raise exception 'El monto recibido no alcanza';
      end if;
      v_vuelto := p_monto_recibido - v_total;
    else
      -- En sincronización offline, un ajuste posterior de precios no debe bloquear la venta ya cobrada
      v_vuelto := greatest(0, p_monto_recibido - v_total);
    end if;
  end if;

  begin
    insert into public.ventas
      (turno_id, cliente_id, total, metodo_pago, monto_recibido, vuelto, idempotency_key, offline_created_at)
    values
      (v_turno, p_cliente_id, v_total, p_metodo, p_monto_recibido, v_vuelto, p_idempotency_key, p_offline_created_at)
    returning id into v_venta;
  exception
    when unique_violation then
      if p_idempotency_key is not null then
        select id into v_venta
          from public.ventas
         where tenant_id = v_tenant
           and idempotency_key = p_idempotency_key
         limit 1;
        if v_venta is not null then
          return v_venta;
        end if;
      end if;
      raise;
  end;

  -- Insertar ítems de productos individuales
  if v_cant_prod > 0 then
    insert into public.venta_items
      (venta_id, producto_id, combo_id, nombre_producto, cantidad, precio_unitario, precio_costo, subtotal, combo_componentes)
    select v_venta, p.id, null, p.nombre, (i->>'cantidad')::numeric, p.precio_venta, p.precio_costo,
           round(p.precio_venta * (i->>'cantidad')::numeric, 2), null
      from jsonb_array_elements(v_items_prod) i
      join public.productos p
        on p.id = (i->>'producto_id')::uuid
       and p.tenant_id = v_tenant;
  end if;

  -- Insertar ítems de combos con su snapshot de costo y componentes
  if v_cant_combo > 0 then
    insert into public.venta_items
      (venta_id, producto_id, combo_id, nombre_producto, cantidad, precio_unitario, precio_costo, subtotal, combo_componentes)
    select v_venta,
           null,
           c.id,
           c.nombre,
           (i->>'cantidad')::numeric,
           c.precio_venta,
           comp.costo_unitario_combo,
           round(c.precio_venta * (i->>'cantidad')::numeric, 2),
           comp.componentes
      from jsonb_array_elements(v_items_combo) i
      join public.combos c
        on c.id = (i->>'combo_id')::uuid
       and c.tenant_id = v_tenant
      join lateral (
        select coalesce(round(sum(ci.cantidad * p.precio_costo), 2), 0) as costo_unitario_combo,
               coalesce(jsonb_agg(jsonb_build_object(
                 'producto_id', p.id,
                 'nombre', p.nombre,
                 'unidad_venta', p.unidad_venta::text,
                 'cantidad_por_combo', ci.cantidad,
                 'cantidad_total', round(ci.cantidad * (i->>'cantidad')::numeric, 3),
                 'precio_costo', p.precio_costo
               ) order by p.nombre), '[]'::jsonb) as componentes
          from public.combo_items ci
          join public.productos p
            on p.id = ci.producto_id
           and p.tenant_id = v_tenant
         where ci.combo_id = c.id
           and ci.tenant_id = v_tenant
      ) comp on true;
  end if;

  -- Descuento automático y consolidado de stock real en productos
  perform set_config('kiosco.venta', '1', true);
  with salidas as (
    select (i->>'producto_id')::uuid as producto_id,
           (i->>'cantidad')::numeric as cant
      from jsonb_array_elements(v_items_prod) i
    union all
    select ci.producto_id,
           round(ci.cantidad * (i->>'cantidad')::numeric, 3) as cant
      from jsonb_array_elements(v_items_combo) i
      join public.combo_items ci
        on ci.combo_id = (i->>'combo_id')::uuid
       and ci.tenant_id = v_tenant
  ), consolidado as (
    select producto_id, round(sum(cant), 3) as cant
      from salidas
     group by producto_id
  )
  update public.productos pr
     set stock = round(coalesce(pr.stock, 0) - s.cant, 3),
         updated_at = now()
    from consolidado s
   where pr.id = s.producto_id
     and pr.tenant_id = v_tenant;
  perform set_config('kiosco.venta', '', true);

  -- Movimiento de cuenta o caja con salidas reales de stock por producto
  if p_metodo = 'cuenta_corriente' then
    insert into public.movimientos_cuenta (cliente_id, tipo, monto, venta_id, notas)
    values (p_cliente_id, 'cargo', v_total, v_venta, 'Venta a cuenta');
  else
    with salidas as (
      select vi.producto_id,
             vi.nombre_producto as nombre,
             vi.cantidad as cant
        from public.venta_items vi
       where vi.venta_id = v_venta
         and vi.producto_id is not null
      union all
      select (comp->>'producto_id')::uuid as producto_id,
             coalesce(nullif(comp->>'nombre', ''), 'Producto') as nombre,
             coalesce((comp->>'cantidad_total')::numeric, 0) as cant
        from public.venta_items vi
       cross join lateral jsonb_array_elements(coalesce(vi.combo_componentes, '[]'::jsonb)) comp
       where vi.venta_id = v_venta
         and vi.combo_componentes is not null
    ), consolidado as (
      select producto_id,
             max(nombre) as nombre,
             round(sum(cant), 3) as cant
        from salidas
       group by producto_id
       having sum(cant) > 0
    )
    insert into public.movimientos_caja
      (turno_id, tipo, metodo_pago, monto, descripcion, venta_id, items, referencia)
    select v_turno, 'ingreso_venta', p_metodo, v_total, 'Venta', v_venta,
           coalesce(
             jsonb_agg(jsonb_build_object(
               'producto_id', c.producto_id,
               'nombre', c.nombre,
               'cantidad', -c.cant,
               'motivo', 'venta') order by c.nombre),
             '[]'::jsonb
           ),
           'venta:' || v_venta::text
      from consolidado c;
  end if;

  return v_venta;
end $$;

revoke all on function public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid, timestamptz) from public, anon;
grant execute on function public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------
-- 6. Bitácora y anulación de ventas con desglose de combos
-- ---------------------------------------------------------
create or replace function public.detalle_venta_para_caja(p_venta uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_items jsonb;
begin
  if not public.puede_ver_bitacora() then raise exception 'No autorizado'; end if;

  with salidas as (
    select vi.producto_id,
           vi.nombre_producto as nombre,
           vi.cantidad as cant
      from public.venta_items vi
      join public.ventas v on v.id = vi.venta_id
     where vi.venta_id = p_venta
       and v.tenant_id = public.current_tenant_id()
       and vi.producto_id is not null
    union all
    select (comp->>'producto_id')::uuid as producto_id,
           coalesce(nullif(comp->>'nombre', ''), 'Producto') as nombre,
           coalesce((comp->>'cantidad_total')::numeric, 0) as cant
      from public.venta_items vi
      join public.ventas v on v.id = vi.venta_id
     cross join lateral jsonb_array_elements(coalesce(vi.combo_componentes, '[]'::jsonb)) comp
     where vi.venta_id = p_venta
       and v.tenant_id = public.current_tenant_id()
       and vi.combo_componentes is not null
  ), consolidado as (
    select producto_id, max(nombre) as nombre, round(sum(cant), 3) as cant
      from salidas
     group by producto_id
     having sum(cant) > 0
  )
  select jsonb_agg(jsonb_build_object(
           'producto_id', c.producto_id,
           'nombre', c.nombre,
           'cantidad', -c.cant,
           'motivo', 'venta') order by c.nombre)
    into v_items
    from consolidado c;

  return v_items;
end $$;

create or replace function public.bitacora_venta_al_registrar()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_items jsonb;
begin
  with salidas as (
    select vi.producto_id,
           vi.nombre_producto as nombre,
           vi.cantidad as cant
      from public.venta_items vi
     where vi.venta_id = new.id
       and vi.producto_id is not null
    union all
    select (comp->>'producto_id')::uuid as producto_id,
           coalesce(nullif(comp->>'nombre', ''), 'Producto') as nombre,
           coalesce((comp->>'cantidad_total')::numeric, 0) as cant
      from public.venta_items vi
     cross join lateral jsonb_array_elements(coalesce(vi.combo_componentes, '[]'::jsonb)) comp
     where vi.venta_id = new.id
       and vi.combo_componentes is not null
  ), consolidado as (
    select producto_id, max(nombre) as nombre, round(sum(cant), 3) as cant
      from salidas
     group by producto_id
     having sum(cant) > 0
  )
  select jsonb_agg(jsonb_build_object(
           'producto_id', c.producto_id,
           'nombre', c.nombre,
           'cantidad', -c.cant,
           'motivo', 'venta') order by c.nombre)
    into v_items
    from consolidado c;

  if v_items is not null then
    update public.movimientos_caja
       set items = public.bitacora_merge_items(items, v_items),
           referencia = coalesce(referencia, 'venta:' || new.id::text)
     where venta_id = new.id;
  end if;
  return new;
exception when others then
  return new;
end $$;

create or replace function public.anular_venta(p_venta uuid, p_motivo text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_venta public.ventas;
  v_turno uuid;
  v_items jsonb;
  v_motivo text;
begin
  select * into v_venta from public.ventas
   where id = p_venta and tenant_id = public.current_tenant_id() for update;
  if v_venta.id is null then raise exception 'Venta no encontrada'; end if;
  if v_venta.estado = 'anulada' then raise exception 'La venta ya fue anulada'; end if;

  if not public.puede_ver_bitacora() then
    raise exception 'No tenés permisos para anular ventas';
  end if;

  v_motivo := nullif(btrim(coalesce(p_motivo, '')), '');

  with entradas as (
    select vi.producto_id,
           vi.nombre_producto as nombre,
           vi.cantidad as cant
      from public.venta_items vi
     where vi.venta_id = v_venta.id
       and vi.producto_id is not null
    union all
    select (comp->>'producto_id')::uuid as producto_id,
           coalesce(nullif(comp->>'nombre', ''), 'Producto') as nombre,
           coalesce((comp->>'cantidad_total')::numeric, 0) as cant
      from public.venta_items vi
     cross join lateral jsonb_array_elements(coalesce(vi.combo_componentes, '[]'::jsonb)) comp
     where vi.venta_id = v_venta.id
       and vi.combo_componentes is not null
  ), consolidado as (
    select producto_id, max(nombre) as nombre, round(sum(cant), 3) as cant
      from entradas
     group by producto_id
     having sum(cant) > 0
  )
  select jsonb_agg(jsonb_build_object(
           'producto_id', c.producto_id,
           'nombre', c.nombre,
           'cantidad', c.cant,
           'motivo', 'anulacion') order by c.nombre)
    into v_items
    from consolidado c;

  -- Devolver el stock real de productos sueltos y componentes de combos
  perform set_config('kiosco.venta', '1', true);
  with entradas as (
    select vi.producto_id,
           vi.cantidad as cant
      from public.venta_items vi
     where vi.venta_id = v_venta.id
       and vi.producto_id is not null
    union all
    select (comp->>'producto_id')::uuid as producto_id,
           coalesce((comp->>'cantidad_total')::numeric, 0) as cant
      from public.venta_items vi
     cross join lateral jsonb_array_elements(coalesce(vi.combo_componentes, '[]'::jsonb)) comp
     where vi.venta_id = v_venta.id
       and vi.combo_componentes is not null
  ), consolidado as (
    select producto_id, round(sum(cant), 3) as cant
      from entradas
     group by producto_id
     having sum(cant) > 0
  )
  update public.productos p
     set stock = round(coalesce(p.stock, 0) + s.cant, 3),
         updated_at = now()
    from consolidado s
   where p.id = s.producto_id
     and p.tenant_id = v_venta.tenant_id;
  perform set_config('kiosco.venta', '', true);

  update public.ventas set estado = 'anulada' where id = v_venta.id;

  if v_venta.metodo_pago <> 'cuenta_corriente' then
    insert into public.movimientos_caja
      (tenant_id, turno_id, tipo, metodo_pago, monto, descripcion, items, venta_id, referencia)
    select v_venta.tenant_id, v_venta.turno_id, 'egreso_anulacion', v_venta.metodo_pago, v_venta.total,
           left('Anulación de venta' || coalesce(' — ' || v_motivo, ''), 500),
           coalesce(v_items, '[]'::jsonb), v_venta.id, 'venta-anulada:' || v_venta.id::text
     where not exists (select 1 from public.movimientos_caja m
                        where m.tenant_id = v_venta.tenant_id
                          and m.tipo::text = 'egreso_anulacion'
                          and m.venta_id = v_venta.id);
  else
    insert into public.movimientos_cuenta (cliente_id, tipo, monto, venta_id, notas)
    values (v_venta.cliente_id, 'pago', v_venta.total, v_venta.id, 'Anulación de venta');
  end if;

  select id into v_turno
    from public.turnos_caja
   where estado = 'abierto' and usuario_apertura = auth.uid();
  if v_turno is null then v_turno := v_venta.turno_id; end if;

  perform public.registrar_nota_stock(
    v_venta.tenant_id, v_turno,
    left('Devolución de stock por venta anulada' || coalesce(' (' || v_motivo || ')', ''), 500),
    coalesce(v_items, '[]'::jsonb), false, null,
    'venta-reversion:' || v_venta.id::text);

  return jsonb_build_object('venta', v_venta.id, 'items', coalesce(v_items, '[]'::jsonb));
end $$;

revoke all on function public.anular_venta(uuid, text) from public, anon;
grant execute on function public.anular_venta(uuid, text) to authenticated;

commit;
