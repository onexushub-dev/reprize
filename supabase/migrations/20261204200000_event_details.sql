-- Reprize Studio, 2026-12-04: an event says more about itself. "Campeonatos" became "Eventos" in the Studio and on the
-- site (reprizeapp.com/eventos/<slug>); the tables keep their names.
-- * description: free text shown on the event's page.
-- * organizer: who runs it and where to find them, all optional:
--   {"name", "instagram", "whatsapp", "facebook", "site", "tiktok", "youtube", "email"} (strings; the Studio checks them).

alter table public.events
  add column description text check (char_length(description) <= 2000),
  add column organizer jsonb not null default '{}'::jsonb check (jsonb_typeof(organizer) = 'object');

-- The site reads them for published events, like the rest of the event.
grant select (description, organizer) on public.events to anon, authenticated;
