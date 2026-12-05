# Joining two cameras' recordings of one game — design

Date: 2026-12-05. Author: Claude with Victor. Status: approved by Victor (2026-12-05) and implemented (migration 20261205020000_join_cameras.sql, studio shares.join, open-share joined, Studio, site).

## 1. Why

The championship is covered with two phones on the same game (camera positions A and B). Each phone makes its own
recording and its own share link. The team wants, for each game:

- **one link** for the athletes, that opens in today's app (no new build before the championship);
- **one game on the event site**, with every clip of both cameras, in the order the plays happened.

## 2. Decisions (Victor, 2026-12-05)

1. The app does not change. The joined link is a group in the database, but `open-share` answers the app as **one
   recording** with every camera's clips, interleaved by play time (Victor, 2026-12-05, revising the first idea of
   showing 2 recordings). The Studio asks with `cameras: true` and still gets the cameras one by one.
2. The Studio joins links it is given: 2 or more ordinary links (one per phone), pasted together in the import box,
   separated by commas or lines. The Studio asks for confirmation, then makes the new link.
3. A group link that comes from one phone (already supported) keeps importing exactly as today. A group link pasted
   with others for a join is refused for the join and imported the normal way.
4. In the Studio a joined game shows as **one recording** (one card, one list of clips), while each camera stays its own
   recording underneath (revised 2026-12-05; first it was two recordings side by side). On the site it is **one game**.
5. On the site the clips of both cameras are **interleaved by the time of the play**.

## 3. Approaches considered

- **One recording in the Studio** (a single item with both cameras' clips). Rejected: the Studio is built on one
  recording = one link = one clip numbering (editing, Modo Foco, cache, link updates, publishing); too much to change
  before the championship, for a difference only the Studio sees.
- **Two recordings, one game on the site** (chosen). Every Studio flow keeps working per recording; only the join, the
  pairing of their games and the site's merging are new.

## 4. Design

### 4.1 Database (migration)

- `shares.joined boolean not null default false`: on a group made by joining phones' links.
- `event_games.joined_to uuid references event_games(id) on delete cascade`: camera B's game points at camera A's.
  A game with `joined_to` is never shown on its own: its clips are shown in the game it points at.
- `event_clips.taken_at timestamptz`: when the play happened (the phone's `edit.createdAt` of the clip). Null for
  clips published before this.
- `search_event_clips`: a game hit also finds the clips of the games joined to it.

### 4.2 Server (`studio` function)

New action `shares.join { codes: [code, …] } → { code }` (2 to 10 codes):

- each code must be an active, standalone recording link (not a group, not off, expired or removed);
- makes a new group share with a new code (`kind = 'group'`, `joined = true`), owner = the first link's owner,
  `recording_count`, `clip_count` and `total_bytes` summed, `expires_at` = the earliest of the links (a recording's
  files are cleaned at its own expiry);
- the recordings join it in the order given (`group_id`, `group_position`) and lose their own code, as every
  recording in a group does today (`shares_code_check`). **The old links A and B stop opening; only the new link works.**

`open-share`, for a joined group:

- without `cameras: true` (the app): answers `kind: 'recording'`, `shareId` = the group's id, the first camera's title
  and sport, every camera's clips. Positions come from the play time (`_shared/joinedClips.ts`: seconds since
  2026-01-01 × 10 + camera index; clips without a time go last), so they are unique, stable while a phone is still
  uploading, and the app's cache (`recv/<shareId>/<position>`) and its sort by position both work unchanged.
  `edit.number` is renumbered 1…N in that order.
- with `cameras: true` (the Studio): today's group answer plus `joined: true`.

`share-page` (the link's web page) also shows a joined group as one recording.

### 4.3 Studio

- **Import box:** finds every code in the text. One code: today's flow. Two or more: a sheet "Unir N gravações em um
  link?" listing each recording (title, clips, from), with Unir / Cancelar. Unir calls `shares.join`, then imports the
  new link (the existing group import), and keeps the cameras paired.
- **Pairing:** recordings imported from a joined group are paired (camera A = position 1, B = 2…).
- **One recording on screen** (Victor, 2026-12-05, after the first test): the queue, the championship and the game show a
  joined game as one card ("Câmeras A + B", clips and progress summed) and one list of clips in the order of the plays,
  each with a small A / B tag. Every action (edit, Modo Foco, redo, delete, pause, "Atualizar gravação compartilhada",
  publish, move) is sent to the camera recording(s) it touches: underneath, each camera stays its own recording
  (`Cameras.swift`: `ClipKey`, `timeline`, `merged`).
- **Into a championship:** putting camera A in an event puts every camera of the pair in it. Camera A's game is the
  game; the others get games with `joined_to` = A's, and copy its name, phase, court and teams whenever A's are saved.
- **Publishing:** Publicar on any camera publishes the whole pair; each clip goes up with `taken_at`.
- **Moving or removing** camera A from the event takes the pair along.

### 4.4 Site (reprize-lp)

- `events.ts` folds every game with `joined_to` into the game it points at: its clips join that game's, ordered by
  `taken_at` (clips without it keep their place after the timed ones), then numbered 1…N. The joined game is not listed.
- The scoreboard, the clip count, "Jogo inteiro", the search and the viewer's "Clipe n de N" all see one game.

## 5. Left to the builder

- Wording of the confirmation sheet and the camera tags.
- What the Studio shows if one link of a pair fails to open (expired): the join is refused before anything changes.
