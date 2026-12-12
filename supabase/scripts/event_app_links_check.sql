-- Checks the event app links migration (20261212010000_event_app_links.sql, spec §3). Safe to run on any database that
-- has the schema: everything happens in one transaction that ends in a rollback.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/scripts/event_app_links_check.sql
-- Expected: no error, then ROLLBACK.

begin;

create temp table t (k text primary key, v uuid not null) on commit drop;
insert into t values ('user', gen_random_uuid()), ('event', gen_random_uuid()), ('game', gen_random_uuid()),
  ('cam_game', gen_random_uuid()), ('share', gen_random_uuid()), ('cam_share', gen_random_uuid());

insert into auth.users (id) select v from t where k = 'user';

-- A published event with the switch on; one recording whose group share is found by the code's SHA-256.
insert into public.events (id, slug, name, sport, state, published_at, sales_end_at, app_links)
  select (select v from t where k = 'event'), 'check-' || replace(gen_random_uuid()::text, '-', ''), 'Check', 'basquete',
         'published', now(), now() + interval '30 days', true;

insert into public.shares (id, owner, kind, token_hash, recording_count, expires_at)
  select (select v from t where k = 'share'), (select v from t where k = 'user'), 'group',
         sha256(convert_to('CHECKCODE0000000000001', 'utf8')), 2, now() + interval '24 hours';
insert into public.shares (id, owner, kind, group_id, group_position, expires_at)
  select (select v from t where k = 'cam_share'), (select v from t where k = 'user'), 'recording',
         (select v from t where k = 'share'), 1, now() + interval '24 hours';

insert into public.event_games (id, event_id, slug, name, published, app_code, app_code_at)
  select (select v from t where k = 'game'), (select v from t where k = 'event'), 'g1', 'G1', true,
         'CHECKCODE0000000000001', now();

-- It answers when everything holds.
do $$
begin
  assert (select count(*) from public.event_app_links((select v from t where k = 'event'))) = 1, 'row expected';
  assert (select game_id from public.event_app_links((select v from t where k = 'event')))
         = (select v from t where k = 'game'), 'wrong game';
  assert (select code from public.event_app_links((select v from t where k = 'event'))) = 'CHECKCODE0000000000001',
         'wrong code';
end $$;

-- Each condition, broken and restored, makes it answer nothing.
do $$
declare
  ev uuid := (select v from t where k = 'event');
  gm uuid := (select v from t where k = 'game');
  sh uuid := (select v from t where k = 'share');
  other uuid := (select v from t where k = 'cam_game');
  rp uuid;
begin
  update public.events set app_links = false where id = ev;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'switch off must hide';
  update public.events set app_links = true where id = ev;

  update public.events set state = 'draft' where id = ev;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'event not public must hide';
  update public.events set state = 'published' where id = ev;

  update public.event_games set published = false where id = gm;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'unpublished must hide';
  update public.event_games set published = true where id = gm;

  update public.event_games set app_code = null where id = gm;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'no code must hide';
  update public.event_games set app_code = 'CHECKCODE0000000000001' where id = gm;

  insert into public.event_games (id, event_id, slug, name, published, joined_to) values (other, ev, 'g2', 'G2', true, gm);
  update public.event_games set app_code = 'CHECKCODE0000000000001' where id = other;
  assert (select count(*) from public.event_app_links(ev)) = 1, 'a joined camera must not answer';
  delete from public.event_games where id = other;

  update public.shares set state = 'off' where id = sh;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'share off must hide';
  update public.shares set state = 'expired' where id = sh;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'share expired must hide';
  update public.shares set state = 'active', expires_at = now() - interval '1 second' where id = sh;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'expires_at in the past must hide';
  update public.shares set expires_at = now() + interval '24 hours' where id = sh;

  insert into public.reports (share_id, reason, state) values (sh, 'check', 'open') returning id into rp;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'open report must hide';
  update public.reports set state = 'removed' where id = rp;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'removed report must hide';
  update public.reports set state = 'kept' where id = rp;
  assert (select count(*) from public.event_app_links(ev)) = 1, 'kept report must not hide';
  delete from public.reports where id = rp;

  -- a report on a camera's share of the group hides the link too
  insert into public.reports (share_id, reason, state) values ((select v from t where k = 'cam_share'), 'check', 'open') returning id into rp;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'open report on a camera must hide';
  update public.reports set state = 'removed' where id = rp;
  assert (select count(*) from public.event_app_links(ev)) = 0, 'removed report on a camera must hide';
  update public.reports set state = 'kept' where id = rp;
  assert (select count(*) from public.event_app_links(ev)) = 1, 'kept report on a camera must not hide';
  delete from public.reports where id = rp;

  assert (select count(*) from public.event_app_links(ev)) = 1, 'back to one row';
end $$;

-- Keeping the link alive: the group and its camera move together; letting go brings both back to created_at + 24 hours.
do $$
declare
  sh uuid := (select v from t where k = 'share');
  cam uuid := (select v from t where k = 'cam_share');
  until_ timestamptz := now() + interval '30 days';
begin
  perform public.set_app_link_expiry('CHECKCODE0000000000001', until_);
  assert (select expires_at from public.shares where id = sh) = until_, 'group must move';
  assert (select expires_at from public.shares where id = cam) = until_, 'camera must move';

  -- never shortens while keeping alive
  perform public.set_app_link_expiry('CHECKCODE0000000000001', now() + interval '10 days');
  assert (select expires_at from public.shares where id = sh) = until_, 'must not shorten';

  -- an inactive share is left alone
  update public.shares set state = 'off', expires_at = now() + interval '1 hour' where id = cam;
  perform public.set_app_link_expiry('CHECKCODE0000000000001', until_);
  assert (select expires_at from public.shares where id = cam) < until_, 'inactive share must stay';
  update public.shares set state = 'active' where id = cam;
  perform public.set_app_link_expiry('CHECKCODE0000000000001', until_);

  perform public.set_app_link_expiry('CHECKCODE0000000000001', null);
  assert (select expires_at from public.shares where id = sh) = (select created_at + interval '24 hours' from public.shares where id = sh),
         'group must go back to created_at + 24 hours';
  assert (select expires_at from public.shares where id = cam) = (select created_at + interval '24 hours' from public.shares where id = cam),
         'camera must go back to created_at + 24 hours';

  -- an unknown code does nothing and does not fail
  perform public.set_app_link_expiry('NOSUCHCODE000000000000', until_);
end $$;

-- Privileges.
do $$
begin
  assert not has_column_privilege('anon', 'public.event_games', 'app_code', 'select'), 'anon must not read app_code';
  assert not has_column_privilege('authenticated', 'public.event_games', 'app_code', 'select'), 'authenticated must not read app_code';
  assert not has_column_privilege('anon', 'public.event_games', 'app_code_at', 'select'), 'anon must not read app_code_at';
  assert has_column_privilege('anon', 'public.events', 'app_links', 'select'), 'anon reads app_links';
  assert has_column_privilege('authenticated', 'public.events', 'app_links', 'select'), 'authenticated reads app_links';
  assert has_function_privilege('anon', 'public.event_app_links(uuid)', 'execute'), 'anon runs event_app_links';
  assert has_function_privilege('authenticated', 'public.event_app_links(uuid)', 'execute'), 'authenticated runs event_app_links';
  assert has_function_privilege('service_role', 'public.event_app_links(uuid)', 'execute'), 'service_role runs event_app_links';
  assert not has_function_privilege('anon', 'public.set_app_link_expiry(text, timestamptz)', 'execute'), 'anon must not run set_app_link_expiry';
  assert not has_function_privilege('authenticated', 'public.set_app_link_expiry(text, timestamptz)', 'execute'), 'authenticated must not run set_app_link_expiry';
  assert has_function_privilege('service_role', 'public.set_app_link_expiry(text, timestamptz)', 'execute'), 'service_role runs set_app_link_expiry';
end $$;

rollback;
