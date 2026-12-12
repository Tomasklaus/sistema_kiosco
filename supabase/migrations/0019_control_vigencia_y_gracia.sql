-- =========================================================
-- 0019: Control de vigencia, período de gracia (3 días) y
--       validación integral de tenant activo en DB
-- =========================================================
-- Qué hace esta migración (idempotente):
--  1. Actualiza `public.suscripcion_operativa(p_tenant)` para exigir que:
--       - El usuario sea SuperAdmin (`is_platform_admin()`), O
--       - `tenants.activo = true` AND exista suscripción en estado
--         `('activa', 'prueba')` cuya `fecha_fin` sea nula o esté dentro
--         de los 3 días de gracia posteriores al vencimiento
--         (`fecha_fin + interval '3 days' >= now()`).
--     Con esto, `abrir_turno` y `registrar_venta` rechazan operaciones de
--     comercios suspendidos o con el período de gracia agotado directamente
--     en Postgres.
--  2. Actualiza `public.admin_agregar_dias_suscripcion` para que al sumar
--     días positivos desde el panel de SuperAdmin, si el comercio estaba
--     suspendido (`tenants.activo = false`) o su suscripción estaba pausada,
--     inactiva o cancelada y la nueva fecha pasa a ser futura, se reactive
--     de inmediato.
-- =========================================================

begin;

create or replace function public.suscripcion_operativa(p_tenant uuid default current_tenant_id())
returns boolean language sql stable security definer set search_path = public as $$
  select
    public.is_platform_admin()
    or (
      exists (
        select 1
          from public.tenants t
         where t.id = p_tenant
           and t.activo = true
      )
      and exists (
        select 1
          from public.suscripciones s
         where s.tenant_id = p_tenant
           and s.estado in ('activa', 'prueba')
           and (s.fecha_fin is null or s.fecha_fin + interval '3 days' >= now())
      )
    )
$$;

grant execute on function public.suscripcion_operativa(uuid) to authenticated;

create or replace function public.admin_agregar_dias_suscripcion(
  p_tenant_id uuid,
  p_dias int
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
  v_sub public.suscripciones;
  v_base timestamptz;
  v_nueva_fin timestamptz;
  v_nuevo_estado text;
begin
  if not public.is_platform_admin() then raise exception 'No autorizado'; end if;
  if p_dias is null or p_dias = 0 then raise exception 'Indicá una cantidad de días distinta de cero'; end if;

  select id into v_owner
    from public.profiles
   where tenant_id = p_tenant_id
   order by (case when rol = 'owner' then 0 else 1 end), created_at asc
   limit 1;

  if v_owner is null then raise exception 'El negocio no tiene usuarios asociados'; end if;

  select * into v_sub from public.suscripciones where tenant_id = p_tenant_id for update;

  if v_sub.id is null then
    v_nueva_fin := now() + make_interval(days => greatest(1, p_dias));
    insert into public.suscripciones (
      tenant_id, usuario_id, estado, proveedor, plan, precio, moneda, fecha_inicio, fecha_fin
    ) values (
      p_tenant_id, v_owner, 'prueba', 'manual', 'Prueba Gratis', 20000.00, 'ARS', now(), v_nueva_fin
    ) returning * into v_sub;
  else
    if p_dias > 0 then
      v_base := greatest(coalesce(v_sub.fecha_fin, now()), now());
    else
      v_base := coalesce(v_sub.fecha_fin, now());
    end if;
    v_nueva_fin := v_base + make_interval(days => p_dias);

    v_nuevo_estado := case
      when p_dias > 0 and v_nueva_fin > now() and v_sub.estado in ('pausada', 'inactiva', 'cancelada', 'pendiente') then 'activa'
      when v_nueva_fin <= now() and v_sub.estado not in ('activa', 'prueba', 'pausada') then 'inactiva'
      else v_sub.estado
    end;

    update public.suscripciones
       set fecha_fin = v_nueva_fin,
           estado = v_nuevo_estado,
           updated_at = now()
     where id = v_sub.id
     returning * into v_sub;
  end if;

  if p_dias > 0 and v_nueva_fin > now() then
    update public.tenants
       set activo = true,
           updated_at = now()
     where id = p_tenant_id
       and activo = false;
  end if;

  return jsonb_build_object(
    'estado', v_sub.estado,
    'fecha_fin', v_sub.fecha_fin
  );
end $$;

revoke all on function public.admin_agregar_dias_suscripcion(uuid, int) from public, anon;
grant execute on function public.admin_agregar_dias_suscripcion(uuid, int) to authenticated;

commit;
