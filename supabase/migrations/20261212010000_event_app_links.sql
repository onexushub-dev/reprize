-- Event recordings in the app (docs/superpowers/specs/2026-12-10-event-app-links-and-install-link-design.md §3):
-- the link a phone shared and the Studio imported (event_games.source_share_id) stays alive while its event exists, so
-- people can open the recording in the Reprize app from the event page.
-- * events.app_links: the switch, per event (off by default).
-- * event_games.app_code / app_code_at: the link's code and when it was saved. No grant to anon or authenticated: only
--   event_app_links() (below) reads the code, and only when the page may show it.
-- * The share's expires_at is moved by set_app_link_expiry(), called by the studio function (service role only).

alter table public.events add column app_links boolean not null default false;
grant select (app_links) on public.events to anon, authenticated;

alter table public.event_games
  add column app_code text,
  add column app_code_at timestamptz;

-- The event page asks for the recordings it may open in the app. Checked on each read, so a link that is reported,
-- turned off, expired or replaced by a join leaves the page without any job.
create function public.event_app_links(p_event uuid) returns table (game_id uuid, code text)
language sql stable security definer set search_path = '' as $$
  select g.id, g.app_code
  from public.event_games g
  join public.events e on e.id = g.event_id
  join public.shares s on s.token_hash = sha256(convert_to(g.app_code, 'utf8'))
  where g.event_id = p_event
    and e.app_links
    and public.event_is_public(p_event)
    and g.published
    and g.app_code is not null
    and g.joined_to is null
    and s.state = 'active'
    and s.expires_at > now()
    -- a report on the code's share, or on any camera's share of its group
    and not exists (select 1 from public.reports r join public.shares rs on rs.id = r.share_id
                    where (rs.id = s.id or rs.group_id = s.id) and r.state in ('open', 'removed'))
  order by g.position, g.id;
$$;
revoke all on function public.event_app_links(uuid) from public;
grant execute on function public.event_app_links(uuid) to anon, authenticated, service_role;

-- Moves the expiry of the share with this code and, when it is a group, of every camera's share in it.
-- * p_until: keeps them alive until then (never shortens; only active shares).
-- * null: lets them go back to what any other link has: created_at + 24 hours, or now if that has passed already
--   (the expire-shares job takes them at its next run).
create function public.set_app_link_expiry(p_code text, p_until timestamptz) returns void
language sql security definer set search_path = '' as $$
  with root as (
    select id from public.shares where token_hash = sha256(convert_to(p_code, 'utf8'))
  )
  update public.shares s
  set expires_at = case
    when p_until is not null then greatest(s.expires_at, p_until)
    else least(s.expires_at, greatest(s.created_at + interval '24 hours', now()))
  end
  where (s.id in (select id from root) or s.group_id in (select id from root))
    and (p_until is null or s.state = 'active');
$$;
revoke all on function public.set_app_link_expiry(text, timestamptz) from public, anon, authenticated;
grant execute on function public.set_app_link_expiry(text, timestamptz) to service_role;
