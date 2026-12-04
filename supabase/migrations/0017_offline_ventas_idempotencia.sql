-- =========================================================
-- 0017: Modo Offline y Ventas Idempotentes
-- =========================================================
-- Contexto:
--  1. Agrega `idempotency_key` (uuid) y `offline_created_at` (timestamptz)
--     a la tabla `public.ventas`.
--  2. Crea el índice único multi-tenant `(tenant_id, idempotency_key)` para
--     impedir ventas duplicadas ante reintentos o sincronización offline.
--  3. Reemplaza `public.registrar_venta` (eliminando la firma anterior para
--     evitar ambigüedad PGRST203) con chequeo idempotente previo y manejo de
--     concurrencia (`pg_advisory_xact_lock` + `unique_violation`).
--
-- Idempotente: se puede volver a correr sin romper nada.
-- =========================================================

begin;

-- ---------------------------------------------------------
-- 1. Columnas de idempotencia y marca temporal offline
-- ---------------------------------------------------------
alter table public.ventas
  add column if not exists idempotency_key uuid,
  add column if not exists offline_created_at timestamptz;

comment on column public.ventas.idempotency_key is
  'UUID v4 generado en el cliente antes de enviar la venta; evita duplicados en reintentos/sincronización offline.';
comment on column public.ventas.offline_created_at is
  'Fecha/hora original en que se registró la venta localmente en modo sin conexión.';

create unique index if not exists uq_ventas_tenant_idempotency_key
  on public.ventas (tenant_id, idempotency_key)
  where idempotency_key is not null;

-- ---------------------------------------------------------
-- 2. Limpiar sobrecargas previas para evitar ambigüedad RPC
-- ---------------------------------------------------------
drop function if exists public.registrar_venta(jsonb, metodo_pago, numeric, uuid);
drop function if exists public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid);
drop function if exists public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid, timestamptz);

-- ---------------------------------------------------------
-- 3. RPC registrar_venta con garantía de idempotencia
-- ---------------------------------------------------------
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
  v_total numeric(12,2);
  v_venta uuid;
  v_vuelto numeric(12,2);
  v_items jsonb;
  v_invalidas integer;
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

  if exists (
    select 1 from jsonb_array_elements(p_items) i
     where i->>'producto_id' is null
        or (i->>'producto_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or (i->>'cantidad') is null
        or (i->>'cantidad') !~ '^[0-9]+(\.[0-9]{1,3})?$'
        or (i->>'cantidad')::numeric <= 0
  ) then
    raise exception 'Hay items con una cantidad inválida en la venta';
  end if;

  select jsonb_agg(jsonb_build_object('producto_id', producto_id, 'cantidad', cantidad)),
         count(*) filter (where cantidad is null)
    into v_items, v_invalidas
    from (
      select (i->>'producto_id')::uuid as producto_id,
             public.cantidad_valida_venta((i->>'producto_id')::uuid,
                                          sum((i->>'cantidad')::numeric)) as cantidad
        from jsonb_array_elements(p_items) i
       group by 1
    ) s;

  if v_invalidas > 0 then
    raise exception 'Hay items con una cantidad inválida en la venta (los productos por unidad se venden en enteros)';
  end if;

  select sum(round(p.precio_venta * (i->>'cantidad')::numeric, 2)) into v_total
    from jsonb_array_elements(v_items) i
    join public.productos p on p.id = (i->>'producto_id')::uuid;

  if v_total is null then
    raise exception 'Productos inválidos';
  end if;
  v_total := round(v_total, 2);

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

  insert into public.venta_items (venta_id, producto_id, nombre_producto, cantidad, precio_unitario, precio_costo, subtotal)
  select v_venta, p.id, p.nombre, (i->>'cantidad')::numeric, p.precio_venta, p.precio_costo,
         round(p.precio_venta * (i->>'cantidad')::numeric, 2)
    from jsonb_array_elements(v_items) i
    join public.productos p on p.id = (i->>'producto_id')::uuid;

  perform set_config('kiosco.venta', '1', true);
  update public.productos pr
     set stock = round(coalesce(pr.stock, 0) - s.cant, 3), updated_at = now()
    from (select (i->>'producto_id')::uuid as id, sum((i->>'cantidad')::numeric) as cant
            from jsonb_array_elements(v_items) i group by 1) s
   where pr.id = s.id;
  perform set_config('kiosco.venta', '', true);

  if p_metodo = 'cuenta_corriente' then
    insert into public.movimientos_cuenta (cliente_id, tipo, monto, venta_id, notas)
    values (p_cliente_id, 'cargo', v_total, v_venta, 'Venta a cuenta');
  else
    insert into public.movimientos_caja
      (turno_id, tipo, metodo_pago, monto, descripcion, venta_id, items, referencia)
    select v_turno, 'ingreso_venta', p_metodo, v_total, 'Venta', v_venta,
           jsonb_agg(jsonb_build_object(
             'producto_id', vi.producto_id,
             'nombre', vi.nombre_producto,
             'cantidad', -vi.cantidad,
             'motivo', 'venta') order by vi.nombre_producto),
           'venta:' || v_venta::text
      from public.venta_items vi
     where vi.venta_id = v_venta;
  end if;

  return v_venta;
end $$;

revoke all on function public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid, timestamptz) from public, anon;
grant execute on function public.registrar_venta(jsonb, metodo_pago, numeric, uuid, uuid, timestamptz) to authenticated;

commit;
