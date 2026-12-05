-- Joining two cameras' recordings of one game (docs/superpowers/specs/2026-12-05-join-camera-recordings-design.md).
--
-- shares.joined: a group link the Studio made out of several phones' links (each phone filmed the same game from its
-- own place). The app opens it as any group link; the Studio keeps its recordings paired.
alter table public.shares add column joined boolean not null default false;

-- Camera B's game points at camera A's: it is never shown on its own, its clips are shown in the game it points at.
alter table public.event_games
  add column joined_to uuid references public.event_games (id) on delete cascade,
  add constraint event_games_joined_check check (joined_to is null or joined_to <> id);
create index event_games_joined_idx on public.event_games (joined_to) where joined_to is not null;
grant select (joined_to) on public.event_games to anon, authenticated;

-- When the play happened (the phone's clip time): the clips of a game's cameras are shown in this order.
alter table public.event_clips add column taken_at timestamptz;
grant select (taken_at) on public.event_clips to anon, authenticated;

-- Joins standalone recording links into one group link (the Studio's shares.join, which checked each link: active,
-- a recording, not in a group, not reported). The recordings keep the order given and lose their own code, as every
-- recording in a group does (shares_code_check). The group lives as long as the first of them to expire (each
-- recording's files are cleaned at its own expiry). Answers the group's id.
create function public.join_shares(p_ids uuid[], p_token_hash bytea) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_group uuid;
  v_count integer := cardinality(p_ids);
  v_found integer;
begin
  if v_count < 2 or v_count > 10 then raise exception 'bad_count'; end if;
  -- Locks the recordings: two joins of the same link at once, the second finds it taken.
  select count(*) into v_found from (
    select s.id from public.shares s
    where s.id = any (p_ids) and s.kind = 'recording' and s.group_id is null and s.token_hash is not null
      and s.state <> 'off' and s.expires_at > now()
    for update
  ) ok;
  if v_found <> v_count then raise exception 'not_joinable'; end if;

  with r as (
    select s.id, s.owner, s.clip_count, s.expires_at,
           coalesce(s.total_bytes, (select coalesce(sum(c.bytes), 0) from public.share_clips c where c.share_id = s.id)) as bytes
    from public.shares s where s.id = any (p_ids)
  )
  insert into public.shares (owner, kind, token_hash, clip_count, recording_count, total_bytes, expires_at, joined)
  select (select r1.owner from r r1 where r1.id = p_ids[1]), 'group', p_token_hash, sum(r.clip_count), v_count,
         sum(r.bytes), min(r.expires_at), true
  from r
  returning id into v_group;

  update public.shares s
  set group_id = v_group, group_position = o.n, token_hash = null,
      total_bytes = coalesce(s.total_bytes, (select coalesce(sum(c.bytes), 0) from public.share_clips c where c.share_id = s.id))
  from unnest(p_ids) with ordinality as o(id, n)
  where s.id = o.id;
  return v_group;
end;
$$;
revoke all on function public.join_shares(uuid[], bytea) from public, anon, authenticated;
-- granted to service_role in 20261205040000_join_shares_grant.sql

-- The search finds the clips of every camera of a game that matches.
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
  -- a game's clips, and those of the cameras joined to it (event_games.joined_to)
  in_games as (
    select c.id, c.game_id, gh.score, null::text
    from game_hits gh
    join public.event_games g on g.id = gh.id or g.joined_to = gh.id
    join public.event_clips c on c.game_id = g.id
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
