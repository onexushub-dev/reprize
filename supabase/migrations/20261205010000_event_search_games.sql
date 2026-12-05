-- The event page's search also finds the games themselves (2026-12-05): a team typed when the recording was added in
-- the Studio ("Lobos"), the game's name ("Jogo 4"), its phase ("grupos", "final") or its court. Every published clip of
-- a matching game is found. Before, only tagged athletes, their teams and the clips' own names were searched, so a team
-- saved on the game alone was "not found".
create or replace function public.search_event_clips(p_event uuid, p_query text, p_limit integer default 60)
returns table (clip_id uuid, game_id uuid, score real, athletes text[])
language sql stable security invoker set search_path = '' as $$
  with q as (select public.fold(ltrim(trim(p_query), '@')) as text),
  hits as (
    -- athletes and teams that look like the query (a championship has a few hundred: no index needed to score them)
    select a.id, a.name,
           greatest(extensions.similarity(public.fold(a.name), q.text),
                    extensions.word_similarity(q.text, public.fold(a.name)),
                    coalesce(extensions.similarity(public.fold(a.team), q.text), 0),
                    case when public.fold(a.name) like '%' || q.text || '%' then 0.9 else 0 end,
                    case when public.fold(a.instagram) = q.text then 1 else 0 end) as score
    from public.event_athletes a, q
    where a.event_id = p_event and char_length(q.text) >= 2
  ),
  tagged as (
    select c.id as clip_id, c.game_id, h.score, h.name
    from hits h
    join public.clip_tags t on t.athlete_id = h.id
    join public.event_clips c on c.id = t.clip_id or c.game_id = t.game_id
    where h.score >= 0.3 and c.published and c.event_id = p_event
  ),
  named as (
    select c.id, c.game_id, extensions.similarity(public.fold(c.name), q.text), null::text
    from public.event_clips c, q
    where c.event_id = p_event and c.published and char_length(q.text) >= 2
      and (public.fold(c.name) operator(extensions.%) q.text or public.fold(c.name) like '%' || q.text || '%')
  ),
  -- the games whose teams, name, phase or court look like the query: all their published clips
  game_hits as (
    select g.id,
           greatest(
             coalesce((select max(greatest(extensions.similarity(public.fold(t), q.text),
                                           extensions.word_similarity(q.text, public.fold(t)),
                                           case when public.fold(t) like '%' || q.text || '%' then 0.9 else 0 end))
                       from unnest(g.teams) t), 0),
             case when public.fold(g.name) like '%' || q.text || '%' then 0.8 else 0 end,
             case when public.fold(coalesce(g.round, '')) like '%' || q.text || '%' then 0.6 else 0 end,
             case when public.fold(coalesce(g.court, '')) = q.text then 0.5 else 0 end) as score
    from public.event_games g, q
    where g.event_id = p_event and g.published and char_length(q.text) >= 2
  ),
  in_games as (
    select c.id, c.game_id, gh.score, null::text
    from game_hits gh
    join public.event_clips c on c.game_id = gh.id
    where gh.score >= 0.45 and c.published
  )
  select clip_id, game_id, max(score)::real, array_remove(array_agg(distinct name), null)
  from (select * from tagged union all select * from named union all select * from in_games) found
  group by clip_id, game_id
  order by max(score) desc, clip_id
  limit least(greatest(p_limit, 1), 200);
$$;
revoke all on function public.search_event_clips(uuid, text, integer) from public;
grant execute on function public.search_event_clips(uuid, text, integer) to anon, authenticated;
