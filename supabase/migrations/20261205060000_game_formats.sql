-- Which files of a game's clips the site offers (Victor, 2026-12-05): 'both' (the original and the Modo Foco: Bola
-- version, the default) or 'original' (only the original; for games where following the ball does not work, such as a
-- three-point contest with many balls on court). The site then shows only the original preview and an order gets only
-- the original file. A game's other cameras (joined_to) follow the game's choice.
alter table public.event_games
  add column formats text not null default 'both',
  add constraint event_games_formats_check check (formats in ('both', 'original'));
grant select (formats) on public.event_games to anon, authenticated;
