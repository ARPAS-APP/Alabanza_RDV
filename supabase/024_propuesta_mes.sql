-- =====================================================================
-- APP ALABANZA · Actualización 024 · Propuesta del mes
-- Qué hace:
--   · tipos_evento: máximo de canciones (max_canciones) y backups por día.
--   · setlist_items: marca "backup" (canción de reserva).
--   · confirmar_propuesta(p jsonb): guarda la propuesta del mes completa en
--     UNA transacción (equipo + repertorio de cada día) y manda UN solo aviso
--     por persona ("Te tocan N días en <mes>") en vez de uno por fila.
--   · avisar_push(): no avisa por fila si la transacción pidió silencio.
--   · restaurar_repertorio(): restaura también versiones guardadas antes de "backup".
-- Requiere: 008_push_avisos.sql, 013_historial_repertorio.sql y 018_disc_notificaciones.sql
-- (y la función avisos-disc).
-- DESPUÉS DE EJECUTAR: vuelve a publicar la Edge Function "avisos-disc"
-- (tiene el nuevo tipo "mes_alabanza").
-- Se puede volver a ejecutar sin romper nada.
-- =====================================================================

-- 1. Columnas nuevas
alter table public.tipos_evento add column if not exists max_canciones smallint;
alter table public.tipos_evento add column if not exists backups smallint not null default 0;
alter table public.setlist_items add column if not exists backup boolean not null default false;

-- Valores iniciales (solo si todavía no se han definido)
-- Ojo: solo miran max_canciones null. "Sin tope" también se guarda como null, así que
-- volver a ejecutar este archivo pone otra vez 10 (domingo) o 3 (miércoles) donde se eligió "Sin tope".
update public.tipos_evento set max_canciones = 10, backups = 2
  where recurrente and dia_semana = 0 and max_canciones is null;
update public.tipos_evento set max_canciones = 3
  where recurrente and dia_semana = 3 and max_canciones is null;

-- 2. El aviso por fila se puede silenciar dentro de una transacción
create or replace function public.avisar_push() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'asignaciones' and coalesce(current_setting('arpas.sin_push', true), '') = '1' then
    return new;
  end if;
  perform public.llamar_push(jsonb_build_object(
    'type', tg_op, 'table', tg_table_name, 'record', to_jsonb(new),
    'old_record', case when tg_op = 'UPDATE' then to_jsonb(old) end));
  return new;
end $$;

-- 3. Guardar la propuesta del mes de una sola vez
-- p = { mes: 'YYYY-MM', dias: [ { setlist_id, cupos: { <rol>: total de puestos del rol }, asignaciones: [ { perfil_id, rol, dirige } ],
--                                  items: [ { cancion_id, cantante_id, tono, backup, orden } ] } ] }
create or replace function public.confirmar_propuesta(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  d          jsonb;
  a          jsonb;
  it         jsonb;
  s          record;
  v_sid      uuid;
  v_perfil   uuid;
  v_rol      text;
  v_asig     int := 0;
  v_cancs    int := 0;
  v_omit     jsonb := '[]'::jsonb;
  v_conteos  jsonb := '{}'::jsonb;
  v_dia_nuevo jsonb;
  v_pidx     text;
  v_pedidas  int;
  v_hay      int;
  v_ok       boolean;
begin
  if not public.es_admin() then
    raise exception 'Solo administradores';
  end if;

  -- Silencia el aviso por fila de asignaciones (solo dura esta transacción)
  perform set_config('arpas.sin_push', '1', true);

  for d in select * from jsonb_array_elements(coalesce(p->'dias', '[]'::jsonb)) loop
    v_sid := nullif(d->>'setlist_id', '')::uuid;
    select id, fecha into s from public.setlists where id = v_sid;
    if not found then
      v_omit := v_omit || jsonb_build_object('setlist_id', v_sid, 'que', 'dia', 'detalle', 'El día ya no existe');
      continue;
    end if;

    -- Repertorio: solo si el día todavía no tiene canciones y todas las canciones existen
    if exists (select 1 from public.setlist_items where setlist_id = s.id) then
      if jsonb_array_length(coalesce(d->'items', '[]'::jsonb)) > 0 then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'repertorio', 'detalle', 'El día ya tenía canciones');
      end if;
    else
      v_ok := true;
      for it in select * from jsonb_array_elements(coalesce(d->'items', '[]'::jsonb)) loop
        if nullif(it->>'cancion_id', '') is null
           or not exists (select 1 from public.canciones c where c.id = (it->>'cancion_id')::uuid) then
          v_ok := false;
        end if;
      end loop;
      if not v_ok then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'repertorio', 'detalle', 'Una canción ya no existe');
      else
        for it in select * from jsonb_array_elements(coalesce(d->'items', '[]'::jsonb)) loop
          insert into public.setlist_items (setlist_id, cancion_id, cantante_id, tono, backup, orden)
          values (s.id,
                  (it->>'cancion_id')::uuid,
                  (select pr.id from public.profiles pr where pr.id = nullif(it->>'cantante_id', '')::uuid),
                  nullif(it->>'tono', ''),
                  coalesce((it->>'backup')::boolean, false),
                  coalesce((it->>'orden')::int, 0));
          v_cancs := v_cancs + 1;
        end loop;
      end if;
    end if;

    -- Equipo
    v_dia_nuevo := '{}'::jsonb;  -- personas con al menos una asignación nueva este día
    for a in select * from jsonb_array_elements(coalesce(d->'asignaciones', '[]'::jsonb)) loop
      v_perfil := nullif(a->>'perfil_id', '')::uuid;
      v_rol := nullif(a->>'rol', '');

      -- Fila incompleta
      if v_perfil is null then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'persona', 'perfil_id', null, 'detalle', 'Falta la persona');
        continue;
      end if;
      if v_rol is null then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'puesto', 'perfil_id', v_perfil, 'detalle', 'Falta el puesto');
        continue;
      end if;

      -- La persona ya no existe o no está aprobada
      if not exists (select 1 from public.profiles pr where pr.id = v_perfil and pr.estado = 'aprobado') then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'persona', 'perfil_id', v_perfil, 'detalle', 'La persona ya no está activa');
        continue;
      end if;

      -- La persona ya está en el día (cualquier rol) o no está disponible
      if exists (select 1 from public.asignaciones x where x.setlist_id = s.id and x.perfil_id = v_perfil) then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'persona', 'perfil_id', v_perfil, 'detalle', 'Ya está en este día');
        continue;
      end if;
      if exists (select 1 from public.indisponibilidad i
                  where i.perfil_id = v_perfil
                    and (s.fecha at time zone 'America/Panama')::date between i.desde and i.hasta) then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'persona', 'perfil_id', v_perfil, 'detalle', 'No está disponible ese día');
        continue;
      end if;

      -- El puesto ya está cubierto: ese rol ya tiene tantas filas vigentes como pide la propuesta
      -- cupos (fijos + propuestos) viene del cliente; sin cupos se cuenta lo pedido en asignaciones
      if (d->'cupos'->>v_rol) is not null then
        v_pedidas := (d->'cupos'->>v_rol)::int;
      else
        select count(*) into v_pedidas
          from jsonb_array_elements(d->'asignaciones') y where y->>'rol' = v_rol;
      end if;
      select count(*) into v_hay
        from public.asignaciones x
        where x.setlist_id = s.id and x.rol = v_rol and x.estado <> 'rechazado';
      if v_hay >= v_pedidas then
        v_omit := v_omit || jsonb_build_object('setlist_id', s.id, 'que', 'puesto', 'perfil_id', v_perfil, 'detalle', 'El puesto de ' || v_rol || ' ya está cubierto');
        continue;
      end if;

      -- Dirige solo si el día todavía no tiene quien dirija (nunca dos líderes)
      insert into public.asignaciones (setlist_id, perfil_id, rol, dirige, estado)
      values (s.id, v_perfil, v_rol,
              coalesce((a->>'dirige')::boolean, false)
                and not exists (select 1 from public.asignaciones x
                                 where x.setlist_id = s.id and x.dirige and x.estado <> 'rechazado'),
              'pendiente');
      v_asig := v_asig + 1;

      -- Cuenta cada día nuevo una sola vez por persona
      v_pidx := v_perfil::text;
      if not (v_dia_nuevo ? v_pidx) then
        v_dia_nuevo := v_dia_nuevo || jsonb_build_object(v_pidx, true);
        v_conteos := v_conteos || jsonb_build_object(v_pidx, coalesce((v_conteos->>v_pidx)::int, 0) + 1);
      end if;
    end loop;
  end loop;

  -- Un solo aviso por persona, por la función avisos-disc (llamar_avisos_disc, de 018:
  -- si el aviso falla solo deja un warning y nunca impide guardar)
  if v_conteos <> '{}'::jsonb then
    perform public.llamar_avisos_disc(
      jsonb_build_object('tipo', 'mes_alabanza', 'mes', p->>'mes', 'conteos', v_conteos));
  end if;

  perform set_config('arpas.sin_push', '', true);

  return jsonb_build_object(
    'asignadas', v_asig,
    'canciones', v_cancs,
    'avisados', (select count(*) from jsonb_object_keys(v_conteos)),
    'omitidos', v_omit);
end $$;

revoke all on function public.confirmar_propuesta(jsonb) from public, anon;
grant execute on function public.confirmar_propuesta(jsonb) to authenticated;

-- 4. Restaurar una versión del 🕒 Historial (misma función de 013_historial_repertorio.sql).
-- Las versiones guardadas antes de esta actualización no traen "backup"; sin esto la
-- restauración fallaba (backup no puede ser null). Cada canción sin "backup" vuelve como no backup.
create or replace function public.restaurar_repertorio(p_version uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h historial_repertorio;
begin
  if not public.es_admin() then raise exception 'Solo un admin puede restaurar el repertorio'; end if;
  select * into h from historial_repertorio where id = p_version;
  if not found then raise exception 'Esa versión ya no existe'; end if;

  perform set_config('app.restaurando', p_version::text, true);
  create temp table if not exists _rep_restaurar (like public.setlist_items) on commit drop;
  delete from _rep_restaurar;
  insert into _rep_restaurar select * from jsonb_populate_recordset(null::public.setlist_items,
    (select coalesce(jsonb_agg(jsonb_build_object('backup', false) || x order by o), '[]'::jsonb)
       from jsonb_array_elements(h.items) with ordinality as e(x, o)));                    -- versiones sin "backup"
  delete from _rep_restaurar where cancion_id not in (select id from canciones);           -- canciones borradas
  update _rep_restaurar set cantante_id = null
    where cantante_id is not null and cantante_id not in (select id from profiles);         -- personas borradas
  update _rep_restaurar set setlist_id = h.setlist_id;

  delete from setlist_items where setlist_id = h.setlist_id;
  insert into setlist_items select * from _rep_restaurar;
  perform set_config('app.restaurando', '', true);

  insert into historial_repertorio (setlist_id, autor_id, items, restaurado_de)
  values (h.setlist_id, auth.uid(), _repertorio_json(h.setlist_id), p_version);
end $$;
revoke all on function public.restaurar_repertorio(uuid) from public, anon;
grant execute on function public.restaurar_repertorio(uuid) to authenticated;
