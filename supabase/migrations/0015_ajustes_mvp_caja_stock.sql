-- =========================================================
-- 0015: Ajustes finales del MVP (caja, bitácora y stock)
-- =========================================================
-- Contexto:
--  1. "-$1,00" en la caja: las notas de stock (`nota_stock`) se guardaban con
--     monto = 1 porque `movimientos_caja` exige `check (monto > 0)` (0001).
--     La columna es numeric(12,2) en PESOS, así que no eran "centavos" sino
--     $1,00 reales, y la pantalla de Caja las mostraba como un egreso "−$1,00".
--     → Las notas de stock pasan a tener monto 0 (sólo ellas pueden tener 0),
--       se corrigen las filas históricas y `registrar_nota_stock` escribe 0.
--
--  2. Stock duplicado / pisado al cargar mercadería:
--     * La app mandaba el motivo de stock con `set_bitacora_contexto` en una
--       llamada y el UPDATE de `productos` en OTRA: son transacciones distintas,
--       así que el trigger nunca veía el motivo, el comprobante ni el medio de
--       pago (`set_config(..., true)` vive sólo dentro de la transacción).
--     * El formulario enviaba el stock ABSOLUTO calculado en el navegador. Si
--       entre que se abría el formulario y se guardaba hubo ventas, el UPDATE
--       las pisaba (stock inflado). Un reintento de red podía reenviar el cambio.
--     → Nueva RPC `ajustar_stock_producto`: suma/resta una CANTIDAD (delta) con
--       bloqueo de fila, en una sola transacción junto con el contexto de la
--       bitácora, y es idempotente por `p_operacion` (tabla `stock_operaciones`).
--       Además rechaza cargar dos veces el mismo comprobante al mismo producto.
--     * `bitacora_stock_inicial` deja explícito que el alta sólo DOCUMENTA el
--       stock inicial (no lo vuelve a sumar).
--
--  3. Doble envío de un egreso (doble clic / reintento): `registrar_egreso`
--     devuelve el mismo movimiento si llega uno idéntico en los últimos 15 s.
--
-- Idempotente: se puede volver a correr sin romper nada.

begin;

-- ---------------------------------------------------------
-- 1. Notas de stock con monto 0
-- ---------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select conname
      from pg_constraint
     where conrelid = 'public.movimientos_caja'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ~* 'monto\s*>\s*'
       and conname <> 'movimientos_caja_monto_valido'
  loop
    execute format('alter table public.movimientos_caja drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.movimientos_caja drop constraint if exists movimientos_caja_monto_valido;
alter table public.movimientos_caja
  add constraint movimientos_caja_monto_valido
  check (monto > 0 or (tipo::text = 'nota_stock' and monto = 0));

comment on constraint movimientos_caja_monto_valido on public.movimientos_caja is
  'Todo movimiento de dinero es > 0. Sólo las notas de stock (sin dinero) llevan monto 0.';

-- Filas históricas: las notas de stock nunca movieron dinero.
update public.movimientos_caja
   set monto = 0
 where tipo::text = 'nota_stock'
   and monto <> 0;

-- Misma firma que 0009: sólo cambia el monto (0 en lugar de 1).
create or replace function public.registrar_nota_stock(
  p_tenant uuid,
  p_turno uuid,
  p_descripcion text,
  p_items jsonb,
  p_stock_involucrado boolean default false,
  p_detalle text default null,
  p_referencia text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if coalesce(jsonb_array_length(p_items), 0) = 0 then return null; end if;

  if p_referencia is not null then
    update movimientos_caja
       set items = bitacora_merge_items(items, p_items),
           descripcion = left(coalesce(p_descripcion, descripcion), 500),
           stock_involucrado = stock_involucrado or coalesce(p_stock_involucrado, false)
     where tenant_id = p_tenant and referencia = p_referencia
    returning id into v_id;
    if v_id is not null then return v_id; end if;
  end if;

  -- La nota no mueve dinero: monto 0 (ver constraint movimientos_caja_monto_valido).
  insert into movimientos_caja
    (tenant_id, turno_id, tipo, metodo_pago, monto, descripcion,
     items, stock_involucrado, detalle, referencia)
  values
    (p_tenant, p_turno, 'nota_stock', 'efectivo', 0, left(p_descripcion, 500),
     p_items, coalesce(p_stock_involucrado, false), p_detalle, p_referencia)
  returning id into v_id;

  return v_id;
end $$;

grant execute on function public.registrar_nota_stock(uuid, uuid, text, jsonb, boolean, text, text) to authenticated;


-- ---------------------------------------------------------
-- 2. Alta de producto: el stock inicial se documenta, no se vuelve a sumar
-- ---------------------------------------------------------
create or replace function bitacora_stock_inicial()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.stock, 0) <> 0 then
    -- El INSERT ya dejó el stock: modo bitácora para que ajustar_stock NO lo sume otra vez.
    perform set_config('kiosco.bitacora_stock', '1', true);
    begin
      perform ajustar_stock(
        new.id, new.stock, 'carga_inicial', 'Alta de producto', true, null,
        'producto:' || new.id::text || ':alta');
    exception when others then
      raise warning 'Bitácora de alta no registrada (producto %): %', new.id, sqlerrm;
    end;
    perform set_config('kiosco.bitacora_stock', '', true);
  end if;
  return new;
end $$;


-- ---------------------------------------------------------
-- 3. Ajuste de stock atómico e idempotente
-- ---------------------------------------------------------
create table if not exists public.stock_operaciones (
  id          uuid primary key,
  tenant_id   uuid not null default current_tenant_id() references tenants(id) on delete cascade,
  producto_id uuid not null references productos(id) on delete cascade,
  cantidad    numeric(12,3) not null,
  motivo      text,
  referencia  text,
  usuario_id  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);

comment on table public.stock_operaciones is
  'Una fila por cambio de stock hecho desde la app: evita aplicar dos veces la misma operación.';

create index if not exists ix_stock_operaciones_ref
  on public.stock_operaciones(tenant_id, producto_id, referencia)
  where referencia is not null;

alter table public.stock_operaciones enable row level security;
drop policy if exists "tenant_select" on public.stock_operaciones;
drop policy if exists "tenant_insert" on public.stock_operaciones;
create policy "tenant_select" on public.stock_operaciones
  for select using (tenant_id = current_tenant_id());
create policy "tenant_insert" on public.stock_operaciones
  for insert with check (tenant_id = current_tenant_id());
grant select, insert on public.stock_operaciones to authenticated;

-- p_cantidad: unidades/kilos que ENTRAN (> 0) o SALEN (< 0). Nunca el stock final.
-- p_operacion: id generado por la app para ese guardado (reintentos = no-op).
-- SECURITY INVOKER: respeta las políticas RLS de `productos`.
create or replace function public.ajustar_stock_producto(
  p_producto uuid,
  p_cantidad numeric,
  p_operacion uuid,
  p_motivo text default null,
  p_detalle text default null,
  p_afecta_caja boolean default null,
  p_referencia text default null,
  p_metodo_pago text default null
) returns numeric language plpgsql set search_path = public as $fn$
declare
  v_prod productos;
  v_delta numeric(12,3);
  v_ref text;
  v_nuevo numeric(12,3);
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if p_operacion is null then raise exception 'Falta el identificador de la operación de stock'; end if;
  v_delta := round(coalesce(p_cantidad, 0), 3);

  -- Bloqueo de fila: dos cargas simultáneas del mismo producto se aplican en serie.
  select * into v_prod from productos
   where id = p_producto and tenant_id = current_tenant_id()
   for update;
  if v_prod.id is null then raise exception 'Producto no encontrado'; end if;

  -- Reintento / doble clic: esa operación ya se aplicó.
  if exists (select 1 from stock_operaciones where id = p_operacion) then
    return v_prod.stock;
  end if;
  if v_delta = 0 then return v_prod.stock; end if;

  if v_prod.unidad_venta::text = 'unit' and v_delta % 1 <> 0 then
    raise exception 'Un producto por unidad no admite cantidades con decimales';
  end if;
  if v_delta < 0 and coalesce(v_prod.stock, 0) + v_delta < 0 then
    raise exception 'El stock quedaría negativo (hay % y se quieren descontar %)',
      formato_cantidad(coalesce(v_prod.stock, 0)), formato_cantidad(abs(v_delta));
  end if;

  v_ref := nullif(btrim(coalesce(p_referencia, '')), '');
  -- El mismo comprobante no se suma dos veces al mismo producto.
  if v_ref is not null and v_delta > 0 and exists (
    select 1 from stock_operaciones s
     where s.tenant_id = v_prod.tenant_id
       and s.producto_id = v_prod.id
       and s.referencia = v_ref
       and s.cantidad > 0
  ) then
    raise exception 'El comprobante % ya se cargó para este producto. Revisá la bitácora antes de volver a sumarlo.', v_ref;
  end if;

  insert into stock_operaciones (id, tenant_id, producto_id, cantidad, motivo, referencia)
  values (p_operacion, v_prod.tenant_id, v_prod.id, v_delta, nullif(btrim(coalesce(p_motivo, '')), ''), v_ref)
  on conflict (id) do nothing;
  if not found then return v_prod.stock; end if;

  -- Contexto para el trigger de bitácora, en ESTA misma transacción.
  perform set_bitacora_contexto(p_motivo, p_detalle, p_afecta_caja, v_ref);
  perform set_config('kiosco.metodo_pago_stock', coalesce(nullif(btrim(coalesce(p_metodo_pago, '')), ''), ''), true);

  update productos
     set stock = round(coalesce(stock, 0) + v_delta, 3), updated_at = now()
   where id = v_prod.id
  returning stock into v_nuevo;

  perform set_bitacora_contexto(null, null, null, null);
  perform set_config('kiosco.metodo_pago_stock', '', true);

  return v_nuevo;
end $fn$;

revoke all on function public.ajustar_stock_producto(uuid, numeric, uuid, text, text, boolean, text, text) from public, anon;
grant execute on function public.ajustar_stock_producto(uuid, numeric, uuid, text, text, boolean, text, text) to authenticated;


-- ---------------------------------------------------------
-- 4. Egresos: un doble envío no duplica el gasto
-- ---------------------------------------------------------
-- Misma firma que 0011.
create or replace function registrar_egreso(
  p_monto numeric,
  p_concepto text,
  p_detalle text default null,
  p_stock_involucrado boolean default false,
  p_items jsonb default null,
  p_referencia text default null,
  p_forma_pago text default 'efectivo',
  p_metodo_pago text default 'efectivo'
) returns uuid language plpgsql as $$
declare
  v_turno uuid; v_id uuid; v_desc text; v_detalle text; v_ref text;
  v_metodo metodo_pago;
begin
  select id into v_turno from turnos_caja where estado = 'abierto' and usuario_apertura = auth.uid();
  if v_turno is null then raise exception 'No tenés un turno de caja abierto'; end if;
  if coalesce(p_monto, 0) <= 0 then raise exception 'El monto del egreso debe ser mayor a cero'; end if;

  v_desc := nullif(btrim(coalesce(p_concepto, '')), '');
  if v_desc is null then raise exception 'Indicá el concepto del egreso'; end if;

  v_detalle := nullif(btrim(coalesce(p_detalle, '')), '');
  if v_detalle is not null then v_desc := v_desc || ' — ' || v_detalle; end if;
  v_desc := left(v_desc, 500);

  v_ref := nullif(btrim(coalesce(p_referencia, '')), '');

  v_metodo := case
                when lower(btrim(coalesce(p_metodo_pago, '')))
                     in ('mercadopago', 'transferencia', 'mp', 'digital')
                  then 'mercadopago'::metodo_pago
                else 'efectivo'::metodo_pago
              end;

  -- Doble clic / reintento: el mismo egreso en los últimos 15 s es el mismo gasto.
  select m.id into v_id
    from movimientos_caja m
   where m.turno_id = v_turno
     and m.tipo::text = 'egreso_proveedor'
     and m.monto = p_monto
     and m.metodo_pago = v_metodo
     and m.descripcion = v_desc
     and coalesce(m.referencia, '') = coalesce(v_ref, '')
     and m.created_at > now() - interval '15 seconds'
   order by m.created_at desc
   limit 1;
  if v_id is not null then return v_id; end if;

  insert into movimientos_caja
    (turno_id, tipo, metodo_pago, monto, descripcion,
     stock_involucrado, items, forma_pago, detalle, referencia)
  values
    (v_turno, 'egreso_proveedor', v_metodo, p_monto, v_desc,
     coalesce(p_stock_involucrado, false), p_items,
     nullif(btrim(coalesce(p_forma_pago, '')), ''), v_detalle, v_ref)
  returning id into v_id;

  return v_id;
exception
  when unique_violation then
    raise exception 'Ya existe un egreso con esa referencia (¿comprobante repetido?)';
end $$;

revoke all on function registrar_egreso(numeric, text, text, boolean, jsonb, text, text, text) from public, anon;
grant execute on function registrar_egreso(numeric, text, text, boolean, jsonb, text, text, text) to authenticated;

-- Misma firma que 0011; la marca de stock no se repite si el egreso ya existía.
create or replace function registrar_egreso_stock(
  p_monto numeric,
  p_concepto text,
  p_detalle text default null,
  p_motivo text default 'compra_proveedor',
  p_referencia text default null,
  p_forma_pago text default 'efectivo',
  p_metodo_pago text default 'efectivo'
) returns uuid language plpgsql as $$
declare v_id uuid; v_det text; v_linea text;
begin
  v_det := nullif(btrim(coalesce(p_detalle, '')), '');

  v_id := registrar_egreso(
    p_monto => p_monto,
    p_concepto => p_concepto,
    p_detalle => v_det,
    p_stock_involucrado => true,
    p_items => null,
    p_referencia => p_referencia,
    p_forma_pago => p_forma_pago,
    p_metodo_pago => p_metodo_pago);

  v_linea := 'Ingreso de stock: ' || coalesce(nullif(p_motivo, ''), 'compra_proveedor');
  update movimientos_caja
     set detalle = trim(both E'\n' from concat_ws(E'\n', nullif(detalle, ''), v_linea)),
         stock_involucrado = true
   where id = v_id
     and position(v_linea in coalesce(detalle, '')) = 0;

  return v_id;
end $$;

revoke all on function registrar_egreso_stock(numeric, text, text, text, text, text, text) from public, anon;
grant execute on function registrar_egreso_stock(numeric, text, text, text, text, text, text) to authenticated;

commit;
