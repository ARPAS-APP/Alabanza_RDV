-- =====================================================================
-- APP ALABANZA · Actualización 029 · Quiero servir
--   1. A quien no le toca un día puede ofrecerse en un puesto libre de los que toca.
--   2. Un administrador acepta o no. Al aceptar, queda confirmado en el equipo.
--   3. No le quita el día a nadie ni cambia los días que ya tiene asignados.
--   Puesto libre = nadie asignado en él ese día (quien marcó que no puede no cuenta).
-- Requiere: 007, 015, 024 y 025 ejecutados. No hay que volver a publicar funciones.
-- Mientras no se ejecute, la app funciona como antes y el botón no aparece.
-- Supabase → SQL Editor → New query → pegar todo → Run
-- Se puede volver a ejecutar sin romper nada.
-- =====================================================================

-- 1. Ofrecimientos. Sin políticas a propósito: solo se usa con las funciones de abajo.
create table if not exists public.ofertas_servicio (
  id           uuid primary key default gen_random_uuid(),
  setlist_id   uuid not null references public.setlists(id) on delete cascade,
  perfil_id    uuid not null references public.profiles(id) on delete cascade,
  rol          text not null,
  estado       text not null default 'pendiente' check (estado in ('pendiente','aceptada','rechazada')),
  resuelto_por uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (setlist_id, perfil_id, rol)
);
alter table public.ofertas_servicio enable row level security;
revoke all on public.ofertas_servicio from anon, authenticated;

-- 2. Ayudas internas
create or replace function public._puesto_libre(p_setlist uuid, p_rol text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from asignaciones where setlist_id = p_setlist and rol = p_rol and estado <> 'rechazado');
$$;
revoke all on function public._puesto_libre(uuid, text) from public, anon, authenticated;

create or replace function public._sirve_ese_dia(p_setlist uuid, p_perfil uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from asignaciones where setlist_id = p_setlist and perfil_id = p_perfil and estado <> 'rechazado');
$$;
revoke all on function public._sirve_ese_dia(uuid, uuid) from public, anon, authenticated;

-- 3. Ofrecerse
create or replace function public.ofrecerse(p_setlist uuid, p_rol text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s record;
  v_id uuid;
begin
  if not public.es_aprobado() then raise exception 'Tu cuenta no está activa en Alabanza'; end if;
  select * into s from setlists where id = p_setlist for update;
  if not found then raise exception 'Este día ya no existe'; end if;
  if s.fecha < now() then raise exception 'Ese día ya pasó'; end if;
  if not exists (select 1 from profiles p where p.id = auth.uid() and p_rol <> 'otro' and (p.instrumento = p_rol or p_rol = any(p.tambien))) then
    raise exception 'Ese puesto no está en tu perfil';
  end if;
  if public._sirve_ese_dia(s.id, auth.uid()) then raise exception 'Ya estás en el equipo de ese día'; end if;
  if exists (select 1 from indisponibilidad i where i.perfil_id = auth.uid()
             and (s.fecha at time zone 'America/Panama')::date between i.desde and i.hasta) then
    raise exception 'Marcaste que no estás disponible ese día';
  end if;
  if not public._puesto_libre(s.id, p_rol) then raise exception 'Ese puesto ya está cubierto'; end if;
  if exists (select 1 from ofertas_servicio where setlist_id = s.id and perfil_id = auth.uid() and estado = 'pendiente') then
    raise exception 'Ya te ofreciste para ese día';
  end if;
  if exists (select 1 from ofertas_servicio where setlist_id = s.id and perfil_id = auth.uid() and rol = p_rol and estado = 'rechazada') then
    raise exception 'Un administrador ya respondió a tu ofrecimiento';
  end if;

  insert into ofertas_servicio (setlist_id, perfil_id, rol) values (s.id, auth.uid(), p_rol)
  on conflict (setlist_id, perfil_id, rol) do update set estado = 'pendiente', resuelto_por = null, updated_at = now()
  returning id into v_id;
  perform public._avisar_cambio(
    array(select id from profiles where rol = 'admin' and estado = 'aprobado' and id <> auth.uid()),
    '🙋 ' || (select nombre from profiles where id = auth.uid()) || ' quiere servir',
    public._rol_txt(p_rol) || ' · ' || to_char(s.fecha at time zone 'America/Panama', 'DD/MM') || '. Entra para aceptar.', s.id);
  return v_id;
end $$;

-- 4. Retirar mi ofrecimiento
create or replace function public.retirar_oferta(p_oferta uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from ofertas_servicio where id = p_oferta and perfil_id = auth.uid() and estado = 'pendiente';
  if not found then raise exception 'Ese ofrecimiento ya cambió'; end if;
end $$;

-- 5. Aceptar o no (administradores)
create or replace function public.resolver_oferta(p_oferta uuid, p_aceptar boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  o record;
  v_fecha timestamptz;
  v_dia text;
  v_otros uuid[];
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede aceptar'; end if;
  -- Primero el día: así dos administradores no llenan el mismo puesto a la vez
  select s.fecha into v_fecha from setlists s join ofertas_servicio x on x.setlist_id = s.id where x.id = p_oferta for update of s;
  select * into o from ofertas_servicio where id = p_oferta for update;
  if not found or o.estado <> 'pendiente' then raise exception 'Ese ofrecimiento ya cambió'; end if;
  v_dia := public._rol_txt(o.rol) || ' · ' || to_char(v_fecha at time zone 'America/Panama', 'DD/MM');

  if not p_aceptar then
    update ofertas_servicio set estado = 'rechazada', resuelto_por = auth.uid(), updated_at = now() where id = o.id;
    perform public._avisar_cambio(array[o.perfil_id], '🙏 Gracias por ofrecerte', 'Esta vez no hará falta: ' || v_dia || '.', o.setlist_id);
    return;
  end if;

  if v_fecha < now() then raise exception 'Ese día ya pasó'; end if;
  if not exists (select 1 from profiles p join modulos_acceso m on m.perfil_id = p.id and m.modulo = 'alabanza'
                 where p.id = o.perfil_id and p.estado = 'aprobado') then
    raise exception 'Esa persona ya no está activa';
  end if;
  if public._sirve_ese_dia(o.setlist_id, o.perfil_id) then raise exception 'Esa persona ya está en el equipo de ese día'; end if;
  if not public._puesto_libre(o.setlist_id, o.rol) then raise exception 'Ese puesto ya está cubierto'; end if;

  -- Ya dijo que quiere servir: entra confirmado, con un solo aviso (el de abajo)
  perform set_config('arpas.sin_push', '1', true);
  insert into asignaciones (setlist_id, perfil_id, rol, estado) values (o.setlist_id, o.perfil_id, o.rol, 'confirmado')
  on conflict (setlist_id, perfil_id, rol) do update set estado = 'confirmado';
  perform set_config('arpas.sin_push', '', true);
  update ofertas_servicio set estado = 'aceptada', resuelto_por = auth.uid(), updated_at = now() where id = o.id;
  perform public._avisar_cambio(array[o.perfil_id], '✅ Te toca servir', v_dia || '. ¡Gracias por ofrecerte!', o.setlist_id);

  -- El puesto ya se llenó: se avisa a los demás que se ofrecieron para lo mismo
  with r as (update ofertas_servicio set estado = 'rechazada', resuelto_por = auth.uid(), updated_at = now()
             where setlist_id = o.setlist_id and rol = o.rol and estado = 'pendiente' returning perfil_id)
  select array_agg(perfil_id) into v_otros from r;
  perform public._avisar_cambio(v_otros, '🙏 Gracias por ofrecerte', 'Ese puesto ya se cubrió: ' || v_dia || '.', o.setlist_id);
end $$;

-- 6. Lo que me toca ver: mis ofrecimientos, los que espera un administrador y quién sirve como voluntario
create or replace function public.mis_ofertas() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'perfil_id', o.perfil_id, 'rol', o.rol, 'estado', o.estado,
      'setlist', jsonb_build_object('id', s.id, 'titulo', s.titulo, 'fecha', s.fecha, 'tipo', s.tipo, 'tipo_evento_id', s.tipo_evento_id)
    ) order by s.fecha, o.created_at), '[]'::jsonb)
  from public.ofertas_servicio o join public.setlists s on s.id = o.setlist_id
  where public.es_aprobado() and s.fecha > now() - interval '12 hours'
    and (o.estado = 'aceptada'
      or (o.estado = 'rechazada' and o.perfil_id = auth.uid())
      or (o.estado = 'pendiente' and (o.perfil_id = auth.uid() or public.es_admin())
          and public._puesto_libre(o.setlist_id, o.rol) and not public._sirve_ese_dia(o.setlist_id, o.perfil_id)));
$$;

do $$
declare f text;
begin
  foreach f in array array['ofrecerse(uuid,text)', 'retirar_oferta(uuid)', 'resolver_oferta(uuid,boolean)', 'mis_ofertas()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
