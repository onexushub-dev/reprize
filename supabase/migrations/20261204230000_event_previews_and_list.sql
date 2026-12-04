-- Eventos, 2026-12-04: the clip viewer on the site switches between the 2 files a buyer gets, so each clip has 2
-- watermarked previews: the Modo Foco: Bola one (preview_key, as before) and the original framing (this one). Both are
-- public (the public bucket, watermarked); clips sent before this have only the first, and the site says so.
alter table public.event_clips add column preview_original_key text;
grant select (preview_original_key) on public.event_clips to anon, authenticated;

-- The events home lists events a page at a time (24, more as the visitor scrolls), with its filters applied here:
-- the words typed (accents and case do not matter; every word must appear in the name, place, state, sport or
-- organizer), the sport, the state and the date. On now first, then the coming ones (soonest first), then the past ones
-- (newest first). `total` is how many there are in all with these filters; `clips`, the published clips of each.
-- p_when: 'proximos' (not started), '7' / '30' (on or ended in the last 7 / 30 days), 'antigos' (ended before that).
create function public.list_events(p_query text default '', p_sport text default null, p_uf text default null,
                                   p_when text default null, p_offset integer default 0, p_limit integer default 24)
returns table (id uuid, slug text, name text, sport text, starts_on date, ends_on date, venue text, city text, uf text,
               cover_key text, state text, price_clip_cents integer, organizer jsonb, clips integer, phase text,
               total bigint)
language sql stable security invoker set search_path = '' as $$
  with today as (select (now() at time zone 'America/Sao_Paulo')::date as d),
  e as (
    select ev.id, ev.slug, ev.name, ev.sport, ev.starts_on, ev.ends_on, ev.venue, ev.city, ev.uf, ev.cover_key, ev.state,
           ev.price_clip_cents, ev.organizer,
           case when ev.starts_on > t.d then 'soon'
                when ev.starts_on is not null and coalesce(ev.ends_on, ev.starts_on) >= t.d then 'live'
                else 'past' end as phase,
           coalesce(ev.ends_on, ev.starts_on) as last_day, t.d as today,
           public.fold(concat_ws(' ', ev.name, ev.venue, ev.city, ev.uf, ev.organizer ->> 'name',
                                 case ev.sport when 'beachTennis' then 'beach tennis' else ev.sport end)) as hay
    from public.events ev, today t
    where (p_sport is null or ev.sport = p_sport) and (p_uf is null or ev.uf = p_uf)
  ),
  hits as (
    select e.* from e
    where not exists (select 1 from unnest(string_to_array(public.fold(trim(coalesce(p_query, ''))), ' ')) w
                      where w <> '' and position(w in e.hay) = 0)
      and (p_when is null
           or (p_when = 'proximos' and e.phase = 'soon')
           or (p_when in ('7', '30') and e.phase <> 'soon' and e.last_day >= e.today - p_when::integer)
           or (p_when = 'antigos' and e.phase = 'past' and e.last_day < e.today - 30))
  )
  select h.id, h.slug, h.name, h.sport, h.starts_on, h.ends_on, h.venue, h.city, h.uf, h.cover_key, h.state,
         h.price_clip_cents, h.organizer,
         (select count(c.id) from public.event_clips c where c.event_id = h.id)::integer as clips,
         h.phase, count(*) over () as total
  from hits h
  order by case h.phase when 'live' then 0 when 'soon' then 1 else 2 end,
           case when h.phase = 'soon' then h.starts_on end asc,
           h.starts_on desc nulls last, h.name
  offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 48);
$$;
revoke all on function public.list_events(text, text, text, text, integer, integer) from public;
grant execute on function public.list_events(text, text, text, text, integer, integer) to anon, authenticated;
