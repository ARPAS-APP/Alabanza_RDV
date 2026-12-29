-- =====================================================================
-- APP ALABANZA · Actualización 025 · Reasignar con suplente y aprobación
--   1. Quien sirve pide un cambio: elige suplente y escribe el motivo.
--   2. El suplente acepta o no; después un administrador aprueba o no.
--   3. Al aprobar, el suplente toma el puesto y las canciones que le tocaban.
--   4. El motivo solo lo ven quien lo escribió y los administradores.
--   5. Cada persona puede tener más de un puesto ("También puede").
-- Requiere: 009, 015, 018 y 024 ejecutados.
-- DESPUÉS DE EJECUTAR: vuelve a publicar la Edge Function "avisos-disc"
-- (tiene el nuevo tipo "cambio_servicio").
-- Supabase → SQL Editor → New query → pegar todo → Run
-- Se puede volver a ejecutar sin romper nada.
-- =====================================================================

-- 0. "También puede": otros puestos de cada persona, además de su instrumento principal
alter table public.profiles add column if not exists tambien text[] not null default '{}';

-- 1. Solicitudes de cambio. Sin políticas a propósito: solo se usa con las funciones de abajo.
create table if not exists public.cambios_servicio (
  id             uuid primary key default gen_random_uuid(),
  asignacion_id  uuid not null references public.asignaciones(id) on delete cascade,
  solicitante_id uuid not null references public.profiles(id) on delete cascade,
  suplente_id    uuid references public.profiles(id) on delete cascade,
  motivo         text not null check (char_length(motivo) between 3 and 300),
  estado         text not null check (estado in ('suplente','admin','aprobado','rechazado','no_acepto','cancelado')),
  comentario     text check (char_length(comentario) <= 300),
  resuelto_por   uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- Una sola solicitud activa por puesto
create unique index if not exists uq_cambio_activo on public.cambios_servicio (asignacion_id)
  where estado in ('suplente','admin');
create index if not exists idx_cambios_suplente on public.cambios_servicio (suplente_id);
alter table public.cambios_servicio enable row level security;
revoke all on public.cambios_servicio from anon, authenticated;

-- 2. Ayudas internas
create or replace function public._rol_txt(p_rol text) returns text
language sql immutable set search_path = public as $$
  select case p_rol
    when 'voz' then 'Voz' when 'piano' then 'Piano / Teclado' when 'guitarra' then 'Guitarra acústica'
    when 'guitarra_electrica' then 'Guitarra eléctrica' when 'bajo' then 'Bajo' when 'bateria' then 'Batería'
    when 'percusion' then 'Percusión menor' else p_rol end;
$$;

create or replace function public._avisar_cambio(p_para uuid[], p_titulo text, p_texto text, p_setlist uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(array_length(p_para, 1), 0) = 0 then return; end if;
  perform public.llamar_avisos_disc(jsonb_build_object('tipo', 'cambio_servicio',
    'para', to_jsonb(p_para), 'titulo', p_titulo, 'texto', p_texto, 'setlist_id', p_setlist));
end $$;
revoke all on function public._avisar_cambio(uuid[], text, text, uuid) from public, anon, authenticated;

create or replace function public._avisar_cambio_admins(p_cambio uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v record;
begin
  select c.solicitante_id, c.suplente_id, a.setlist_id, a.rol, s.fecha, p1.nombre as de, p2.nombre as a_quien into v
  from cambios_servicio c join asignaciones a on a.id = c.asignacion_id join setlists s on s.id = a.setlist_id
  join profiles p1 on p1.id = c.solicitante_id left join profiles p2 on p2.id = c.suplente_id
  where c.id = p_cambio;
  perform public._avisar_cambio(
    array(select id from profiles where rol = 'admin' and estado = 'aprobado' and id <> v.solicitante_id),
    '🔄 Cambio por aprobar',
    v.de || case when v.a_quien is null then ' necesita suplente' else ' → ' || v.a_quien end
      || ' · ' || public._rol_txt(v.rol) || ' · ' || to_char(v.fecha at time zone 'America/Panama', 'DD/MM'),
    v.setlist_id);
end $$;
revoke all on function public._avisar_cambio_admins(uuid) from public, anon, authenticated;

-- ¿Puede esta persona tomar el puesto? Devuelve el problema, o null si puede.
create or replace function public._problema_suplente(p_asignacion uuid, p_suplente uuid, p_estricto boolean) returns text
language plpgsql stable security definer set search_path = public as $$
declare v record;
begin
  select a.setlist_id, a.rol, s.fecha into v
  from asignaciones a join setlists s on s.id = a.setlist_id where a.id = p_asignacion;
  if not exists (select 1 from profiles p join modulos_acceso m on m.perfil_id = p.id and m.modulo = 'alabanza'
                 where p.id = p_suplente and p.estado = 'aprobado') then
    return 'Esa persona ya no está activa';
  end if;
  if exists (select 1 from asignaciones x where x.setlist_id = v.setlist_id and x.perfil_id = p_suplente) then
    return 'Esa persona ya está en el equipo de ese día';
  end if;
  if p_estricto then
    if exists (select 1 from indisponibilidad i where i.perfil_id = p_suplente
               and (v.fecha at time zone 'America/Panama')::date between i.desde and i.hasta) then
      return 'Esa persona no está disponible ese día';
    end if;
    if not exists (select 1 from profiles p where p.id = p_suplente and (p.instrumento = v.rol or v.rol = any(p.tambien)))
       and not exists (select 1 from asignaciones x where x.perfil_id = p_suplente and x.rol = v.rol and x.estado <> 'rechazado') then
      return 'Esa persona no sirve en ese puesto';
    end if;
  end if;
  return null;
end $$;
revoke all on function public._problema_suplente(uuid, uuid, boolean) from public, anon, authenticated;

-- 3. Pedir el cambio
create or replace function public.pedir_cambio(p_asignacion uuid, p_suplente uuid, p_motivo text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v record;
  v_id uuid;
  v_problema text;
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
  if exists (select 1 from cambios_servicio where asignacion_id = v.id and estado in ('suplente','admin')) then
    raise exception 'Ya pediste un cambio para este puesto';
  end if;
  if p_suplente is not null then
    v_problema := public._problema_suplente(v.id, p_suplente, true);
    if v_problema is not null then raise exception '%', v_problema; end if;
  end if;

  insert into cambios_servicio (asignacion_id, solicitante_id, suplente_id, motivo, estado)
  values (v.id, auth.uid(), p_suplente, v_motivo, case when p_suplente is null then 'admin' else 'suplente' end)
  returning id into v_id;

  if p_suplente is null then
    perform public._avisar_cambio_admins(v_id);
  else
    perform public._avisar_cambio(array[p_suplente], '🔄 ¿Puedes suplir este día?',
      (select nombre from profiles where id = auth.uid()) || ' te pide que tomes su puesto: ' || public._rol_txt(v.rol)
        || ' · ' || to_char(v.fecha at time zone 'America/Panama', 'DD/MM'), v.setlist_id);
  end if;
  return v_id;
end $$;

-- 4. El suplente responde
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
    update cambios_servicio set estado = 'admin', updated_at = now() where id = v.id;
    perform public._avisar_cambio_admins(v.id);
  else
    update cambios_servicio set estado = 'no_acepto', updated_at = now() where id = v.id;
    perform public._avisar_cambio(array[v.solicitante_id], '🔄 Elige otro suplente',
      (select nombre from profiles where id = v.suplente_id) || ' no puede tomar tu puesto.',
      (select setlist_id from asignaciones where id = v.asignacion_id));
  end if;
end $$;

-- 5. Un administrador aprueba o no. p_suplente solo hace falta si la solicitud vino sin suplente.
create or replace function public.resolver_cambio(p_cambio uuid, p_aprobar boolean, p_comentario text default null, p_suplente uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v record;
  a record;
  v_nuevo uuid;
  v_problema text;
  v_com text := nullif(left(trim(coalesce(p_comentario, '')), 300), '');
  v_dia text;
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
  update cambios_servicio set estado = 'aprobado', suplente_id = v_nuevo, comentario = v_com,
    resuelto_por = auth.uid(), updated_at = now() where id = v.id;

  perform public._avisar_cambio(array[v.solicitante_id], '✅ Cambio aprobado',
    (select nombre from profiles where id = v_nuevo) || ' toma tu puesto: ' || v_dia || coalesce('. ' || v_com, ''), a.setlist_id);
  perform public._avisar_cambio(array[v_nuevo],
    case when v.suplente_id is not null then '✅ Te toca servir' else '🎵 Te toca servir: confirma' end, v_dia, a.setlist_id);
end $$;

-- 6. Quien pidió el cambio se arrepiente
create or replace function public.cancelar_cambio(p_cambio uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v record;
begin
  select * into v from cambios_servicio where id = p_cambio for update;
  if not found or v.solicitante_id is distinct from auth.uid() then raise exception 'Esta solicitud no es tuya'; end if;
  if v.estado not in ('suplente','admin') then raise exception 'Esta solicitud ya cambió'; end if;
  update cambios_servicio set estado = 'cancelado', updated_at = now() where id = v.id;
  if v.suplente_id is not null then
    perform public._avisar_cambio(array[v.suplente_id], '🔄 Ya no hace falta que suplas',
      (select nombre from profiles where id = v.solicitante_id) || ' sí va a servir.',
      (select setlist_id from asignaciones where id = v.asignacion_id));
  end if;
end $$;

-- 7. Lo que le toca ver a cada quien: la última solicitud de cada puesto en días que no han pasado.
--    El motivo y el comentario van vacíos para el suplente.
create or replace function public.mis_cambios() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'asignacion_id', c.asignacion_id, 'estado', c.estado,
      'solicitante_id', c.solicitante_id, 'suplente_id', c.suplente_id,
      'motivo', case when c.solicitante_id = auth.uid() or public.es_admin() then c.motivo end,
      'comentario', case when c.solicitante_id = auth.uid() or public.es_admin() then c.comentario end,
      'rol', a.rol, 'dirige', a.dirige,
      'setlist', jsonb_build_object('id', s.id, 'titulo', s.titulo, 'fecha', s.fecha, 'tipo', s.tipo, 'tipo_evento_id', s.tipo_evento_id)
    ) order by s.fecha), '[]'::jsonb)
  from (select distinct on (asignacion_id) * from public.cambios_servicio order by asignacion_id, created_at desc) c
  join public.asignaciones a on a.id = c.asignacion_id
  join public.setlists s on s.id = a.setlist_id
  where public.es_aprobado() and s.fecha > now() - interval '12 hours'
    and ((c.solicitante_id = auth.uid() and a.perfil_id = auth.uid() and c.estado in ('suplente','admin','no_acepto','rechazado'))
      or (c.suplente_id = auth.uid() and c.estado in ('suplente','admin'))
      or (public.es_admin() and c.estado in ('suplente','admin')));
$$;

do $$
declare f text;
begin
  foreach f in array array['pedir_cambio(uuid,uuid,text)', 'responder_suplencia(uuid,boolean)',
    'resolver_cambio(uuid,boolean,text,uuid)', 'cancelar_cambio(uuid)', 'mis_cambios()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- 8. El recordatorio nombra los botones nuevos (lo demás es igual a 009)
create or replace function public._recordar(p_setlist uuid, p_perfil uuid, p_autor uuid, p_auto boolean)
returns int language plpgsql security definer set search_path = public as $$
declare
  n int;
  nom text;
  pre text := case when p_auto then '🔔 Recordatorio automático: ' else '🔔 Recordatorio: ' end;
  pie text := ' Entra al día y marca ✅ Confirmar o 🔄 Reasignar. ¡Gracias!';
begin
  select count(distinct perfil_id) into n from asignaciones
  where setlist_id = p_setlist and estado in ('pendiente','por_confirmar')
    and (p_perfil is null or perfil_id = p_perfil)
    and perfil_id <> p_autor;
  if n = 0 then return 0; end if;

  if p_perfil is null then
    insert into mensajes_evento (setlist_id, autor_id, texto)
    values (p_setlist, p_autor, pre || '@[pendientes](grupo) aún falta que confirmen si pueden servir este día.' || pie);
  else
    select regexp_replace(coalesce(nombre, 'integrante'), '[\[\]()@]', '', 'g') into nom from profiles where id = p_perfil;
    insert into mensajes_evento (setlist_id, autor_id, texto)
    values (p_setlist, p_autor, pre || '@[' || nom || '](' || p_perfil || ') aún falta que confirmes si puedes servir este día.' || pie);
  end if;
  return n;
end $$;
revoke all on function public._recordar(uuid, uuid, uuid, boolean) from public, anon, authenticated;
