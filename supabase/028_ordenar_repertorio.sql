-- =====================================================================
-- APP ALABANZA · Actualización 028 · Guardar el orden del repertorio de una vez
--   Antes la app guardaba canción por canción. Ahora es una sola operación:
--   se guarda todo el orden o nada, y cuenta como un solo cambio en el Historial.
-- Requiere: 024 ejecutado. Mientras no se ejecute, la app guarda como antes.
-- Supabase → SQL Editor → New query → pegar todo → Run
-- Se puede volver a ejecutar sin romper nada.
-- =====================================================================
create or replace function public.ordenar_repertorio(p_setlist uuid, p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede ordenar el repertorio'; end if;
  perform 1 from setlists where id = p_setlist for update;
  if (select array_agg(id order by id) from setlist_items where setlist_id = p_setlist)
     is distinct from (select array_agg(x order by x) from unnest(p_ids) x) then
    raise exception 'El repertorio cambió mientras lo ordenabas. Intenta otra vez';
  end if;
  -- Los backup siempre al final
  update setlist_items i set orden = n.k
  from (select s.id, (row_number() over (order by s.backup, o.pos) - 1)::int as k
        from unnest(p_ids) with ordinality as o(id, pos) join setlist_items s on s.id = o.id) n
  where i.id = n.id and i.orden is distinct from n.k;
end $$;
revoke all on function public.ordenar_repertorio(uuid, uuid[]) from public, anon;
grant execute on function public.ordenar_repertorio(uuid, uuid[]) to authenticated;
