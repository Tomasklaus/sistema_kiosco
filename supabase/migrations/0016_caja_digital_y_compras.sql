-- =========================================================
-- 0016: Apertura con Saldo Digital (MP) y Compras a Proveedor vinculadas a Caja
-- =========================================================
-- Contexto:
--  1. Apertura y Arqueo con Saldo Digital (Mercado Pago / Transferencia):
--     * Agrega `saldo_inicial_digital` y `saldo_digital_esperado` a `turnos_caja`.
--     * Actualiza `abrir_turno(p_monto_inicial, p_saldo_inicial_digital)` y
--       `cerrar_turno(p_efectivo_contado)` para calcular por separado:
--         - Efectivo esperado = monto_inicial + ventas/ingresos efvo. - egresos efvo.
--         - Saldo digital esperado = saldo_inicial_digital + ventas/ingresos digitales - egresos digitales.
--
--  2. Ingreso de Mercadería / Compra a Proveedor con descuento automático en Caja:
--     * Crea la tabla `compras_proveedor` y agrega `compra_id` y `proveedor` a
--       `movimientos_caja` con índice único para evitar duplicados.
--     * Crea la RPC transaccional e idempotente `registrar_compra_mercaderia` que:
--         - Soporta los 3 estados/medios de pago:
--             1) `efectivo`: suma el stock y registra un egreso en efectivo en la caja activa.
--             2) `transferencia`: suma el stock y registra un egreso digital (`mercadopago`) en la caja activa.
--             3) `pendiente`: suma el stock sin descontar dinero de la caja.
--         - Verifica que exista una caja abierta antes de descontar (`efectivo` o `transferencia`).
--         - Vincula el movimiento de caja con los productos ingresados y el `compra_id`.
--
-- Idempotente: se puede volver a correr sin romper nada.

begin;

-- ---------------------------------------------------------
-- 0. Prerrequisitos idempotentes (por si 0008 / 0009 / 0011 / 0015 no se corrieron antes)
-- ---------------------------------------------------------
do $$
begin
  alter type tipo_mov_caja add value if not exists 'nota_stock';
  alter type tipo_mov_caja add value if not exists 'egreso_anulacion';
exception when undefined_object then
  null;
end $$;

alter table public.movimientos_caja
  add column if not exists stock_involucrado boolean not null default false,
  add column if not exists items jsonb,
  add column if not exists forma_pago text,
  add column if not exists detalle text,
  add column if not exists referencia text;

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

create or replace function public.formato_cantidad(p_cantidad numeric)
returns text language sql immutable as $$
  select replace(replace(
           trim(trailing '.' from trim(trailing '0' from
             to_char(coalesce(p_cantidad, 0), 'FM999999999999990.999'))),
           '.', ','), '-', '−')
$$;

create or replace function public.bitacora_merge_items(p_items jsonb, p_linea jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(x order by orden), '[]'::jsonb) from (
    select jsonb_build_object(
             'producto_id', producto_id,
             'nombre',      max(nombre),
             'cantidad',    sum(cantidad),
             'motivo',      motivo) as x,
           max(nombre) as orden
      from (
        select coalesce(e->>'producto_id', '')                 as producto_id,
               coalesce(nullif(e->>'nombre', ''), 'Producto')  as nombre,
               coalesce((e->>'cantidad')::numeric, 0)          as cantidad,
               coalesce(nullif(e->>'motivo', ''), 'ajuste_manual') as motivo
          from jsonb_array_elements(coalesce(p_items, '[]'::jsonb) || coalesce(p_linea, '[]'::jsonb)) e
      ) l
     group by producto_id, motivo
     having sum(cantidad) <> 0
  ) g;
$$;

-- ---------------------------------------------------------
-- 1. Saldo digital inicial y esperado en turnos_caja
-- ---------------------------------------------------------
alter table public.turnos_caja
  add column if not exists saldo_inicial_digital  numeric(12,2) not null default 0,
  add column if not exists saldo_digital_esperado numeric(12,2);

comment on column public.turnos_caja.saldo_inicial_digital is
  'Saldo inicial en cuenta digital (Mercado Pago / Transferencia) al abrir el turno.';
comment on column public.turnos_caja.saldo_digital_esperado is
  'Saldo digital esperado al cerrar: saldo_inicial_digital + ingresos digitales - egresos digitales.';


-- ---------------------------------------------------------
-- 2. Aporte de un movimiento al efectivo y al saldo digital del turno
-- ---------------------------------------------------------
create or replace function public.mov_tipo_mueve_dinero(p_tipo tipo_mov_caja)
returns boolean language sql immutable as $$
  select p_tipo::text <> 'nota_stock'
$$;

create or replace function public.mov_aporte_efectivo(
  p_tipo tipo_mov_caja,
  p_metodo metodo_pago,
  p_monto numeric
) returns numeric language sql immutable as $$
  select case
           when p_metodo::text <> 'efectivo' then 0::numeric
           when not public.mov_tipo_mueve_dinero(p_tipo) then 0::numeric
           when p_tipo::text like 'ingreso%' then coalesce(p_monto, 0)
           else -coalesce(p_monto, 0)
         end
$$;

create or replace function public.mov_aporte_digital(
  p_tipo tipo_mov_caja,
  p_metodo metodo_pago,
  p_monto numeric
) returns numeric language sql immutable as $$
  select case
           when p_metodo::text = 'efectivo' then 0::numeric
           when not public.mov_tipo_mueve_dinero(p_tipo) then 0::numeric
           when p_tipo::text like 'ingreso%' then coalesce(p_monto, 0)
           else -coalesce(p_monto, 0)
         end
$$;

grant execute on function public.mov_tipo_mueve_dinero(tipo_mov_caja) to authenticated;
grant execute on function public.mov_aporte_efectivo(tipo_mov_caja, metodo_pago, numeric) to authenticated;
grant execute on function public.mov_aporte_digital(tipo_mov_caja, metodo_pago, numeric) to authenticated;


-- ---------------------------------------------------------
-- 3. abrir_turno y cerrar_turno con saldo digital
-- ---------------------------------------------------------
-- Se elimina la firma de 1 argumento para que PostgREST no tenga ambigüedad con defaults.
drop function if exists public.abrir_turno(numeric);
drop function if exists public.abrir_turno(numeric, numeric);

create or replace function public.abrir_turno(
  p_monto_inicial numeric default 0,
  p_saldo_inicial_digital numeric default 0
) returns uuid language plpgsql as $$
declare v_id uuid;
begin
  if not public.suscripcion_operativa() then
    raise exception 'Tu suscripción o período de prueba venció. Reactivala desde Configuración.';
  end if;
  if exists (select 1 from turnos_caja where estado = 'abierto' and usuario_apertura = auth.uid()) then
    raise exception 'Ya tenés un turno abierto';
  end if;

  insert into turnos_caja (monto_inicial, saldo_inicial_digital)
  values (
    greatest(round(coalesce(p_monto_inicial, 0), 2), 0),
    greatest(round(coalesce(p_saldo_inicial_digital, 0), 2), 0)
  )
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.abrir_turno(numeric, numeric) from public, anon;
grant execute on function public.abrir_turno(numeric, numeric) to authenticated;

create or replace function public.cerrar_turno(p_efectivo_contado numeric)
returns jsonb language plpgsql as $$
declare
  v_t turnos_caja;
  v_esperado numeric(12,2);
  v_digital_esperado numeric(12,2);
begin
  select * into v_t from turnos_caja where estado = 'abierto' and usuario_apertura = auth.uid();
  if v_t.id is null then raise exception 'No tenés un turno abierto'; end if;

  select v_t.monto_inicial
         + coalesce(sum(public.mov_aporte_efectivo(tipo, metodo_pago, monto)), 0),
         coalesce(v_t.saldo_inicial_digital, 0)
         + coalesce(sum(public.mov_aporte_digital(tipo, metodo_pago, monto)), 0)
    into v_esperado, v_digital_esperado
    from movimientos_caja
   where turno_id = v_t.id;

  update turnos_caja
     set estado = 'cerrado',
         cerrado_at = now(),
         usuario_cierre = auth.uid(),
         efectivo_esperado = v_esperado,
         saldo_digital_esperado = v_digital_esperado,
         efectivo_contado = p_efectivo_contado,
         diferencia = p_efectivo_contado - v_esperado
   where id = v_t.id;

  return jsonb_build_object(
    'esperado', v_esperado,
    'digital_esperado', v_digital_esperado,
    'contado', p_efectivo_contado,
    'diferencia', p_efectivo_contado - v_esperado
  );
end $$;

revoke all on function public.cerrar_turno(numeric) from public, anon;
grant execute on function public.cerrar_turno(numeric) to authenticated;


-- ---------------------------------------------------------
-- 4. Tabla compras_proveedor y vínculo en movimientos_caja
-- ---------------------------------------------------------
create table if not exists public.compras_proveedor (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default current_tenant_id() references tenants(id) on delete cascade,
  turno_id      uuid references turnos_caja(id) on delete set null,
  movimiento_id uuid references movimientos_caja(id) on delete set null,
  proveedor     text,
  referencia    text,
  detalle       text,
  motivo        text not null default 'compra_proveedor',
  estado_pago   text not null default 'pendiente'
                check (estado_pago in ('efectivo', 'transferencia', 'pendiente')),
  total         numeric(12,2) not null default 0 check (total >= 0),
  items         jsonb not null default '[]'::jsonb,
  usuario_id    uuid not null default auth.uid() references profiles(id),
  created_at    timestamptz not null default now()
);

comment on table public.compras_proveedor is
  'Ingresos de mercadería / compras a proveedores vinculados al stock y opcionalmente a un egreso de caja.';

create index if not exists ix_compras_proveedor_tenant_fecha
  on public.compras_proveedor(tenant_id, created_at desc);

create unique index if not exists un_compras_proveedor_referencia
  on public.compras_proveedor(tenant_id, referencia)
  where referencia is not null;

alter table public.compras_proveedor enable row level security;

drop policy if exists "tenant_select" on public.compras_proveedor;
drop policy if exists "tenant_insert" on public.compras_proveedor;
drop policy if exists "tenant_update" on public.compras_proveedor;

create policy "tenant_select" on public.compras_proveedor
  for select using (tenant_id = current_tenant_id());
create policy "tenant_insert" on public.compras_proveedor
  for insert with check (tenant_id = current_tenant_id());
create policy "tenant_update" on public.compras_proveedor
  for update using (tenant_id = current_tenant_id()) with check (tenant_id = current_tenant_id());

grant select, insert, update on public.compras_proveedor to authenticated;

alter table public.movimientos_caja
  add column if not exists compra_id uuid references public.compras_proveedor(id) on delete set null,
  add column if not exists proveedor text;

create unique index if not exists un_movimiento_por_compra
  on public.movimientos_caja(tenant_id, compra_id)
  where compra_id is not null;


-- ---------------------------------------------------------
-- 5. RPC registrar_compra_mercaderia (atómica e idempotente)
-- ---------------------------------------------------------
-- p_items: [{producto_id, cantidad, costo_unitario?}]
-- p_estado_pago: 'efectivo' | 'transferencia' | 'pendiente'
create or replace function public.registrar_compra_mercaderia(
  p_items jsonb,
  p_estado_pago text default 'pendiente',
  p_proveedor text default null,
  p_total numeric default null,
  p_motivo text default 'compra_proveedor',
  p_referencia text default null,
  p_detalle text default null,
  p_operacion uuid default null
) returns jsonb language plpgsql set search_path = public as $fn$
declare
  v_tenant uuid;
  v_turno uuid;
  v_compra_id uuid;
  v_mov_id uuid;
  v_estado text;
  v_metodo_caja metodo_pago;
  v_proveedor text;
  v_ref text;
  v_det text;
  v_motivo text;
  v_total_calc numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_items_bitacora jsonb := '[]'::jsonb;
  v_resumen_items text := '';
  v_cant_items integer := 0;
  v_item record;
  v_prod productos;
  v_cant numeric(12,3);
  v_costo numeric(12,2);
  v_desc text;
  v_det_mov text;
  v_ref_mov text;
  v_existente compras_proveedor;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  v_tenant := current_tenant_id();
  if v_tenant is null then raise exception 'No se encontró el comercio del usuario'; end if;

  v_compra_id := coalesce(p_operacion, gen_random_uuid());

  -- Idempotencia: si la operación ya se ejecutó (doble clic / reintento), devolverla sin duplicar.
  select * into v_existente
    from compras_proveedor
   where id = v_compra_id and tenant_id = v_tenant;
  if v_existente.id is not null then
    return jsonb_build_object(
      'compra_id', v_existente.id,
      'movimiento_id', v_existente.movimiento_id,
      'estado_pago', v_existente.estado_pago,
      'total', v_existente.total,
      'duplicado', true
    );
  end if;

  -- Normalizar estado / medio de pago
  v_estado := lower(btrim(coalesce(p_estado_pago, 'pendiente')));
  if v_estado in ('efectivo') then
    v_estado := 'efectivo';
    v_metodo_caja := 'efectivo'::metodo_pago;
  elsif v_estado in ('transferencia', 'mercadopago', 'mp', 'digital') then
    v_estado := 'transferencia';
    v_metodo_caja := 'mercadopago'::metodo_pago;
  elsif v_estado in ('pendiente', 'cuenta_corriente', 'sin_caja', 'fiado') then
    v_estado := 'pendiente';
    v_metodo_caja := 'efectivo'::metodo_pago;
  else
    raise exception 'Estado de pago inválido (%). Usá efectivo, transferencia o pendiente.', p_estado_pago;
  end if;

  -- Buscar caja activa del operador
  select id into v_turno
    from turnos_caja
   where estado = 'abierto' and usuario_apertura = auth.uid();

  -- Si requiere descontar de caja y no hay caja abierta, avisar claramente y abortar
  if v_estado in ('efectivo', 'transferencia') and v_turno is null then
    raise exception 'No hay una caja abierta. Abrí un turno de caja para descontar el pago en % o elegí "Pendiente / Cuenta corriente".',
      case when v_estado = 'efectivo' then 'efectivo' else 'transferencia / Mercado Pago' end;
  end if;

  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Agregá al menos un producto con cantidad mayor a cero';
  end if;

  v_proveedor := nullif(btrim(coalesce(p_proveedor, '')), '');
  v_ref := nullif(btrim(coalesce(p_referencia, '')), '');
  v_det := nullif(btrim(coalesce(p_detalle, '')), '');
  v_motivo := coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'compra_proveedor');

  if v_ref is not null and exists (
    select 1 from compras_proveedor c where c.tenant_id = v_tenant and c.referencia = v_ref
  ) then
    raise exception 'Ya se registró una compra con el comprobante "%".', v_ref;
  end if;

  -- Silenciar el trigger por fila para escribir un único movimiento consolidado de la compra
  perform set_config('kiosco.bitacora_stock', '1', true);

  for v_item in
    select (e->>'producto_id')::uuid as producto_id,
           round(sum(coalesce((e->>'cantidad')::numeric, 0)), 3) as cantidad,
           max((e->>'costo_unitario')::numeric) as costo_unitario
      from jsonb_array_elements(p_items) e
     where (e->>'producto_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     group by (e->>'producto_id')::uuid
  loop
    v_cant := coalesce(v_item.cantidad, 0);
    if v_cant <= 0 then
      perform set_config('kiosco.bitacora_stock', '0', true);
      raise exception 'Las cantidades a ingresar deben ser mayores a cero';
    end if;

    select * into v_prod
      from productos
     where id = v_item.producto_id and tenant_id = v_tenant
     for update;

    if v_prod.id is null then
      perform set_config('kiosco.bitacora_stock', '0', true);
      raise exception 'Producto no encontrado';
    end if;

    if v_prod.unidad_venta::text = 'unit' and v_cant % 1 <> 0 then
      perform set_config('kiosco.bitacora_stock', '0', true);
      raise exception 'El producto "%" se vende por unidad y no admite decimales', v_prod.nombre;
    end if;

    v_costo := round(coalesce(nullif(v_item.costo_unitario, 0), v_prod.precio_costo, 0), 2);
    if v_costo < 0 then v_costo := 0; end if;

    update productos
       set stock = round(coalesce(stock, 0) + v_cant, 3),
           precio_costo = case when v_item.costo_unitario is not null and v_item.costo_unitario > 0
                               then round(v_item.costo_unitario, 2)
                               else precio_costo end,
           updated_at = now()
     where id = v_prod.id;

    v_total_calc := v_total_calc + round(v_cant * v_costo, 2);
    v_cant_items := v_cant_items + 1;

    if v_cant_items <= 3 then
      v_resumen_items := concat_ws(', ', nullif(v_resumen_items, ''),
        v_prod.nombre || ' (+' || formato_cantidad(v_cant) || ')');
    end if;

    v_items_bitacora := bitacora_merge_items(
      v_items_bitacora,
      jsonb_build_array(jsonb_build_object(
        'producto_id', v_prod.id,
        'nombre', v_prod.nombre,
        'cantidad', v_cant,
        'motivo', v_motivo
      ))
    );
  end loop;

  perform set_config('kiosco.bitacora_stock', '0', true);

  if v_cant_items = 0 then
    raise exception 'No se encontraron productos válidos para ingresar';
  end if;
  if v_cant_items > 3 then
    v_resumen_items := v_resumen_items || ' (+' || (v_cant_items - 3)::text || ' más)';
  end if;

  v_total := round(coalesce(p_total, v_total_calc, 0), 2);
  if v_estado in ('efectivo', 'transferencia') and v_total <= 0 then
    raise exception 'Indicá un monto total de compra mayor a $0 para descontar de la caja (o elegí Pendiente / Cuenta corriente).';
  end if;
  if v_total < 0 then v_total := 0; end if;

  -- Insertar registro maestro de la compra
  insert into compras_proveedor
    (id, tenant_id, turno_id, proveedor, referencia, detalle, motivo, estado_pago, total, items)
  values
    (v_compra_id, v_tenant, v_turno, v_proveedor, v_ref, v_det, v_motivo, v_estado, v_total, v_items_bitacora);

  v_ref_mov := coalesce(v_ref, 'compra:' || v_compra_id::text);
  if exists (select 1 from movimientos_caja m where m.tenant_id = v_tenant and m.referencia = v_ref_mov) then
    v_ref_mov := 'compra:' || v_compra_id::text;
  end if;

  v_det_mov := trim(both ' — ' from concat_ws(' — ',
    case when v_proveedor is not null then 'Proveedor: ' || v_proveedor else null end,
    v_det,
    case when v_estado = 'pendiente' then 'Pago pendiente / Cuenta corriente (no descuenta de caja)' else null end
  ));

  if v_estado in ('efectivo', 'transferencia') then
    v_desc := left(
      'Compra mercadería'
      || coalesce(' — ' || v_proveedor, '')
      || ': ' || v_resumen_items,
      500
    );

    insert into movimientos_caja
      (tenant_id, turno_id, tipo, metodo_pago, monto, descripcion,
       stock_involucrado, items, forma_pago, detalle, referencia, compra_id, proveedor)
    values
      (v_tenant, v_turno, 'egreso_proveedor', v_metodo_caja, v_total, v_desc,
       true, v_items_bitacora, v_estado, nullif(v_det_mov, ''), v_ref_mov, v_compra_id, v_proveedor)
    returning id into v_mov_id;

    update compras_proveedor set movimiento_id = v_mov_id where id = v_compra_id;
  elsif v_turno is not null then
    -- Pago pendiente: no mueve dinero en la caja del turno, pero deja trazabilidad en la bitácora
    v_desc := left(
      'Ingreso de stock (a pagar)'
      || coalesce(' — ' || v_proveedor, '')
      || ': ' || v_resumen_items,
      500
    );

    insert into movimientos_caja
      (tenant_id, turno_id, tipo, metodo_pago, monto, descripcion,
       stock_involucrado, items, forma_pago, detalle, referencia, compra_id, proveedor)
    values
      (v_tenant, v_turno, 'nota_stock', 'efectivo', 0, v_desc,
       true, v_items_bitacora, 'cuenta_corriente', nullif(v_det_mov, ''), v_ref_mov, v_compra_id, v_proveedor)
    returning id into v_mov_id;

    update compras_proveedor set movimiento_id = v_mov_id where id = v_compra_id;
  end if;

  return jsonb_build_object(
    'compra_id', v_compra_id,
    'movimiento_id', v_mov_id,
    'estado_pago', v_estado,
    'total', v_total,
    'duplicado', false
  );
end $fn$;

revoke all on function public.registrar_compra_mercaderia(jsonb, text, text, numeric, text, text, text, uuid) from public, anon;
grant execute on function public.registrar_compra_mercaderia(jsonb, text, text, numeric, text, text, text, uuid) to authenticated;

commit;
