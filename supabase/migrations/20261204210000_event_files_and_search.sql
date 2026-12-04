-- Eventos, 2026-12-04 (site design "Site de eventos Reprize", version A):
-- * each clip is delivered as 2 files: the original and the Modo Foco: Bola version (vertical 9:16, the camera follows
--   the ball). The Studio makes and uploads both; the second one lives next to the original, private;
-- * an event says its state (UF), for the filter on the events home;
-- * the athlete pack: all of an athlete's clips in an event, with its own discount (20% unless the Studio says other);
-- * the events home searches an athlete's name across every published event.

-- The Modo Foco: Bola file: private like the original (only through signed URLs after payment), so it stays out of the
-- public column grants.
alter table public.event_clips
  add column focus_key text,
  add column focus_bytes bigint check (focus_bytes >= 0);

alter table public.events
  add column uf text check (uf in ('AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB',
                                   'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO')),
  -- 0 turns the pack off for the event.
  add column athlete_pack_pct smallint not null default 20 check (athlete_pack_pct between 0 and 90);
grant select (uf, athlete_pack_pct) on public.events to anon, authenticated;

-- An order may hold an athlete's pack (the clips themselves are listed in its other items' place: one item per pack).
alter table public.order_items drop constraint order_items_kind_check;
alter table public.order_items
  add constraint order_items_kind_check check (kind in ('clip', 'game', 'athlete')),
  add column athlete_id uuid references public.event_athletes (id) on delete set null;

-- Search across events ---------------------------------------------------------------------------------------------------

create index event_athletes_name_trgm on public.event_athletes using gin (public.fold(name) extensions.gin_trgm_ops);

-- What someone types on the events home ("ana souza", "ana sousa", "@anasouza"): the athletes of published events whose
-- name looks like it, with the event and how many published clips they are in, best first. Accents, case and small
-- typos do not matter. Runs as the caller, so only what is public is found.
create function public.search_athletes(p_query text, p_limit integer default 20)
returns table (event_id uuid, event_slug text, event_name text, starts_on date, athlete_id uuid, athlete text,
               clips integer, score real)
language sql stable security invoker set search_path = '' as $$
  with q as (select public.fold(ltrim(trim(p_query), '@')) as text),
  hits as (
    select a.id, a.event_id, a.name,
           greatest(extensions.similarity(public.fold(a.name), q.text),
                    extensions.word_similarity(q.text, public.fold(a.name)),
                    case when public.fold(a.name) like '%' || q.text || '%' then 0.9 else 0 end,
                    case when public.fold(a.instagram) = q.text then 1 else 0 end) as score
    from public.event_athletes a, q
    where char_length(q.text) >= 3
      and (public.fold(a.name) operator(extensions.%) q.text
           or public.fold(a.name) like '%' || q.text || '%'
           or public.fold(a.instagram) = q.text)
  )
  select e.id, e.slug, e.name, e.starts_on, h.id, h.name,
         (select count(distinct c.id)::integer
          from public.clip_tags t
          join public.event_clips c on c.id = t.clip_id or c.game_id = t.game_id
          where t.athlete_id = h.id and c.published) as clips,
         h.score::real
  from hits h
  join public.events e on e.id = h.event_id
  where h.score >= 0.3
  order by h.score desc, e.starts_on desc nulls last
  limit least(greatest(p_limit, 1), 50);
$$;
revoke all on function public.search_athletes(text, integer) from public;
grant execute on function public.search_athletes(text, integer) to anon, authenticated;
