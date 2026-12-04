-- Reprize Studio web gallery: championships whose clips athletes find by name and buy.
-- Plan: https://claude.ai/artifact/WdKqDAWo6NeRnF4jv93KiY ("Reprize Studio: galeria e venda de clipes").
--
-- Who touches what:
-- * The Mac Studio (the CMS) writes everything through the `studio` Edge Function, with the team key (service role).
-- * The site (reprize-lp) reads what is published: anyone may read published championships, games, clips, athletes and
--   tags, through the column grants below. The original file's key and the orders are never readable from outside.
-- * Files live in R2: covers and watermarked previews under events/<event id>/ (public), originals under
--   events-private/<event id>/ (only through 15-minute signed URLs after payment, Phase 2).
-- * Orders and Stripe events (Phase 2) are written by the checkout and webhook functions only.
-- * A championship sells for 30 days after it is published (sales_end_at); buyers download for 7 days after paying; on
--   day 37 its files and athlete names go (events_to_clean / mark_events_cleaned, run by a daily job in Phase 2).

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- unaccent() is only stable (its dictionary could change); this wrapper pins the dictionary so it can back an index.
create function public.fold(p_text text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p_text, '')));
$$;

-- Tables ---------------------------------------------------------------------------------------------------------------

create table public.events (
  id uuid primary key default gen_random_uuid(),
  -- The address: reprizeapp.com/eventos/<slug>.
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  name text not null check (char_length(name) between 1 and 120),
  sport text not null check (sport in ('basquete', 'beachTennis', 'tenis')),
  starts_on date,
  ends_on date check (ends_on is null or starts_on is null or ends_on >= starts_on),
  venue text check (char_length(venue) <= 120),
  city text check (char_length(city) <= 80),
  -- R2 key of the cover picture (public prefix).
  cover_key text,
  state text not null default 'draft' check (state in ('draft', 'published', 'closed')),
  -- Prices in cents of `currency`, set per championship in the Studio.
  currency text not null default 'brl' check (currency in ('brl', 'usd')),
  price_clip_cents integer check (price_clip_cents > 0),
  price_game_cents integer check (price_game_cents > 0),
  -- Picked clips: [{"min": 3, "pct": 20}, {"min": 6, "pct": 30}] = 20% off from 3 clips, 30% from 6.
  discount_tiers jsonb not null default '[]'::jsonb check (jsonb_typeof(discount_tiers) = 'array'),
  -- Search engines may list it (off by default: athletes' names are on these pages).
  indexable boolean not null default false,
  published_at timestamptz,
  sales_end_at timestamptz,
  files_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.event_games (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  name text not null check (char_length(name) between 1 and 120),
  round text check (char_length(round) <= 60),
  court text check (char_length(court) <= 60),
  starts_at timestamptz,
  teams text[] not null default '{}' check (cardinality(teams) <= 4),
  -- Null: the championship's price for a whole game.
  price_game_cents integer check (price_game_cents > 0),
  -- The shared recording it came from (no foreign key: shares are deleted after 24 hours).
  source_share_id uuid,
  position integer not null default 0,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, slug)
);
create index event_games_event_idx on public.event_games (event_id, position);

create table public.event_clips (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.event_games (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  position smallint not null check (position >= 1),
  name text check (char_length(name) <= 120),
  duration_ms integer check (duration_ms > 0),
  mode text not null check (mode in ('ball', 'players', 'original')),
  format text not null check (format in ('vertical', 'horizontal')),
  cover_key text,
  preview_key text,
  -- Never readable from outside (left out of the grants below).
  original_key text,
  original_bytes bigint check (original_bytes >= 0),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (game_id, position)
);
create index event_clips_event_idx on public.event_clips (event_id);
create index event_clips_name_trgm on public.event_clips using gin (public.fold(name) extensions.gin_trgm_ops);

create table public.event_athletes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  team text check (char_length(team) <= 80),
  instagram text check (instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  created_at timestamptz not null default now()
);
create unique index event_athletes_name_idx on public.event_athletes (event_id, public.fold(name));

-- Who appears where: a tag on a game counts for all of its clips.
create table public.clip_tags (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid not null references public.event_athletes (id) on delete cascade,
  clip_id uuid references public.event_clips (id) on delete cascade,
  game_id uuid references public.event_games (id) on delete cascade,
  check ((clip_id is null) <> (game_id is null))
);
create unique index clip_tags_clip_idx on public.clip_tags (athlete_id, clip_id) where clip_id is not null;
create unique index clip_tags_game_idx on public.clip_tags (athlete_id, game_id) where game_id is not null;
create index clip_tags_by_clip on public.clip_tags (clip_id);
create index clip_tags_by_game on public.clip_tags (game_id);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete restrict,
  -- SHA-256 of the order page's code (reprizeapp.com/orders/<code>); the code itself is never stored.
  code_hash bytea not null unique,
  email text not null check (char_length(email) <= 254),
  currency text not null,
  subtotal_cents integer not null check (subtotal_cents >= 0),
  total_cents integer not null check (total_cents >= 0),
  -- The discount for an account the app created (sign in at checkout with the same Apple or Google account).
  app_account uuid references auth.users (id) on delete set null,
  state text not null default 'pending' check (state in ('pending', 'paid', 'refunded', 'expired')),
  stripe_session_id text unique,
  stripe_payment_intent text,
  paid_at timestamptz,
  download_until timestamptz,
  created_at timestamptz not null default now()
);
create index orders_event_idx on public.orders (event_id, created_at desc);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  kind text not null check (kind in ('clip', 'game')),
  -- Set null when the championship's files are cleaned: the order stays, without video.
  clip_id uuid references public.event_clips (id) on delete set null,
  game_id uuid references public.event_games (id) on delete set null,
  label text not null check (char_length(label) <= 200),
  price_cents integer not null check (price_cents >= 0)
);
create index order_items_order_idx on public.order_items (order_id);

-- Stripe webhook events already handled (a repeated event changes nothing).
create table public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

alter table public.events enable row level security;
alter table public.event_games enable row level security;
alter table public.event_clips enable row level security;
alter table public.event_athletes enable row level security;
alter table public.clip_tags enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.stripe_events enable row level security;

-- Keep updated_at honest.
create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger events_touch before update on public.events for each row execute function public.touch_updated_at();
create trigger event_games_touch before update on public.event_games
  for each row execute function public.touch_updated_at();
create trigger event_clips_touch before update on public.event_clips
  for each row execute function public.touch_updated_at();

-- What is public ------------------------------------------------------------------------------------------------------

create function public.event_is_public(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e where e.id = p_event and e.state in ('published', 'closed')
                 and e.files_deleted_at is null);
$$;
revoke all on function public.event_is_public(uuid) from public;
grant execute on function public.event_is_public(uuid) to anon, authenticated;

-- Supabase gives anon and authenticated every privilege on new tables in public: take them back, so only the column
-- grants below (and nothing on the orders) remain.
revoke all on public.events, public.event_games, public.event_clips, public.event_athletes, public.clip_tags,
  public.orders, public.order_items, public.stripe_events from anon, authenticated;

create policy "events: published are public" on public.events
  for select to anon, authenticated using (state in ('published', 'closed') and files_deleted_at is null);
grant select (id, slug, name, sport, starts_on, ends_on, venue, city, cover_key, state, currency, price_clip_cents,
              price_game_cents, discount_tiers, indexable, published_at, sales_end_at)
  on public.events to anon, authenticated;

create policy "games: published are public" on public.event_games
  for select to anon, authenticated using (published and public.event_is_public(event_id));
grant select (id, event_id, slug, name, round, court, starts_at, teams, price_game_cents, position, published)
  on public.event_games to anon, authenticated;

-- original_key and original_bytes are left out on purpose.
create policy "clips: published are public" on public.event_clips
  for select to anon, authenticated
  using (published and public.event_is_public(event_id)
         and exists (select 1 from public.event_games g where g.id = game_id and g.published));
grant select (id, game_id, event_id, position, name, duration_ms, mode, format, cover_key, preview_key, published)
  on public.event_clips to anon, authenticated;

create policy "athletes: of published events are public" on public.event_athletes
  for select to anon, authenticated using (public.event_is_public(event_id));
grant select (id, event_id, name, team, instagram) on public.event_athletes to anon, authenticated;

create policy "tags: of published events are public" on public.clip_tags
  for select to anon, authenticated
  using (exists (select 1 from public.event_athletes a where a.id = athlete_id and public.event_is_public(a.event_id)));
grant select on public.clip_tags to anon, authenticated;

-- Orders and Stripe events: no policy, no grant to anon or authenticated (only the functions read them).

grant select, insert, update, delete on public.events, public.event_games, public.event_clips, public.event_athletes,
  public.clip_tags, public.orders, public.order_items, public.stripe_events to service_role;

-- Search ---------------------------------------------------------------------------------------------------------------

-- What an athlete types on a championship's page ("pedro", "pedor", "lobos", "@pedro.silva"): the published clips whose
-- tagged athletes (on the clip or on its game), team or own name look like it, best first. Accents and case do not
-- matter; small typos do not either (trigrams).
create function public.search_event_clips(p_event uuid, p_query text, p_limit integer default 60)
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
  )
  select clip_id, game_id, max(score)::real, array_remove(array_agg(distinct name), null)
  from (select * from tagged union all select * from named) found
  group by clip_id, game_id
  order by max(score) desc, clip_id
  limit least(greatest(p_limit, 1), 200);
$$;
revoke all on function public.search_event_clips(uuid, text, integer) from public;
grant execute on function public.search_event_clips(uuid, text, integer) to anon, authenticated;

-- Cleaning (Phase 2 runs these daily) ------------------------------------------------------------------------------------

-- Championships whose sales ended more than 7 days ago (the last buyers' download window) and whose files are still
-- there.
create function public.events_to_clean(p_limit integer) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select id from public.events
  where files_deleted_at is null and sales_end_at is not null and sales_end_at + interval '7 days' < now()
  order by sales_end_at
  limit p_limit;
$$;

-- After their R2 files are deleted: the championship closes, its clips, games, athletes and tags go (orders stay, with
-- their items' clip and game set to null).
create function public.mark_events_cleaned(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  delete from public.event_athletes where event_id = any (p_ids);
  delete from public.event_games where event_id = any (p_ids);
  update public.events set state = 'closed', files_deleted_at = now(), cover_key = null where id = any (p_ids);
$$;

revoke all on function public.events_to_clean(integer) from public, anon, authenticated;
revoke all on function public.mark_events_cleaned(uuid[]) from public, anon, authenticated;
grant execute on function public.events_to_clean(integer) to service_role;
grant execute on function public.mark_events_cleaned(uuid[]) to service_role;
