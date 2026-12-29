-- =====================================================================
-- APP ALABANZA · Actualización 027 · Reasignar es un intercambio de días
--   · Quien no puede servir elige suplente y toma a cambio uno de los días de esa persona.
--   · Al aprobar, los dos puestos (y sus canciones) se intercambian a la vez.
--   · Si esa persona no tiene un día que se pueda tomar, suple sin intercambio.
-- Requiere: 025 ejecutado.
-- Supabase → SQL Editor → New query → pegar todo → Run
-- Se puede volver a ejecutar sin romper nada (pero no vuelvas a ejecutar el 025 después).
-- =====================================================================

alter table public.cambios_servicio add column if not exists vuelta_id uuid references public.asignaciones(id) on delete cascade;
create unique index if not exists uq_cambio_vuelta on public.cambios_servicio (vuelta_id)
  where estado in ('suplente','admin');

-- ¿Sigue valiendo el día que se toma a cambio? Devuelve el problema, o null si vale.
create or replace function public._problema_vuelta(p_vuelta uuid, p_solicitante uuid, p_suplente uuid, p_estricto boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare v record;
begin
  select x.perfil_id, x.estado, s.fecha into v from asignaciones x join setlists s on s.id = x.setlist_id where x.id = p_vuelta;
  if not found or v.perfil_id is distinct from p_suplente or v.estado = 'rechazado' or v.fecha < now()
     or public._problema_suplente(p_vuelta, p_solicitante, p_estricto) is not null then
    return 'El día a cambio ya no se puede tomar: hay que pedir el cambio otra vez con otro día';
  end if;
  return null;
end $$;
revoke all on function public._problema_vuelta(uuid, uuid, uuid, boolean) from public, anon, authenticated;

-- Puestos de otras personas que el dueño de p_asignacion puede tomar a cambio
create or replace function public._dias_a_cambio(p_asignacion uuid) returns setof public.asignaciones
language sql stable security definer set search_path = public as $$
  select x.* from asignaciones a
  join asignaciones x on x.perfil_id <> a.perfil_id and x.setlist_id <> a.setlist_id and x.estado <> 'rechazado'
  join setlists s on s.id = x.setlist_id and s.fecha > now()
  where a.id = p_asignacion
    and public._problema_suplente(x.id, a.perfil_id, true) is null
    and not exists (select 1 from cambios_servicio c where x.id in (c.asignacion_id, c.vuelta_id) and c.estado in ('suplente','admin'))
    -- Si esa persona ya sirve en el día que se entrega, no puede tomarlo
    and not exists (select 1 from asignaciones y where y.setlist_id = a.setlist_id and y.perfil_id = x.perfil_id);
$$;
revoke all on function public._dias_a_cambio(uuid) from public, anon, authenticated;

create or replace function public.opciones_cambio(p_asignacion uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.es_aprobado() or not exists (select 1 from asignaciones where id = p_asignacion and perfil_id = auth.uid()) then
    raise exception 'Ese puesto no es tuyo';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'perfil_id', d.perfil_id, 'rol', d.rol, 'dirige', d.dirige,
      'titulo', s.titulo, 'fecha', s.fecha) order by s.fecha), '[]'::jsonb)
    from public._dias_a_cambio(p_asignacion) d join setlists s on s.id = d.setlist_id);
end $$;

create or replace function public._avisar_cambio_admins(p_cambio uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v record;
begin
  select c.solicitante_id, c.suplente_id, a.setlist_id, a.rol, s.fecha, p1.nombre as de, p2.nombre as a_quien, sv.fecha as vuelta into v
  from cambios_servicio c join asignaciones a on a.id = c.asignacion_id join setlists s on s.id = a.setlist_id
  join profiles p1 on p1.id = c.solicitante_id left join profiles p2 on p2.id = c.suplente_id
  left join asignaciones av on av.id = c.vuelta_id left join setlists sv on sv.id = av.setlist_id
  where c.id = p_cambio;
  perform public._avisar_cambio(
    array(select id from profiles where rol = 'admin' and estado = 'aprobado' and id <> v.solicitante_id),
    '🔄 Cambio por aprobar',
    v.de || case when v.a_quien is null then ' necesita suplente' else ' → ' || v.a_quien end
      || ' · ' || public._rol_txt(v.rol) || ' · ' || to_char(v.fecha at time zone 'America/Panama', 'DD/MM')
      || case when v.vuelta is null then '' else ' ↔ ' || to_char(v.vuelta at time zone 'America/Panama', 'DD/MM') end,
    v.setlist_id);
end $$;
revoke all on function public._avisar_cambio_admins(uuid) from public, anon, authenticated;

drop function if exists public.pedir_cambio(uuid, uuid, text);
create or replace function public.pedir_cambio(p_asignacion uuid, p_suplente uuid, p_motivo text, p_vuelta uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v record;
  v_id uuid;
  v_problema text;
  v_vuelta record;
  v_texto text;
  v_motivo text := trim(coalesce(p_motivo, ''));
begin
  select a.*, s.fecha into v from asignaciones a join setlists s on s.id = a.setlist_id
  where a.id = p_asignacion for update of a;
  if not found or not public.es_aprobado() or v.perfil_id is distinct from auth.uid() then
    raise exception 'Ese puesto no es tuyo';
  end if;
  if v.fecha < now() then raise exception 'Ese día ya pasó'; end if;
  if char_length(v_motivo) < 3 then raise exception 'Escribe el motivo'; end if;
  if char_length(v_motivo) > 300 then raise exception 'El motivo es muy largo (máximo 300 letras)'; end if;
  if exists (select 1 from cambios_servicio where v.id in (asignacion_id, vuelta_id) and estado in ('suplente','admin')) then
    raise exception 'Ya hay un cambio en camino para este puesto';
  end if;
  if p_suplente is not null then
    v_problema := public._problema_suplente(v.id, p_suplente, true);
    if v_problema is not null then raise exception '%', v_problema; end if;
    if p_vuelta is not null then
      v_problema := public._problema_vuelta(p_vuelta, auth.uid(), p_suplente, true);
      if v_problema is not null then raise exception '%', v_problema; end if;
      if exists (select 1 from cambios_servicio where p_vuelta in (asignacion_id, vuelta_id) and estado in ('suplente','admin')) then
        raise exception 'Ese día ya está en otro cambio: elige otro';
      end if;
      select x.rol, s.fecha into v_vuelta from asignaciones x join setlists s on s.id = x.setlist_id where x.id = p_vuelta;
    elsif exists (select 1 from public._dias_a_cambio(v.id) d where d.perfil_id = p_suplente) then
      raise exception 'Elige qué día tomas tú a cambio';
    end if;
  end if;

  insert into cambios_servicio (asignacion_id, solicitante_id, suplente_id, motivo, vuelta_id, estado)
  values (v.id, auth.uid(), p_suplente, v_motivo, case when p_suplente is not null then p_vuelta end,
    case when p_suplente is null then 'admin' else 'suplente' end)
  returning id into v_id;

  if p_suplente is null then
    perform public._avisar_cambio_admins(v_id);
  else
    v_texto := (select nombre from profiles where id = auth.uid()) || ' te pide que tomes su puesto: ' || public._rol_txt(v.rol)
      || ' · ' || to_char(v.fecha at time zone 'America/Panama', 'DD/MM');
    if p_vuelta is not null then
      v_texto := v_texto || '. A cambio toma el tuyo: ' || public._rol_txt(v_vuelta.rol)
        || ' · ' || to_char(v_vuelta.fecha at time zone 'America/Panama', 'DD/MM');
    end if;
    perform public._avisar_cambio(array[p_suplente],
      case when p_vuelta is null then '🔄 ¿Puedes suplir este día?' else '🔄 ¿Cambias de día?' end, v_texto, v.setlist_id);
  end if;
  return v_id;
end $$;

create or replace function public.responder_suplencia(p_cambio uuid, p_acepta boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v record; v_problema text;
begin
  select * into v from cambios_servicio where id = p_cambio for update;
  if not found or not public.es_aprobado() or v.suplente_id is distinct from auth.uid() then
    raise exception 'Esta solicitud no es para ti';
  end if;
  if v.estado <> 'suplente' then raise exception 'Esta solicitud ya cambió'; end if;
  if p_acepta then
    v_problema := public._problema_suplente(v.asignacion_id, v.suplente_id, false);
    if v_problema is not null then raise exception 'Ya estás en el equipo de ese día'; end if;
    if v.vuelta_id is not null then
      v_problema := public._problema_vuelta(v.vuelta_id, v.solicitante_id, v.suplente_id, false);
      if v_problema is not null then raise exception '%', v_problema; end if;
    end if;
    update cambios_servicio set estado = 'admin', updated_at = now() where id = v.id;
    perform public._avisar_cambio_admins(v.id);
  else
    update cambios_servicio set estado = 'no_acepto', updated_at = now() where id = v.id;
    perform public._avisar_cambio(array[v.solicitante_id], '🔄 Elige otro suplente',
      (select nombre from profiles where id = v.suplente_id) || ' no puede tomar tu puesto.',
      (select setlist_id from asignaciones where id = v.asignacion_id));
  end if;
end $$;

create or replace function public.resolver_cambio(p_cambio uuid, p_aprobar boolean, p_comentario text default null, p_suplente uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v record;
  a record;
  b record;
  v_nuevo uuid;
  v_problema text;
  v_com text := nullif(left(trim(coalesce(p_comentario, '')), 300), '');
  v_dia text;
  v_dia_b text;
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede aprobar cambios'; end if;
  select * into v from cambios_servicio where id = p_cambio for update;
  if not found or v.estado <> 'admin' then raise exception 'Esta solicitud ya cambió'; end if;
  select x.*, s.fecha into a from asignaciones x join setlists s on s.id = x.setlist_id
  where x.id = v.asignacion_id for update of x;
  if a.perfil_id is distinct from v.solicitante_id then raise exception 'Ese puesto ya lo tiene otra persona'; end if;
  v_dia := public._rol_txt(a.rol) || ' · ' || to_char(a.fecha at time zone 'America/Panama', 'DD/MM');

  if not p_aprobar then
    update cambios_servicio set estado = 'rechazado', comentario = v_com, resuelto_por = auth.uid(), updated_at = now() where id = v.id;
    perform public._avisar_cambio(array[v.solicitante_id], '🔄 Tu cambio no se aprobó',
      v_dia || coalesce('. ' || v_com, '') || '. El puesto sigue siendo tuyo.', a.setlist_id);
    if v.suplente_id is not null then
      perform public._avisar_cambio(array[v.suplente_id], '🔄 Ya no hace falta que suplas', v_dia, a.setlist_id);
    end if;
    return;
  end if;

  v_nuevo := coalesce(v.suplente_id, p_suplente);
  if v_nuevo is null then raise exception 'Elige quién toma el puesto'; end if;
  v_problema := public._problema_suplente(a.id, v_nuevo, false);
  if v_problema is not null then raise exception '%', v_problema; end if;

  if v.vuelta_id is not null then
    v_problema := public._problema_vuelta(v.vuelta_id, v.solicitante_id, v.suplente_id, false);
    if v_problema is not null then raise exception '%', v_problema; end if;
    select x.*, s.fecha into b from asignaciones x join setlists s on s.id = x.setlist_id
    where x.id = v.vuelta_id for update of x;
    v_dia_b := public._rol_txt(b.rol) || ' · ' || to_char(b.fecha at time zone 'America/Panama', 'DD/MM');
  end if;

  -- El puesto pasa al suplente: confirmado si ya aceptó; sin responder si lo eligió el administrador
  update asignaciones set perfil_id = v_nuevo, nota = null,
    estado = case when v.suplente_id is not null then 'confirmado' else 'pendiente' end
  where id = a.id;
  -- Sus canciones también, con el tono guardado del suplente (null = tono original)
  if a.rol = 'voz' then
    update setlist_items i set cantante_id = v_nuevo,
      tono = (select t.tono from tonos_cantante t where t.cancion_id = i.cancion_id and t.cantante_id = v_nuevo)
    where i.setlist_id = a.setlist_id and i.cantante_id = v.solicitante_id;
  end if;
  -- El intercambio: quien pidió el cambio toma el otro día, con sus canciones
  if v.vuelta_id is not null then
    update asignaciones set perfil_id = v.solicitante_id, nota = null, estado = 'confirmado' where id = b.id;
    if b.rol = 'voz' then
      update setlist_items i set cantante_id = v.solicitante_id,
        tono = (select t.tono from tonos_cantante t where t.cancion_id = i.cancion_id and t.cantante_id = v.solicitante_id)
      where i.setlist_id = b.setlist_id and i.cantante_id = v_nuevo;
    end if;
  end if;
  update cambios_servicio set estado = 'aprobado', suplente_id = v_nuevo, comentario = v_com,
    resuelto_por = auth.uid(), updated_at = now() where id = v.id;

  perform public._avisar_cambio(array[v.solicitante_id], '✅ Cambio aprobado',
    (select nombre from profiles where id = v_nuevo) || ' toma tu puesto: ' || v_dia
      || coalesce('. Tú tomas: ' || v_dia_b, '') || coalesce('. ' || v_com, ''), a.setlist_id);
  perform public._avisar_cambio(array[v_nuevo],
    case when v.suplente_id is not null then '✅ Te toca servir' else '🎵 Te toca servir: confirma' end,
    v_dia || coalesce('. Ya no sirves: ' || v_dia_b, ''), a.setlist_id);
end $$;

create or replace function public.mis_cambios() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'asignacion_id', c.asignacion_id, 'estado', c.estado,
      'solicitante_id', c.solicitante_id, 'suplente_id', c.suplente_id,
      'motivo', case when c.solicitante_id = auth.uid() or public.es_admin() then c.motivo end,
      'comentario', case when c.solicitante_id = auth.uid() or public.es_admin() then c.comentario end,
      'rol', a.rol, 'dirige', a.dirige,
      'vuelta', case when av.id is not null then jsonb_build_object('rol', av.rol, 'dirige', av.dirige,
        'setlist', jsonb_build_object('id', sv.id, 'titulo', sv.titulo, 'fecha', sv.fecha, 'tipo', sv.tipo, 'tipo_evento_id', sv.tipo_evento_id)) end,
      'setlist', jsonb_build_object('id', s.id, 'titulo', s.titulo, 'fecha', s.fecha, 'tipo', s.tipo, 'tipo_evento_id', s.tipo_evento_id)
    ) order by s.fecha), '[]'::jsonb)
  from (select distinct on (asignacion_id) * from public.cambios_servicio order by asignacion_id, created_at desc) c
  join public.asignaciones a on a.id = c.asignacion_id
  join public.setlists s on s.id = a.setlist_id
  left join public.asignaciones av on av.id = c.vuelta_id
  left join public.setlists sv on sv.id = av.setlist_id
  where public.es_aprobado() and s.fecha > now() - interval '12 hours'
    and ((c.solicitante_id = auth.uid() and a.perfil_id = auth.uid() and c.estado in ('suplente','admin','no_acepto','rechazado'))
      or (c.suplente_id = auth.uid() and c.estado in ('suplente','admin'))
      or (public.es_admin() and c.estado in ('suplente','admin')));
$$;

do $$
declare f text;
begin
  foreach f in array array['opciones_cambio(uuid)', 'pedir_cambio(uuid,uuid,text,uuid)', 'responder_suplencia(uuid,boolean)',
    'resolver_cambio(uuid,boolean,text,uuid)', 'mis_cambios()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
