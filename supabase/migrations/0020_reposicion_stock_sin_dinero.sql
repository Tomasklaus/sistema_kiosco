-- =========================================================
-- 0020: Ingresos de stock sin movimiento de dinero (Reposición / Ajuste / etc.)
-- =========================================================
-- Contexto:
--  * Cuando el usuario realiza una "Reposición de stock" (mercadería ya comprada /
--    en depósito que solo se carga a la góndola) o un "Ajuste por inventario",
--    NO corresponde crear un registro en `compras_proveedor`, ni un egreso en caja,
--    ni marcar una deuda como `cuenta_corriente`.
--  * Nueva RPC atómica e idempotente `registrar_ingreso_stock_sin_dinero`:
--      - Suma únicamente `productos.stock` (NO modifica `precio_costo`).
--      - Registra auditoría por producto en `stock_operaciones` con su `motivo`
--        y referencia `ingreso:<operacion_id>`.
--      - NO inserta en `compras_proveedor` ni genera `egreso_proveedor`.
--      - NO exige un turno de caja abierto. Si el usuario tiene un turno abierto,
--        deja UNA nota informativa (`tipo = 'nota_stock'`, `monto = 0`,
--        `forma_pago = null`, `compra_id = null`, `proveedor = null`) en la bitácora.
--  * Guardia defensiva en `registrar_compra_mercaderia`: si recibe un motivo
--    distinto de `compra_proveedor`, delega automáticamente en
--    `registrar_ingreso_stock_sin_dinero` sin tocar `compras_proveedor` ni caja.
--
-- Idempotente: se puede volver a correr sin romper nada.

begin;

-- ---------------------------------------------------------
-- 0. Prerrequisito idempotente de `stock_operaciones` (migración 0015)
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


-- ---------------------------------------------------------
-- 1. RPC registrar_ingreso_stock_sin_dinero (atómica e idempotente)
-- ---------------------------------------------------------
-- p_items: [{producto_id, cantidad}]
create or replace function public.registrar_ingreso_stock_sin_dinero(
  p_items jsonb,
  p_motivo text default 'reposicion',
  p_detalle text default null,
  p_operacion uuid default null
) returns jsonb language plpgsql set search_path = public as $fn$
declare
  v_tenant uuid;
  v_turno uuid;
  v_op_id uuid;
  v_mov_id uuid;
  v_motivo text;
  v_ref text;
  v_det text;
  v_etiqueta text;
  v_desc text;
  v_resumen_items text := '';
  v_items_bitacora jsonb := '[]'::jsonb;
  v_cant_items integer := 0;
  v_item record;
  v_prod productos;
  v_cant numeric(12,3);
  v_stock_op_id uuid;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  v_tenant := current_tenant_id();
  if v_tenant is null then raise exception 'No se encontró el comercio del usuario'; end if;

  v_motivo := lower(coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'reposicion'));
  if v_motivo = 'compra_proveedor' then
    raise exception 'Para compras a proveedor usá registrar_compra_mercaderia.';
  end if;

  v_op_id := coalesce(p_operacion, gen_random_uuid());
  v_ref := 'ingreso:' || v_op_id::text;
  v_det := nullif(btrim(coalesce(p_detalle, '')), '');

  -- Serializa ejecuciones concurrentes de la misma operación para garantizar idempotencia.
  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || v_op_id::text, 0));

  if exists (
    select 1 from stock_operaciones s
     where s.tenant_id = v_tenant
       and (s.id = v_op_id or s.referencia = v_ref)
  ) then
    select m.id into v_mov_id
      from movimientos_caja m
     where m.tenant_id = v_tenant
       and m.referencia = v_ref
     limit 1;

    select count(*) into v_cant_items
      from stock_operaciones s
     where s.tenant_id = v_tenant
       and (s.id = v_op_id or s.referencia = v_ref);

    return jsonb_build_object(
      'operacion_id', v_op_id,
      'movimiento_id', v_mov_id,
      'motivo', v_motivo,
      'items_count', v_cant_items,
      'duplicado', true
    );
  end if;

  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Agregá al menos un producto con cantidad mayor a cero';
  end if;

  -- Silenciar el trigger por fila para escribir una única nota consolidada de bitácora.
  perform set_config('kiosco.bitacora_stock', '1', true);

  for v_item in
    select (e->>'producto_id')::uuid as producto_id,
           round(sum(coalesce((e->>'cantidad')::numeric, 0)), 3) as cantidad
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

    -- Solo actualiza el stock; NO modifica precio_costo.
    update productos
       set stock = round(coalesce(stock, 0) + v_cant, 3),
           updated_at = now()
     where id = v_prod.id;

    v_stock_op_id := case when v_cant_items = 0 then v_op_id else gen_random_uuid() end;

    insert into stock_operaciones (id, tenant_id, producto_id, cantidad, motivo, referencia)
    values (v_stock_op_id, v_tenant, v_prod.id, v_cant, v_motivo, v_ref);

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

  -- NO exige caja abierta. Si hay un turno abierto del operador, deja una nota informativa sin dinero.
  select id into v_turno
    from turnos_caja
   where estado = 'abierto' and usuario_apertura = auth.uid();

  if v_turno is not null then
    v_etiqueta := case v_motivo
      when 'reposicion' then 'Reposición de stock'
      when 'ajuste_inventario' then 'Ajuste por inventario'
      when 'devolucion_cliente' then 'Devolución de cliente'
      when 'carga_inicial' then 'Carga inicial'
      else 'Ingreso de stock'
    end;

    v_desc := left(v_etiqueta || ': ' || v_resumen_items, 500);

    insert into movimientos_caja
      (tenant_id, turno_id, tipo, metodo_pago, monto, descripcion,
       stock_involucrado, items, forma_pago, detalle, referencia, compra_id, proveedor)
    values
      (v_tenant, v_turno, 'nota_stock', 'efectivo', 0, v_desc,
       true, v_items_bitacora, null, v_det, v_ref, null, null)
    returning id into v_mov_id;
  end if;

  return jsonb_build_object(
    'operacion_id', v_op_id,
    'movimiento_id', v_mov_id,
    'motivo', v_motivo,
    'items_count', v_cant_items,
    'duplicado', false
  );
end $fn$;

revoke all on function public.registrar_ingreso_stock_sin_dinero(jsonb, text, text, uuid) from public, anon;
grant execute on function public.registrar_ingreso_stock_sin_dinero(jsonb, text, text, uuid) to authenticated;


-- ---------------------------------------------------------
-- 2. Guardia defensiva en registrar_compra_mercaderia (misma firma de 0016)
-- ---------------------------------------------------------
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
  v_res_sin_dinero jsonb;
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

  v_motivo := lower(coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'compra_proveedor'));

  -- Cualquier motivo distinto de compra a proveedor se deriva al ingreso de stock sin dinero.
  if v_motivo <> 'compra_proveedor' then
    v_res_sin_dinero := public.registrar_ingreso_stock_sin_dinero(
      p_items => p_items,
      p_motivo => v_motivo,
      p_detalle => p_detalle,
      p_operacion => p_operacion
    );
    return jsonb_build_object(
      'compra_id', v_res_sin_dinero->>'operacion_id',
      'movimiento_id', v_res_sin_dinero->'movimiento_id',
      'estado_pago', 'pendiente',
      'total', 0,
      'duplicado', coalesce((v_res_sin_dinero->>'duplicado')::boolean, false)
    );
  end if;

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
