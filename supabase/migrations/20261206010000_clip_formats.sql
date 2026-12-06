-- What one clip is sold as, over its game's choice (Victor, 2026-12-06): null follows the game (event_games.formats);
-- 'both', 'original' or 'focus' sets it for that clip (a clip whose Modo Foco did not come out well is sold as the
-- original only, the others of the game keep both files).
alter table public.event_clips
  add column formats text,
  add constraint event_clips_formats_check check (formats is null or formats in ('both', 'original', 'focus'));
grant select (formats) on public.event_clips to anon, authenticated;
