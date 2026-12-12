# Event recordings in the app Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People open an event's recordings in the app from the event page, also right after installing, and choose
where to spend their free recording.

**Architecture:** The phone's shared link the Studio already imports stays alive while the event exists (database +
`studio` function). The site shows "Ver no app" per recording and helps the person come back after the install (Apple's
banner, "Abrir", the Play referrer). The app reads the Play referrer for a recording code and rewords the courtesy; it
ships by EAS Update, with no native change.

**Tech Stack:** Supabase (Postgres, Deno Edge Functions, `deno test`), Expo SDK 58 / React Native (Jest), Astro
(`node --test`), Swift/SwiftUI (Mac Studio).

**Spec:** `docs/superpowers/specs/2026-12-10-event-app-links-and-install-link-design.md` (branch
`docs/event-recordings-in-app`). Screens: https://claude.ai/artifact/QSrxa3w3UvY2vsumEka7g3.

**Where the work happens:**

| Repository | Base | Branch |
|---|---|---|
| `lance` (`/Users/marcus/Documents/lance`) | `docs/event-recordings-in-app` | `feat/event-recordings-in-app` |
| `reprize-lp` (`/Users/marcus/Documents/reprize-lp`) | `origin/main` (the local copy is on another branch) | `feat/event-app-links` |
| `reprize-studio` (`/Users/marcus/Documents/reprize-studio`) | `origin/main` (local is 12 commits behind) | `feat/event-app-links` |

Use a git worktree per repository (superpowers:using-git-worktrees). Never touch the user's untracked files.

## Global Constraints

- No native change in the app: no new package, no `app.json`/`app.config.js` change, `version` stays `1.1.3`.
- Copy in professional pt-BR; never "jogo" in new copy (use gravação, equipe, local); say "clipe", not "vídeo"; no
  "sai", "vira", "direto".
- Codes are never sent to analytics or logged.
- `anon` and `authenticated` never read `event_games.app_code` or `app_code_at`.
- A refused app code never stops a recording from being saved or published.
- The event page is cached at most 60 s (`s-maxage`).
- Every production step (migration, functions, site deploy, Studio build, EAS Update to `production`, store builds and
  submissions) waits for the user's explicit ok to that step. DEVL and the `testflight` channel are not production, but
  an EAS Update to `testflight` and any EAS build still need the user's ok (they cost and reach testers).
- `grep` in this shell is replaced by another program: use `/usr/bin/grep`.

## Review Focus

1. **The same code saved twice, or moved between recordings:** saving `appCode` on a second row must not leave the
   first row's share extended; the old code is released when a row's code changes. Test in Task 2.
2. **Event's sales end moves** (the team changes "Disponível por X dias" or publishes later): every row's share follows
   the new date. Test in Task 2 (`syncAppLinks` after `events.save` and `events.publish`).
3. **An old Android install receives the update** (installed weeks ago, referrer from a partner link): nothing opens.
   Test in Task 4 (install older than 24 h).
4. **A direct link tapped while a kept code waits:** the direct link opens, the kept code is dropped and never opens
   later. Test in Task 4.
5. **Page with app links but the RPC fails or is missing (database not migrated yet):** the event page renders as
   today, no button, no error. Test in Task 6.

---

## Part 1 — Database and `studio` function (`lance`)

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/20261212010000_event_app_links.sql`
- Create: `supabase/scripts/event_app_links_check.sql`

**Interfaces:**
- Produces:
  - `events.app_links boolean not null default false` (granted `select` to `anon, authenticated` like the other public
    event columns).
  - `event_games.app_code text`, `event_games.app_code_at timestamptz` — no grant.
  - `public.event_app_links(p_event uuid) returns table (game_id uuid, code text)` — security definer, `stable`,
    `search_path = ''`, execute to `anon, authenticated, service_role`. Rules: spec §3 (public event with `app_links`;
    row published, with a code, `joined_to is null`; share found by `token_hash = sha256(code)` is `active` with
    `expires_at > now()`; no report in `open`/`removed`).
  - `public.set_app_link_expiry(p_code text, p_until timestamptz) returns void` — security definer, execute to
    `service_role` only. Finds the share by `sha256(p_code)`; acts on that share and, when it is a group, every share
    with `group_id` = it. `p_until` not null: `expires_at = greatest(expires_at, p_until)` for `state = 'active'`.
    `p_until` null: `expires_at = least(expires_at, greatest(created_at + interval '24 hours', now()))`.

- [ ] **Step 1: Write the check script** `supabase/scripts/event_app_links_check.sql`: one transaction ending in
  `rollback`, inserting a test user, an event (published, `app_links`), a share with a known code's hash, a game with that
  code; then `do $$ ... assert ... $$` blocks for: `event_app_links` returns the row; it returns nothing with the switch
  off, the game unpublished, `joined_to` set, the share `off`, the share expired, and an `open` report;
  `set_app_link_expiry(code, now() + interval '30 days')` moves the share and a camera of a group; `set_app_link_expiry(
  code, null)` brings it back to `created_at + 24 hours`; `has_column_privilege('anon', 'public.event_games',
  'app_code', 'select')` is false.
- [ ] **Step 2: Run it on DEVL before the migration** — Run: `psql "$DEVL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/scripts/event_app_links_check.sql` (the DEVL
  connection string from the Supabase dashboard, kept outside the repository). Expected: FAIL (`column "app_links" does not exist`).
- [ ] **Step 3: Write the migration** with the interfaces above.
- [ ] **Step 4: Apply to DEVL and run the check** — Run: `npx supabase db push --linked` then the command of Step 2.
  Expected: no assertion error, `ROLLBACK`.
- [ ] **Step 5: Commit** — `git commit -m "feat(events): app links per recording, kept alive while the event exists"`

### Task 2: `studio` function

**Files:**
- Create: `supabase/functions/studio/appLinks.ts`, `supabase/functions/studio/appLinks_test.ts`
- Modify: `supabase/functions/studio/index.ts` (`eventSave` ~159, `eventPublish` ~204, `gameSave` ~230)

**Interfaces:**
- Consumes: Task 1's columns and `set_app_link_expiry`.
- Produces (in `appLinks.ts`, pure):
  - `appLinkUntil(event: { app_links: boolean; sales_end_at: string | null; files_deleted_at: string | null }, game: { published: boolean; app_code: string | null; app_code_at: string | null }): string | null`
    — null when the switch is off, the row is unpublished, it has no code, or the files are gone; else
    `sales_end_at + 7 days`, or `app_code_at + 37 days` when `sales_end_at` is null (ISO strings).
  - `appCodeProblem(share: { id: string; kind: string; state: string; expires_at: string; joined: boolean } | null, sourceShareId: string | null, groupHoldsSource: boolean, reported: boolean, now: number): string | null`
    — `'not_found'`, `'group_link'` (a group that is not `joined`), `'share_off'`, `'share_expired'`,
    `'share_removed'`, `'not_this_recording'` (neither `share.id === sourceShareId` nor a joined group holding it), or
    null.
- Produces (in `index.ts`): `syncAppLinks(eventId: string): Promise<void>` — reads the event and its rows with a code,
  calls `set_app_link_expiry(code, appLinkUntil(...))` for each.

- [ ] **Step 1: Write the failing tests** in `appLinks_test.ts` (`jsr:@std/assert@1`, like `_shared/joinedClips_test.ts`):
  - `appLinkUntil`: on sale → `sales_end_at + 7 days`; not on sale → `app_code_at + 37 days`; switch off, unpublished,
    no code, files deleted → null.
  - `appCodeProblem`: own recording → null; joined group holding it → null; plain group → `group_link`; joined group not
    holding it → `not_this_recording`; another recording → `not_this_recording`; off → `share_off`; `state = 'expired'`
    and `expires_at` in the past → `share_expired`; reported → `share_removed`; null share → `not_found`.
- [ ] **Step 2: Run** — `deno test supabase/functions/studio/appLinks_test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `appLinks.ts`.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Wire `index.ts`:**
  - `eventSave`: `appLinks` absent leaves it; a boolean sets `app_links`. After saving an existing event, `syncAppLinks`.
  - `eventPublish`: after both branches, `syncAppLinks`.
  - `gameSave`: `appCode` absent leaves it; `null` clears it (and `app_code_at`); a string must match `SHARE_CODE`
    (else `bad_app_code`), is looked up by hash like `sharesJoin` does, and checked with `appCodeProblem`. A problem is
    **not thrown**: the row saves without the code and the answer carries `appCodeError: <code>`. A changed or cleared
    code releases the old one (`set_app_link_expiry(old, null)`) before the new one is synced. After saving,
    `syncAppLinks(event_id)`.
  - `eventDelete`: before deleting, `set_app_link_expiry(code, null)` for every row with a code.
  - The answer of `games.save` is `{ game, appCodeError? }`; `game` never includes `app_code` (strip it, so the Studio
    sees only whether a code is set: `appLinked: boolean`).
- [ ] **Step 6: Verify on DEVL** — deploy `npx supabase functions deploy studio --project-ref <DEVL ref>`; with the DEVL
  team key, call `games.save` with a live code (answer has no `appCodeError`, `event_app_links` lists it), with a group
  code (`appCodeError: 'group_link'`, row saved), then the same row with a second live code (the first share's `expires_at`
  is back to `created_at + 24 h`, the second is extended), then `events.save` with `appLinks: false` (the second is back
  too).
- [ ] **Step 7: Commit** — `git commit -m "feat(studio): app codes on event recordings"`

## Part 2 — App (`lance/app`, EAS Update)

### Task 3: The share code in a Play referrer

**Files:**
- Create: `app/src/install/shareReferrer.ts`, `app/src/install/__tests__/shareReferrer.test.ts`

**Interfaces:**
- Produces:
  - `shareCodeFromReferrer(referrer: string | null | undefined): string | null` — the `share` parameter of a referrer
    (`share=<code>&utm_source=…`, possibly percent-encoded once or twice, like `codeFromReferrer` in
    `src/partner/code.ts`), valid only when it matches `/^[0-9A-Za-z]{22}$/`.
  - `readShareReferrer(deps?: { now?: () => number }): Promise<void>` — Android only; returns at once when
    `kv` has `install.shareReferrerChecked`. Reads `Application.getInstallationTimeAsync()`; an install older than 24 h
    is marked checked and left. Reads `Application.getInstallReferrerAsync()` with one retry after 3000 ms (the
    partner reader's rule); marks checked once the Play Store answered; up to 5 failed launches
    (`install.shareReferrerFailures`). A code goes to `kv` under `install.pendingShare`.
  - `takePendingShare(): string | null` (reads and deletes) and `dropPendingShare(): void`.
  - Tracks `share_install_link` with `source: 'install_referrer'` and `outcome: 'none' | 'invalid' | 'failed'` here;
    `'opened'` is tracked by Task 4.
- [ ] **Step 1: Write the failing tests:** `shareCodeFromReferrer` for `share=<22>`, encoded `share%3D<22>`, with
  `partner=ABC&share=<22>`, a 21-character code (null), none (null); `readShareReferrer` with mocked
  `expo-application` and `kv`: keeps the code; installed 25 h ago → nothing kept, marked checked; already checked →
  no read; `ERR_APPLICATION_INSTALL_REFERRER_UNAVAILABLE` → marked checked; another error → retried, failure counted.
- [ ] **Step 2: Run** — `cd app && npx jest src/install`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): read a recording code from the Play referrer"`

### Task 4: Open the kept recording

**Files:**
- Modify: `app/src/app/_layout.tsx` (next to `void startPartner()`, line ~55), `app/src/app/v/[code].tsx`
- Test: `app/src/app/__tests__/linkStack.test.tsx` (add cases)

**Interfaces:**
- Consumes: Task 3.
- Behaviour: at start, `await readShareReferrer()`; then, if `Linking.getInitialURL()` is null and
  `takePendingShare()` gives a code, `router.push('/v/' + code)` and track `share_install_link` `outcome: 'opened'`.
  `SharedLink` in `v/[code].tsx` calls `dropPendingShare()` on mount, so a direct link wins. On a `/v/` failure of kind
  `error` (offline), the code is put back (`install.pendingShare`) so the next start tries again.
- [ ] **Step 1: Write the failing tests:** a kept code and no initial URL opens `/v/<code>` with the onboarding under it;
  an initial URL present → the kept code is dropped and not opened; offline failure → the code is still kept.
- [ ] **Step 2: Run** — `npx jest src/app/__tests__/linkStack.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same and `npx jest` (whole suite) and `npx tsc --noEmit`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): open a recording kept from the install"`

### Task 5: The courtesy as a choice

**Files:**
- Modify: `app/src/i18n/locales/pt-BR.ts` and `en.ts` (`courtesy`), `app/src/components/CourtesySheet.tsx:221`
- Test: `app/src/components/__tests__/CourtesySheet.test.tsx` (create)

**Interfaces:** copy only; `CourtesyChoice` unchanged ("Guardar para outra" is `'cancel'`).

| key | pt-BR | en |
|---|---|---|
| `courtesy.title` | Usar sua gravação grátis nesta? | Use your free recording on this one? |
| `courtesy.body` | Você salva e envia todos os clipes desta gravação, com os recursos do PRO. | You save and send every clip of this recording, with the PRO features. |
| `courtesy.oncePerAccount` | Vale uma vez por conta: você escolhe em qual. | Once per account: you choose which. |
| `courtesy.use` | Usar nesta gravação | Use on this recording |
| `courtesy.keep` (new) | Guardar para outra | Save it for another |

`courtesy.keep` replaces `courtesy.notNow` only on the `offer` step; other steps keep "Agora não".
- [ ] **Step 1: Write the failing test:** the `offer` step shows the new title, "Usar nesta gravação" and "Guardar para
  outra"; tapping "Guardar para outra" calls `onChoose('cancel')`; the `exhausted` step still shows "Agora não".
- [ ] **Step 2: Run** — `npx jest src/components/__tests__/CourtesySheet.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `npx jest src/components/__tests__/useCourtesyGate.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): the courtesy as a choice"`

## Part 3 — Site (`reprize-lp`)

### Task 6: App links in the gallery data

**Files:**
- Modify: `src/data/events.ts` (`GalleryGame` ~79, `loadGallery` ~163)
- Create: `src/data/app-links.ts`, `src/data/app-links.test.ts`

**Interfaces:**
- Produces:
  - `GalleryGame.app_code?: string` (only for rows with a live link).
  - `loadAppLinks(eventId: string): Promise<Map<string, string>>` — `POST ${rest}/rpc/event_app_links` with
    `{ p_event }`, like `rpc/search_event_clips`; any failure → empty map.
  - `withAppLinks(games: GalleryGame[], links: Map<string, string>): GalleryGame[]` (pure) — sets `app_code`.
  - `appLinkHref(code: string, pageHost: string): string` (pure) — `https://www.reprizeapp.com/v/<code>` when the page
    host is `reprizeapp.com`, else `https://reprizeapp.com/v/<code>`.
  - `loadGallery` keeps a row with no clips when it has `app_code`; `Gallery.games` keeps the order; the cart, prices and
    clip counts read only rows with clips (unchanged code paths filter on `clips.length`).
  - Event page `Cache-Control` stays `s-maxage=30`.
- [ ] **Step 1: Write the failing tests** (`node:test`): `appLinkHref` both hosts; `withAppLinks` sets codes and leaves
  others undefined; `loadAppLinks` with a `fetch` that rejects, answers 404, or answers rows → map or empty.
- [ ] **Step 2: Run** — `pnpm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(events): app links per recording"`

### Task 7: Event page

**Files:**
- Modify: `src/components/event-page.astro`

**Interfaces:** consumes Task 6. Copy (exact):
- Band at the top of the gallery when any row has `app_code`: title "Todas as gravações também estão no app", line
  "Assista de graça e escolha uma para salvar sem pagar."
- Per row with `app_code`: button "Ver no app" → `appLinkHref(code, Astro.url.host)`, plain `<a>`.
- Row with a code and no clips: its scoreboard, the button, and "Os clipes à venda aparecem aqui em breve."
- "Comprar jogo" → "Comprar clipes".
- [ ] **Step 1: Implement** with the existing `.board` scoreboard and the amber button style of the page.
- [ ] **Step 2: Verify** — `pnpm astro check && pnpm build`; `pnpm dev` against DEVL with the test event of Task 11:
  band shown; button `href` on the other host; a row without clips shows and is not in the cart; with the switch off,
  the page is as today (compare with `origin/main`).
- [ ] **Step 3: Commit** — `git commit -m "feat(events): Ver no app on the event page"`

### Task 8: Link page

**Files:**
- Modify: `src/components/share-link-page.astro`, `src/layouts/base-layout.astro` (new optional prop
  `appArgument?: string`), `src/data/stores.ts`
- Create: `src/data/stores.test.ts`

**Interfaces:**
- `playStoreUrlFor(code: string): string` in `stores.ts` — `PLAY_STORE_URL` plus
  `&referrer=` + `encodeURIComponent('share=' + code)`.
- `base-layout.astro` renders `<meta name="apple-itunes-app" content="app-id=6833159162, app-argument=<appArgument>">`
  when `appArgument` is set.
- Link page, for an active recording: `appArgument` = `https://reprizeapp.com/v/<code>`; the Play button uses
  `playStoreUrlFor(code)`; copy "Assista no app", "Todos os clipes, com som e Modo Foco", "Sua 1ª gravação salva é
  grátis", "Você escolhe qual"; a secondary "Já tenho o app · Abrir" linking to `appLinkHref(code, Astro.url.host)`;
  under the stores "Depois de instalar, volte a esta página e toque em Abrir."
- [ ] **Step 1: Write the failing test** for `playStoreUrlFor` (the referrer is `share%3D<code>`, the store URL is
  kept).
- [ ] **Step 2: Run** — `pnpm test`. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — PASS, then
  `pnpm astro check && pnpm build`.
- [ ] **Step 5: Verify** in `pnpm dev`: the meta tag in the page source of `/v/<code>`; none on other pages.
- [ ] **Step 6: Commit** — `git commit -m "feat(share): come back to the recording after the install"`

## Part 4 — Studio (`reprize-studio`)

### Task 9: The event switch and the app code

**Files:**
- Modify: `Sources/ReprizeStudio/Gallery.swift` (`GEvent` ~20, `GGame` ~85, `EventDraft` ~301 and `args` ~382,
  `putOne` ~1010, `putPublished` ~1575), the event form view (find with `/usr/bin/grep -n athletePack Sources/ReprizeStudio/*.swift`)

**Interfaces:**
- Consumes: Task 2 (`appLinks`, `appCode`, `appCodeError`, `appLinked`).
- `GEvent.appLinks: Bool?`, `EventDraft.appLinks: Bool` (sent as `appLinks`), `GGame.appLinked: Bool?`.
- Form: a toggle "Liberar gravações no app" with the note "Quem abrir a página do evento pode ver no app todos os clipes
  da gravação, inclusive os que não estão à venda."
- `putOne` and `putPublished` send `appCode: rec.code` when `joinedTo == nil` and the row is being published;
  `appCode: NSNull()` when unpublishing; camera B rows send nothing.
- `appCodeError == "group_link"` → the recording's status shows "Este link tem várias gravações. Para liberar no app,
  compartilhe um link por gravação."; other errors → "O link desta gravação não abre mais. Ela continua no site, sem o
  botão do app."
- [ ] **Step 1: Implement.**
- [ ] **Step 2: Verify** — `swift build` passes; against DEVL: turn the switch on, publish a recording imported less than
  24 h ago → the site's DEVL page shows "Ver no app"; unpublish → the button goes; a plain group link shows the
  `group_link` message and the recording still publishes.
- [ ] **Step 3: Commit** — `git commit -m "feat: liberar gravações no app"`

### Task 10: Event QR code

**Files:**
- Modify: the event form view (Task 9)
- Create: `Sources/ReprizeStudio/QRCode.swift`

**Interfaces:** `func qrImage(_ text: String, size: CGFloat) -> NSImage?` (CoreImage `CIQRCodeGenerator`, correction
"M", scaled without smoothing). In the form: the QR of `https://reprizeapp.com/eventos/<slug>`, "Copiar imagem"
(pasteboard PNG) and "Salvar imagem…" (`NSSavePanel`, `<slug>-qr.png`).
- [ ] **Step 1: Implement.** **Step 2: Verify** — `swift build`; the saved PNG scans with the iPhone camera and opens
  the event page. **Step 3: Commit** — `git commit -m "feat: QR code do evento"`

## Part 5 — Release

### Task 11: End to end on DEVL

- [ ] Event on DEVL with the switch on, two recordings (one own link, one joined pair) and one plain group link.
- [ ] Site on `pnpm dev` against DEVL: band, buttons, a row without clips, the group link without a button.
- [ ] iPhone with the dev build pointing to DEVL: "Ver no app" opens the recording; the courtesy shows the new copy.
- [ ] Wait past 24 h from the share's creation (or set `created_at` back on DEVL): the link still opens and downloads.
- [ ] **R2 lifecycle rule (user, in Cloudflare):** the shares bucket deletes objects 2 days after upload
  (`2026-11-19-sharing-production-setup.md` §2.2). Change it on DEVL to longer than the longest possible extension
  (`MAX_SALES_DAYS` 365 + 7 days; e.g. 400 days), then check a real file older than 48 h on a kept-alive share: it
  still downloads.
- [ ] An extended share opened from the app downloads and streams a clip, and again after 8 days (presigned URLs are
  capped at 6 days and must be fresh).
- [ ] A phone that received the link earlier taps "Ver no app" more than 24 h later: the recording works (saved expiry
  renewed, no "expired").
- [ ] Vercel Analytics shows no share codes: `/v/<code>` pageviews appear as `/v/[code]`.

### Task 12: Production, one ok per step

Ask the user before each line; report what changed and why after each.

- [ ] **R2 lifecycle rule on PROD (user, in Cloudflare):** change the shares bucket's 2-day rule to longer than the
  longest possible extension (above 372 days) BEFORE turning the switch on for a real event.

- [ ] Migration and `studio` function on PROD (`npx supabase db push`, `functions deploy studio`), then the Task 1 check
  script on PROD.
- [ ] Site: merge `feat/event-app-links`, Vercel production deploy.
- [ ] Studio: build and install the new Mac app; turn the switch on for one test event.
- [ ] **EAS Update to `testflight`:** `npx eas-cli@latest update --channel testflight --environment production --message "Gravações de evento no app"`.
  iPhone: TestFlight build 23, open the app twice, check the courtesy copy and "Abrir" from Safari.
- [ ] **Android test build:** `eas build --profile testflight --platform android`, then submit to the Play internal
  test (production stays on 29). Install from a `/v/` page's Play button with the referrer: the recording opens.
- [ ] **EAS Update to `production`** for 1.1.3 with the same message; watch adoption and crashes
  (expo:eas-update-insights) for a day.
- [ ] Update the memory note and the spec's status.
