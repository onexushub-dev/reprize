-- A game can also be offered as the Modo Foco: Bola file only (Victor, 2026-12-05): 'both', 'original' or 'focus'.
-- The Studio sends only the files the choice needs (an 'original' game has no Modo Foco file, a 'focus' game no
-- original), so a clip is complete with: cover + the previews and files of its game's choice.
alter table public.event_games drop constraint event_games_formats_check;
alter table public.event_games add constraint event_games_formats_check check (formats in ('both', 'original', 'focus'));
