-- How long an event stays on the site (2026-12-06): "Disponível por X dias", counted from its first publication.
-- * available_days: chosen in the Studio's event form (any number of days, 1 to 365; 30 by default).
-- * sales_end_at = published_at + available_days (set by the studio function on publish and on save). When it passes,
--   the event leaves the site at once: the policies below stop showing it, its games, clips and athletes.
-- * 7 days later (the download window of whoever bought on the last day) the daily expire-events job deletes its files
--   in both buckets and closes it (events_to_clean / mark_events_cleaned). Orders stay. Files on the Studio's Mac stay.

alter table public.events
  add column available_days smallint not null default 30 check (available_days between 1 and 365);

-- Published events take the new rule: from the first publication.
update public.events
  set sales_end_at = published_at + make_interval(days => available_days)
  where published_at is not null and files_deleted_at is null;

-- Public while published (or closed with files) and inside its availability.
create or replace function public.event_is_public(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e where e.id = p_event and e.state in ('published', 'closed')
                 and e.files_deleted_at is null and (e.sales_end_at is null or e.sales_end_at > now()));
$$;

drop policy "events: published are public" on public.events;
create policy "events: published are public" on public.events
  for select to anon, authenticated
  using (state in ('published', 'closed') and files_deleted_at is null and (sales_end_at is null or sales_end_at > now()));

-- Every day at 04:00 (01:00 in Brasília), pg_cron calls expire-events, with the same Vault secrets as expire-shares
-- (project_url, cron_key).
select cron.schedule(
  'expire-events',
  '0 4 * * *',
  $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/expire-events',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_key')
    ),
    body := '{}'::jsonb
  );
  $cron$
);
