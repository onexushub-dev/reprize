# Event recordings in the app — design

Date: 2026-12-10, rewritten 2026-12-11. Author: Claude with Marcus. Status: **waiting for review**. Nothing implemented.

Repositories: `lance` (app, database, functions), `reprize-studio` (Mac app), `reprize-lp` (site).
Flow and screens: https://claude.ai/artifact/QSrxa3w3UvY2vsumEka7g3 ("Do evento ao app").

## 1. Why

A person at an event (the athlete, or family) cannot see the event's recordings in the app today, so they never reach the
free recording the app gives (the courtesy). The aim is to bring people to the app with that free recording, without
the app being a worse experience than the site, and without manual steps for the event team in the Studio.

Success: scan the event's fixed QR code, find the recording, tap "Ver no app", install if needed, and see all its clips
in the app, with Modo Foco and editing as in any received recording.

## 2. Decisions

| Question | Decision |
|---|---|
| Which events offer their recordings in the app | A switch per event in the Studio, **"Liberar gravações no app"**, off by default. |
| How long the app button lasts | While the event's files exist: until `sales_end_at + 7 days` (the day its files are deleted). |
| Where the app's clips come from | The **phone's shared link** (`/v/<code>`) the Studio imported, kept alive while the event exists. The app works as today: Modo Foco, editing, 4K. |
| The app opened from its icon | Always the usual home. No new screen at start. |
| iPhone after the install | The person goes back to the page in Safari and taps "Abrir no app" (or "Abrir" in Apple's banner). No clipboard. |
| Android after the install | The Play Store carries the code; the recording opens by itself at the first open. |
| The courtesy | A choice: when saving, "Usar nesta gravação" or "Guardar para outra". |
| Words | Neutral to the sport and the format: **gravação**, **equipe**, **local**. Never "jogo" in new copy. |
| Native changes | None. The app part goes out by EAS Update to 1.1.3. |

Out of scope: an automatic return on the iPhone (needs a native change, a future 1.1.4), an event list inside the app,
paid attribution tools, changes to reports (a report still takes the link down at once).

## 3. Database (one migration)

- `events.app_links boolean not null default false`.
- `event_games.app_code text`: the code of the recording's link, and `event_games.app_code_at timestamptz`, when it was
  saved. **No grant** to `anon` or `authenticated` on either.
- `event_app_links(p_event uuid)`, security definer, granted to `anon`, `authenticated` and `service_role`. It answers
  `game_id, code` only when all of these hold:
  - the event is public (`event_is_public`) and has `app_links`;
  - the row has a code and is not another camera of a recording (`joined_to is null`);
  - the share with that code's SHA-256 is `active` and not expired;
  - the share has no report in `open` or `removed`.
- **Keeping the link alive.** While a row is published, has a code, and its event has `app_links`, the share's
  `expires_at` is at least the event's file deletion date (`sales_end_at + 7 days`; an event not on sale: 37 days after
  the code is saved). For a joined group, the group and each camera's share. The `expire-shares` job already deletes by
  `expires_at`, so nothing else changes there.
- **Letting it go.** When the code is cleared, the row is unpublished, or the switch is turned off, the share goes back
  to `greatest(created_at + 24 hours, now())`: it expires at the next run, as any other link would have.

The check in `event_app_links` runs on each read, so a link that is reported, turned off or replaced by a join leaves the
page without any job. The event page is not cached for more than a minute (today: 30 s).

## 4. `studio` function

- `events.save` accepts `appLinks` (absent leaves it). Turning it on or off applies §3 to every row of the event.
- `games.save` accepts `appCode`: absent leaves it, `null` clears it. A code is saved only when its share is:
  - the row's own recording (`share.id = source_share_id`), or
  - a joined group (`joined = true`) that holds that recording.
- A group link with several recordings is refused with `group_link` (409): its button would open all of them. An
  expired, off or reported link is refused with the codes `shares.join` already uses.

## 5. Studio (Mac)

The local copy is 12 commits behind `origin/main`: work starts from `origin/main`.

- Event settings: the switch **"Liberar gravações no app"**, with the note "Quem abrir a página do evento pode ver no app
  todos os clipes da gravação, inclusive os que não estão à venda."
- Publishing a recording to an event sends its code (camera A's, for joined cameras). The team does nothing else.
- A refused code never stops publishing. For `group_link`: "Este link tem várias gravações. Para liberar no app,
  compartilhe um link por gravação."
- Unpublishing clears the code; publishing again sends it.
- The event's QR code (`https://reprizeapp.com/eventos/<slug>`), to copy or save as a picture.

Because the link must still be active when the code is saved, the Studio sends it in the first 24 hours after the phone
shared it, which is when the team imports it today.

## 6. Site (`reprize-lp`)

### 6.1 Event page

- `loadGallery` also calls `event_app_links`. If the call fails, the page works as today, without app buttons.
- **One band at the top** when at least one recording has a link: "Todas as gravações também estão no app" and
  "Assista de graça e escolha uma para salvar sem pagar." The free recording is never promised on a single card.
- **Each recording with a link:** a "Ver no app" button, the same on every card. A recording with a link but no
  published clip shows its scoreboard, the button and "Os clipes à venda aparecem aqui em breve"; it stays out of the
  cart, the prices and the clip counts.
- The button goes to `/v/<code>` on the **other host** (`www.` ↔ bare), because iOS does not open the app from a link to
  the page's own domain. A plain link, never a script redirect.
- "Comprar jogo" becomes "Comprar clipes".
- Codes never go to analytics. Pages with app links stay out of search engines unless `indexable`.

### 6.2 Link page (`/v/<code>`)

- New copy for a recording without the app: "Assista no app" with "Todos os clipes, com som e Modo Foco", "Sua 1ª
  gravação salva é grátis" and "Você escolhe qual".
- **"Já tenho o app · Abrir"**: a plain link to the same page on the other host, which opens the app.
- Under the store buttons: "Depois de instalar, volte a esta página e toque em Abrir."
- **Apple's banner:** `<meta name="apple-itunes-app" content="app-id=6833159162, app-argument=https://reprizeapp.com/v/<code>">`.
  Once the app is installed, the banner shows "Abrir" and hands the link to the app.
- **Android:** the Google Play button carries `referrer=share%3D<code>` (URL-encoded).

## 7. App (EAS Update, no native change)

### 7.1 Android: the code from the install

- **The first open after an install runs the code the store build carries** (1.1.3's), and the update arrives for a
  later open. So the `share=` reader cannot rely on the partner reader's "already read" mark, which the old code sets
  at the first open. It is its own reader (`src/install/shareReferrer.ts`) with its own mark
  (`install.shareReferrerChecked`), and acts only on an install less than 24 hours old
  (`Application.getInstallationTimeAsync`), so an update reaching an old install never opens anything.
- With 1.1.3 from the stores, the recording opens at the **second** open after the install (the first downloads the
  update). The next store build, which carries this code, opens it at the first.
- A valid `share=` code is kept until it opens, then goes to the existing `/v/<code>` route, which builds the stack
  with the onboarding under the recording. Offline: the route's "Tentar de novo", and the code is kept.
- A link tapped directly always wins over a kept code, and drops it.
- The partner reader (`src/partner/index.ts`) stays as it is.

### 7.2 The courtesy as a choice

The courtesy sheet (`src/components/CourtesySheet.tsx`) keeps its logic and changes its words when the courtesy is still
free:

- Title: "Usar sua gravação grátis nesta?"
- Lines: "Salvar e enviar os %{count} clipes", "4K/Full HD, com som e Modo Foco", "Vale uma vez por conta: você escolhe
  em qual."
- Buttons: **"Usar nesta gravação"** and **"Guardar para outra"** (today "Agora não").

English: "Use your free recording on this one?", "Use on this recording", "Save it for another".

### 7.3 Nothing else

No start screen, no event list, no card on Gravações. Opened from its icon the app goes to the usual home; an event
recording already opened stays in Gravações, marked as received.

### 7.4 Analytics

`share_install_link` with `source: 'install_referrer'` and `outcome` (`opened`, `none`, `invalid`, `failed`). The
existing link events already count opens from the site. Never the code.

## 8. Release

Each production step waits for its own ok.

1. Migration and `studio` function. No visible effect while no event has the switch on.
2. Site. Works with the app in the stores today, including the return through Safari on the iPhone.
3. Studio. Turn the switch on for one test event.
4. App: EAS Update on the `testflight` channel, then on `production` for 1.1.3 (it arrives within two opens of the
   app). Before the update, Android installs from the site still work: the person taps the link again.
   - iPhone test: TestFlight build 23 (1.1.3, channel `testflight`) already exists.
   - Android test: there is no build on the `testflight` channel. One build with the `testflight` profile goes to the
     Play internal test (production keeps 29). It is also the only way to test the Play referrer for real.

## 9. Tests

- **Database and function:** own recording, joined group, plain group, expired, off, reported, switch off, draft event,
  second camera; the share's `expires_at` moves on publish and on the switch, and goes back on unpublish, on clearing the
  code and on turning the switch off; `anon` cannot read `app_code`.
- **Site:** a recording with only a link, only clips, or both; the cart ignores those without clips; the other host in
  the button; the banner meta with the code; the referrer in the Play link; the page when `event_app_links` fails.
- **App:** `share=` and `partner=` in a referrer, alone and together; read once; the kept code after a failure; a direct
  link over a kept code; the courtesy sheet's new words and both buttons.
- **On devices, before production:**
  - Android: install through the Play internal test from a link with a referrer; the recording opens by itself.
  - iPhone: from Safari and from Instagram's browser, install from the store, go back, tap "Abrir" in the banner and
    on the page.
  - Both, with the app installed: "Ver no app" opens the app; opened from its icon, the app shows the usual home.
  - A link kept alive past 24 hours still opens and downloads (no R2 rule deletes it earlier).

## 10. Risks

- **Free clips beside paid ones:** the courtesy saves a whole recording whose clips the site sells. The switch per event
  allows trying it at one event and comparing sales.
- **More than the site shows:** the app holds every clip of the phone's recording, including those left out of the
  site, unless the team uses "Atualizar gravação compartilhada" in the Studio. The Studio's note says so.
- **Storage:** the phone's files stay in R2 until the event's sales end + 7 days instead of 1 day. Sales can be set up
  to `MAX_SALES_DAYS` (365, `studio/index.ts`), so up to 372 days, beside the event's own copies.
- **R2 lifecycle rule:** the shares bucket deletes objects 2 days after upload (production-setup plan §2.2, cited in
  `expire-shares/index.ts`). It must be changed on DEVL and PROD (by the user, in Cloudflare) to longer than the longest
  possible extension (above 372 days, e.g. 400) before the switch is turned on for a real event; otherwise the
  files vanish at 2 days while the link says active.
- **Presigned URLs:** R2 refuses presigned URLs over 7 days. `open-share` signs for at most 6 days
  (`_shared/presignWindow.ts`); the app asks for fresh addresses each time it looks at a recording.
- **iPhone return:** a person who closes Safari before going back has to scan the QR code again. Measure how many open
  from the site before deciding on the native return in 1.1.4.
