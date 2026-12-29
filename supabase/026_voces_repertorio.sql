-- =====================================================================
-- APP ALABANZA · Actualización 026 · Las voces validan y cambian el repertorio
--   · Cada voz cambia solo las canciones que canta ella, hasta el día anterior.
--   · Cada voz valida sus canciones; si otra persona las cambia, valida otra vez.
--   · Si quiere una canción que no está, la pide con el enlace de YouTube y un administrador la aprueba.
-- Requiere: 013, 018, 024 y 025 ejecutados (y avisos-disc publicada con 025).
-- Supabase → SQL Editor → New query → pegar todo → Run
-- Se puede volver a ejecutar sin romper nada.
-- =====================================================================

create table if not exists public.repertorio_validado (
  setlist_id  uuid not null references public.setlists(id) on delete cascade,
  perfil_id   uuid not null references public.profiles(id) on delete cascade,
  validado_at timestamptz not null default now(),
  primary key (setlist_id, perfil_id)
);
alter table public.repertorio_validado enable row level security;
drop policy if exists "rep_val_ver" on public.repertorio_validado;
create policy "rep_val_ver" on public.repertorio_validado for select to authenticated using (public.es_aprobado());
-- Sin políticas de escritura: se valida con validar_repertorio
revoke insert, update, delete on public.repertorio_validado from anon, authenticated;
grant select on public.repertorio_validado to authenticated;

-- Último aviso de cambios por persona y día (para no avisar por cada canción)
create table if not exists public.repertorio_avisos (
  setlist_id uuid not null references public.setlists(id) on delete cascade,
  autor_id   uuid not null references public.profiles(id) on delete cascade,
  avisado_at timestamptz not null default now(),
  primary key (setlist_id, autor_id)
);
alter table public.repertorio_avisos enable row level security;
revoke all on public.repertorio_avisos from anon, authenticated;

-- Canciones nuevas que piden las voces, con su enlace de YouTube
create table if not exists public.peticiones_cancion (
  id           uuid primary key default gen_random_uuid(),
  setlist_id   uuid not null references public.setlists(id) on delete cascade,
  item_id      uuid not null references public.setlist_items(id) on delete cascade,   -- la canción que reemplaza
  autor_id     uuid not null references public.profiles(id) on delete cascade,
  titulo       text not null check (char_length(titulo) between 2 and 150),
  artista      text check (char_length(artista) <= 120),
  youtube      text not null check (youtube ~ '^https://youtu\.be/[A-Za-z0-9_-]{11}$'),
  nota         text check (char_length(nota) <= 300),
  estado       text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada','cancelada')),
  comentario   text check (char_length(comentario) <= 300),
  resuelto_por uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists uq_peticion_activa on public.peticiones_cancion (item_id) where estado = 'pendiente';
create index if not exists idx_peticiones_setlist on public.peticiones_cancion (setlist_id);
alter table public.peticiones_cancion enable row level security;
drop policy if exists "pet_ver" on public.peticiones_cancion;
create policy "pet_ver" on public.peticiones_cancion for select to authenticated
  using (public.es_aprobado() and (autor_id = auth.uid() or public.es_admin()));
revoke all on public.peticiones_cancion from anon;
revoke insert, update, delete on public.peticiones_cancion from authenticated;
grant select on public.peticiones_cancion to authenticated;

-- La canción del día, si es de quien pregunta y todavía se puede cambiar. Si no, error.
create or replace function public._mi_item(p_item uuid) returns public.setlist_items
language plpgsql security definer set search_path = public as $$
declare it setlist_items; v_fecha timestamptz;
begin
  select * into it from setlist_items where id = p_item for update;
  if not found then raise exception 'Esa canción ya no está en el día'; end if;
  if not public.es_aprobado() or it.cantante_id is distinct from auth.uid()
     or not exists (select 1 from asignaciones where setlist_id = it.setlist_id and perfil_id = auth.uid() and rol = 'voz' and estado <> 'rechazado') then
    raise exception 'Solo puedes cambiar las canciones que cantas tú';
  end if;
  select fecha into v_fecha from setlists where id = it.setlist_id;
  if (v_fecha at time zone 'America/Panama')::date <= (now() at time zone 'America/Panama')::date then
    raise exception 'Ya no se puede cambiar: era hasta el día anterior. Habla con un administrador';
  end if;
  return it;
end $$;
revoke all on function public._mi_item(uuid) from public, anon, authenticated;

create or replace function public._avisar_repertorio(p_setlist uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  insert into repertorio_avisos as r (setlist_id, autor_id) values (p_setlist, auth.uid())
  on conflict (setlist_id, autor_id) do update set avisado_at = now() where r.avisado_at < now() - interval '10 minutes';
  get diagnostics v_n = row_count;
  if v_n = 0 then return; end if;
  perform public._avisar_cambio(
    array(select id from profiles where rol = 'admin' and estado = 'aprobado' and id <> auth.uid()
          union select perfil_id from asignaciones where setlist_id = p_setlist and estado <> 'rechazado' and perfil_id <> auth.uid()),
    '🎵 Cambió el repertorio',
    (select nombre from profiles where id = auth.uid()) || ' cambió las canciones del '
      || (select to_char(fecha at time zone 'America/Panama', 'DD/MM') from setlists where id = p_setlist) || '. Míralas en el día.',
    p_setlist);
end $$;
revoke all on function public._avisar_repertorio(uuid) from public, anon, authenticated;

-- Cambiar una canción mía: p = { cancion_id, tono, notas }
create or replace function public.voz_cambiar_item(p_item uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  it setlist_items := public._mi_item(p_item);
  v_cancion uuid := nullif(p->>'cancion_id', '')::uuid;
begin
  perform 1 from setlists where id = it.setlist_id for update;   -- un cambio a la vez por día
  if v_cancion is null or not exists (select 1 from canciones where id = v_cancion) then raise exception 'Elige una canción'; end if;
  if v_cancion <> it.cancion_id and exists (select 1 from setlist_items
      where setlist_id = it.setlist_id and cancion_id = v_cancion and id <> it.id) then
    raise exception 'Esa canción ya está en este día';
  end if;
  update setlist_items set cancion_id = v_cancion, tono = nullif(p->>'tono', ''),
    notas = nullif(left(trim(coalesce(p->>'notas', '')), 200), ''),
    ritmo = case when v_cancion = it.cancion_id then ritmo end      -- el ritmo de ese día era de la canción anterior
  where id = it.id;
  perform public._avisar_repertorio(it.setlist_id);
end $$;

-- Pedir una canción nueva para reemplazar una mía
create or replace function public.pedir_cancion(p_item uuid, p_titulo text, p_artista text, p_youtube text, p_nota text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare it setlist_items := public._mi_item(p_item); v_id uuid;
begin
  if char_length(trim(coalesce(p_titulo, ''))) < 2 then raise exception 'Escribe el título de la canción'; end if;
  if coalesce(p_youtube, '') !~ '^https://youtu\.be/[A-Za-z0-9_-]{11}$' then raise exception 'Pega el enlace de YouTube de la canción'; end if;
  if exists (select 1 from peticiones_cancion where item_id = it.id and estado = 'pendiente') then
    raise exception 'Ya pediste una canción para este lugar';
  end if;
  insert into peticiones_cancion (setlist_id, item_id, autor_id, titulo, artista, youtube, nota)
  values (it.setlist_id, it.id, auth.uid(), left(trim(p_titulo), 150), nullif(left(trim(coalesce(p_artista, '')), 120), ''),
          p_youtube, nullif(left(trim(coalesce(p_nota, '')), 300), ''))
  returning id into v_id;
  perform public._avisar_cambio(
    array(select id from profiles where rol = 'admin' and estado = 'aprobado' and id <> auth.uid()),
    '🎵 Piden una canción nueva',
    (select nombre from profiles where id = auth.uid()) || ' · "' || left(trim(p_titulo), 150) || '" · '
      || (select to_char(fecha at time zone 'America/Panama', 'DD/MM') from setlists where id = it.setlist_id) || ' · ' || p_youtube,
    it.setlist_id);
  return v_id;
end $$;

create or replace function public.cancelar_peticion(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update peticiones_cancion set estado = 'cancelada', updated_at = now()
  where id = p_id and autor_id = auth.uid() and estado = 'pendiente';
  if not found then raise exception 'Esta petición ya cambió'; end if;
end $$;

-- Un administrador aprueba (crea la canción, o usa p_cancion si ya existe) y la pone en el lugar de la anterior.
create or replace function public.resolver_peticion(p_id uuid, p_aprobar boolean, p_comentario text default null, p_cancion uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v peticiones_cancion;
  it setlist_items;
  v_cancion uuid := p_cancion;
  v_com text := nullif(left(trim(coalesce(p_comentario, '')), 300), '');
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede aprobar canciones'; end if;
  select * into v from peticiones_cancion where id = p_id for update;
  if not found or v.estado <> 'pendiente' then raise exception 'Esta petición ya cambió'; end if;
  if not p_aprobar then
    update peticiones_cancion set estado = 'rechazada', comentario = v_com, resuelto_por = auth.uid(), updated_at = now() where id = v.id;
    perform public._avisar_cambio(array[v.autor_id], '🎵 Tu canción no se aprobó',
      '"' || v.titulo || '"' || coalesce('. ' || v_com, '') || '. Sigue la canción que tenías.', v.setlist_id);
    return null;
  end if;

  select * into it from setlist_items where id = v.item_id for update;
  if it.cantante_id is distinct from v.autor_id then
    raise exception 'Esa canción del día ya la canta otra persona. No la apruebes y agrégala a mano si hace falta';
  end if;
  if v_cancion is null then
    insert into canciones (titulo, artista, video_url) values (v.titulo, v.artista, v.youtube) returning id into v_cancion;
  elsif not exists (select 1 from canciones where id = v_cancion) then raise exception 'Esa canción ya no existe';
  elsif exists (select 1 from setlist_items where setlist_id = v.setlist_id and cancion_id = v_cancion and id <> it.id) then
    raise exception 'Esa canción ya está en este día';
  end if;
  update setlist_items set cancion_id = v_cancion, ritmo = null, notas = null,
    tono = (select t.tono from tonos_cantante t where t.cancion_id = v_cancion and t.cantante_id = v.autor_id)
  where id = it.id;
  update peticiones_cancion set estado = 'aprobada', comentario = v_com, resuelto_por = auth.uid(), updated_at = now() where id = v.id;
  perform public._avisar_cambio(array[v.autor_id], '✅ Canción aprobada',
    '"' || v.titulo || '" ya está en tu repertorio. Revisa el tono y valida.' || coalesce(' ' || v_com, ''), v.setlist_id);
  return v_cancion;
end $$;

-- "Está bien así"
create or replace function public.validar_repertorio(p_setlist uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_aprobado() or not exists (select 1 from asignaciones
      where setlist_id = p_setlist and perfil_id = auth.uid() and rol = 'voz' and estado <> 'rechazado') then
    raise exception 'Solo valida quien canta ese día';
  end if;
  if not exists (select 1 from setlist_items where setlist_id = p_setlist and cantante_id = auth.uid()) then
    raise exception 'Todavía no tienes canciones ese día';
  end if;
  insert into repertorio_validado (setlist_id, perfil_id) values (p_setlist, auth.uid())
  on conflict (setlist_id, perfil_id) do update set validado_at = now();
end $$;

-- Si otra persona cambia tus canciones, tu validación se quita y te llega un aviso
create or replace function public.quitar_validacion() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_set uuid; v_pers uuid[]; r record;
begin
  if tg_op = 'UPDATE' and new.cancion_id is not distinct from old.cancion_id
     and new.cantante_id is not distinct from old.cantante_id and new.tono is not distinct from old.tono then
    return null;
  end if;
  if tg_op = 'DELETE' then v_set := old.setlist_id; v_pers := array[old.cantante_id];
  elsif tg_op = 'INSERT' then v_set := new.setlist_id; v_pers := array[new.cantante_id];
  else v_set := new.setlist_id; v_pers := array[old.cantante_id, new.cantante_id]; end if;
  if not exists (select 1 from setlists where id = v_set) then return null; end if;   -- se está borrando el día
  for r in delete from repertorio_validado v where v.setlist_id = v_set and v.perfil_id = any(v_pers)
             and v.perfil_id is distinct from auth.uid() returning v.perfil_id loop
    -- A quien ya no canta ese día no se le pide validar otra vez
    continue when not exists (select 1 from asignaciones x where x.setlist_id = v_set and x.perfil_id = r.perfil_id
      and x.rol = 'voz' and x.estado <> 'rechazado');
    perform public._avisar_cambio(array[r.perfil_id], '🎵 Cambiaron tus canciones',
      'Revisa y valida otra vez el repertorio del '
        || (select to_char(fecha at time zone 'America/Panama', 'DD/MM') from setlists where id = v_set) || '.', v_set);
  end loop;
  return null;
end $$;
revoke all on function public.quitar_validacion() from public, anon, authenticated;
drop trigger if exists trg_quitar_validacion on public.setlist_items;
create trigger trg_quitar_validacion after insert or update or delete on public.setlist_items
  for each row execute function public.quitar_validacion();

do $$
declare f text;
begin
  foreach f in array array['voz_cambiar_item(uuid,jsonb)', 'validar_repertorio(uuid)', 'pedir_cancion(uuid,text,text,text,text)',
    'cancelar_peticion(uuid)', 'resolver_peticion(uuid,boolean,text,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
