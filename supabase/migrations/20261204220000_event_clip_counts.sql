-- Eventos, 2026-12-04: the events home shows how many clips each event has. The site cannot count them through the
-- REST API (count(*) needs a table-wide grant, and anon only has column grants on event_clips), so this counts the id
-- column instead. Runs as the caller: only published clips of public events are counted.
create function public.event_clip_counts()
returns table (event_id uuid, clips integer)
language sql stable security invoker set search_path = '' as $$
  select c.event_id, count(c.id)::integer from public.event_clips c group by c.event_id;
$$;
revoke all on function public.event_clip_counts() from public;
grant execute on function public.event_clip_counts() to anon, authenticated;
