# Buying event clips on the site (Stripe) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An athlete pays for event clips with Pix or card inside the event page and downloads them there as soon as the payment is confirmed.

**Architecture:** Three Supabase Edge Functions in this repository (`event-checkout`, `stripe-webhook`, `order`), each a thin `index.ts` over a pure, tested module. The site (`reprize-lp`) forwards calls through two API routes, opens Stripe Embedded Checkout in a panel on the event page, polls the order and shows the downloads; `/orders/<code>` shows the same order from the Stripe receipt.

**Tech Stack:** Deno 2 Edge Functions, `npm:stripe@23.2.0`, `@supabase/supabase-js@2`, R2 via `aws4fetch` (existing `_shared/r2.ts`); Astro 7 + TypeScript on Vercel, `@stripe/stripe-js`, `node --test` (Node 24 strips types).

**Spec:** `docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md` (this repository).

**Repositories:**
- Backend: `/Users/marcus/Documents/lance-event-checkout` (worktree of `onexushub-dev/reprize`, branch `feat/event-checkout`). Paths below without a prefix are here.
- Site: `/Users/marcus/Documents/reprize-lp`. Create branch `feat/event-checkout` from `main` before Task 2. Paths prefixed `lp:` are there.

## Global Constraints

- Code, file names, comments, commits and URL paths in English; visible copy in Portuguese (pt-BR). Site file names in kebab-case. The order page path is `/orders/<code>` (never a Portuguese slug).
- Money is integer cents. v1 sells events with `currency = 'brl'` only.
- Payment methods: `allowed_payment_method_types: ['card', 'pix']` (Pix must also be on in the Stripe Dashboard). Stripe Embedded Checkout: `ui_mode: 'embedded_page'`, `redirect_on_completion: 'never'`.
- Session and Pix expire 30 minutes after creation (`expires_at`, `payment_method_options.pix.expires_after_seconds: 1800`).
- Order code: 22 characters `[0-9A-Za-z]` (`CODE` in `_shared/shares.ts`); only its SHA-256 is stored, in `orders.code_hash` (bytea, written as `\x<hex>`). The code is never logged.
- Downloads: signed GET URLs of 15 minutes (900 s), from the private bucket (`R2_BUCKET`), for 7 days after payment (`download_until = paid_at + 7 days`).
- A cart holds 1 to 200 distinct clips.
- The receipt carries `https://reprizeapp.com/orders/<code>` (base from `SITE_URL`, default `https://reprizeapp.com`).
- Functions keep the existing style: `json()` from `_shared/r2.ts`, `{ error: code }` with a 4xx/5xx status, `verify_jwt = false` in `supabase/config.toml`.
- Tests: Deno tests use `node:assert/strict` like `_shared/shareBody_test.ts` and run with `deno test supabase/functions/<dir>/`.

## Review Focus

- **The same clip twice in a request** (double tap, stale storage): it is counted once, never charged twice. Test in Task 3.
- **A webhook for an order this project does not know** (a test event, the other environment's session, a session from the Dashboard): answer 200 and change nothing, never 500 (Stripe would retry for days). Test in Task 4.
- **Events out of order**: `checkout.session.completed` (unpaid) arriving after `async_payment_succeeded` must not take a paid order back or overwrite its data. Test in Task 4.
- **A partial refund** (support gives back one clip): the order stays paid and downloadable; only a full refund (`amount_refunded === amount`) turns it `refunded`. Test in Task 4.
- **A malformed code in the address** (`/orders/abc`, a code with `/` or spaces): `not_found` without querying the database or signing anything. Test in Task 5.

---

### Task 1: Shared pricing module and parity cases (backend)

**Files:**
- Create: `supabase/functions/_shared/pricing.ts` (a copy of `lp:src/data/pricing.ts` without `money`)
- Create: `supabase/functions/_shared/pricing_cases.json`
- Test: `supabase/functions/_shared/pricing_test.ts`

**Interfaces:**
- Produces: `type Tier = { min: number; pct: number }`, `type Prices = { clipCents: number; gameCents: number | null; tiers: Tier[] }`, `type PricedGame = { id: string; clips: string[]; gameCents?: number | null }`, `type Quote = { totalCents; fullCents; wholeGames: string[]; looseClips: string[]; tier: Tier | null }`, `bestTier(count, tiers)`, `quote(picked: Iterable<string>, games: PricedGame[], prices: Prices): Quote` — identical behavior to the site's.
- Produces: `pricing_cases.json`: `[{ "name": string, "picked": string[], "games": PricedGame[], "prices": Prices, "totalCents": number, "wholeGames": string[] }]`.

- [ ] **Step 1: Write `pricing_cases.json`** with at least these cases (`clipCents` 1000 unless said):
  - `one clip` → 1000;
  - `three clips, tier 3/20` → 2400;
  - `six clips, tiers 3/20 and 6/30` → 4200;
  - `whole game cheaper` (game g1 of 4 clips, `gameCents` 3000, no tiers, all 4 picked) → 3000, `wholeGames: ["g1"]`;
  - `whole game dearer than tiered clips` (g1 of 4 clips, `gameCents` 3500, tier 3/20, all 4 picked) → 3200, `wholeGames: []`;
  - `game own price over event price` (event `gameCents` 5000, g1 `gameCents` 2000, all 3 of its clips picked) → 2000;
  - `game incomplete` (3 of 4 clips of g1 picked, `gameCents` 1500) → 3000, `wholeGames: []`;
  - `rounding` (`clipCents` 990, 3 clips, tier 3/10) → 2673.
- [ ] **Step 2: Write `pricing_test.ts`**: for each case, `quote(case.picked, case.games, case.prices)` has `totalCents === case.totalCents` and `wholeGames` sorted equal to `case.wholeGames` sorted.
- [ ] **Step 3: Run** `deno test supabase/functions/_shared/pricing_test.ts` — expect FAIL (module missing).
- [ ] **Step 4: Create `pricing.ts`** by copying `lp:src/data/pricing.ts` (types, `bestTier`, `looseCost`, `quote`), dropping `money`. Header comment: the site's copy must stay identical; both run `pricing_cases.json`.
- [ ] **Step 5: Run** the test — expect PASS. If a case's expected value is wrong by hand arithmetic, fix the case, not the module (the module is the site's, already live).
- [ ] **Step 6: Commit** `feat(events): shared cart pricing with parity cases`.

### Task 2: Site runs the same pricing cases (site)

**Files:**
- Create: `lp:src/data/pricing-cases.json` (copy of `pricing_cases.json`)
- Test: `lp:src/data/pricing.test.ts`
- Modify: `lp:package.json` (script `"test": "node --test src/**/*.test.ts"`)

**Interfaces:**
- Consumes: `quote` from `lp:src/data/pricing.ts` (import as `./pricing.ts`).

- [ ] **Step 1:** `git switch -c feat/event-checkout` in `reprize-lp`.
- [ ] **Step 2: Write `pricing.test.ts`** with `node:test` and `node:assert/strict`, the same assertions as Task 1 Step 2, reading `pricing-cases.json` (`import cases from './pricing-cases.json' with { type: 'json' }`).
- [ ] **Step 3: Run** `pnpm test` — expect PASS (the site's module is the reference). If the import of `./pricing.ts` fails type-checking in `pnpm check`, enable `allowImportingTsExtensions` only if it is not already on in `tsconfig.json`.
- [ ] **Step 4: Run** `pnpm check` — expect no new errors.
- [ ] **Step 5: Commit** `test(events): pricing parity cases shared with the checkout`.

### Task 3: `event-checkout` function

**Files:**
- Create: `supabase/functions/event-checkout/checkout.ts` (pure)
- Create: `supabase/functions/event-checkout/index.ts` (IO)
- Test: `supabase/functions/event-checkout/checkout_test.ts`
- Modify: `supabase/config.toml` (add `[functions.event-checkout]`, `verify_jwt = false`)

**Interfaces:**
- Consumes: `quote`, `Prices`, `PricedGame` (Task 1); `CODE`, `sha256Hex` (`_shared/shares.ts`); `db` (`_shared/auth.ts`); `env`, `json` (`_shared/r2.ts`).
- Produces (checkout.ts):
  - `type SaleEvent = { id: string; name: string; state: string; filesDeletedAt: string | null; salesEndAt: string | null; currency: string; prices: Prices }`
  - `type SaleGame = { id: string; name: string; round: string | null; position: number; gameCents: number | null; clips: { id: string; position: number; name: string | null }[] }` (published games with their published clips only)
  - `type OrderItem = { kind: 'clip' | 'game'; clipId: string | null; gameId: string | null; label: string; priceCents: number }`
  - `type Planned = { subtotalCents: number; totalCents: number; items: OrderItem[]; summary: string }`
  - `type Refusal = { status: number; error: 'empty' | 'too_many' | 'not_found' | 'sales_closed' | 'currency_unsupported' | 'clips_unavailable' | 'price_changed'; clips?: string[]; totalCents?: number }`
  - `planOrder(body: unknown, event: SaleEvent | null, games: SaleGame[], now: Date): { order: Planned } | { refusal: Refusal }`
  - `sessionParams(a: { orderId: string; code: string; eventName: string; summary: string; totalCents: number; siteUrl: string; now: Date }): Record<string, unknown>` (the object passed to `stripe.checkout.sessions.create`)
  - `newCode(): string` (22 chars matching `CODE`, from `crypto.getRandomValues`, no modulo bias)

- [ ] **Step 1: Write `checkout_test.ts`** (fixtures: one published BRL event on sale until tomorrow, `clipCents` 1000, tier 3/20, game g1 of 4 clips with `gameCents` 2500, game g2 of 2 clips). Tests:
  - `refuses a body without clips` → `{ status: 400, error: 'empty' }`; 201 distinct clips → `too_many`;
  - `refuses a missing or unpublished event` (null event; `state: 'draft'`; `filesDeletedAt` set) → 404 `not_found`;
  - `refuses after sales end` (`salesEndAt` = now − 1 s, and `salesEndAt` null) → 410 `sales_closed`;
  - `refuses a USD event` → 400 `currency_unsupported`;
  - `lists clips that are not on sale` (one id of another event, one unknown) → 409 `clips_unavailable` with exactly those ids;
  - `refuses a stale total` (`expectedCents` 999 for 1 clip) → 409 `price_changed`, `totalCents: 1000`;
  - `counts a repeated clip once` (`clips: [a, a, b]`, `expectedCents` 2000) → total 2000, 2 items;
  - `sells a complete game as a game item` (all of g1 + 1 of g2) → one `game` item (2500, gameId g1, label `Jogo: <g1 name>`) and one `clip` item;
  - `clip items add up to the discounted total` (3 loose clips with `clipCents` 990 and tier 3/10 → total 2673) → sum of `priceCents` = 2673, every item ≥ 0;
  - `subtotal is the price without discounts` → `subtotalCents` = clips × `clipCents`;
  - `sessionParams` → `ui_mode: 'embedded_page'`, `redirect_on_completion: 'never'`, `mode: 'payment'`, `allowed_payment_method_types: ['card', 'pix']`, one line item in `brl` with `unit_amount` = total and quantity 1, `expires_at` = now + 1800 s (seconds), `payment_method_options.pix.expires_after_seconds: 1800`, `metadata.order_id` and `payment_intent_data.metadata.order_id` = orderId, `payment_intent_data.description` containing `https://reprizeapp.com/orders/<code>`;
  - `newCode` → 1000 codes all match `CODE`, all distinct.
- [ ] **Step 2: Run** `deno test supabase/functions/event-checkout/` — expect FAIL.
- [ ] **Step 3: Implement `checkout.ts`.** Body validation: `event` a uuid, `clips` an array of uuid strings (deduplicated), `expectedCents` an integer. Check order: empty/too_many → event → sales → currency → clips → price. Item split: whole games take their game price; loose clips share the rest — each gets `floor(rest / n)` and the last gets the remainder. Clip label: `"<game name> · <clip name>"` when named, else `"<game name> · Clipe <position>"`. `summary`: `"3 clipes"`, `"1 jogo"`, `"3 clipes e 1 jogo"` (Portuguese plurals), used in the line item name `"<event name> · <summary>"`.
- [ ] **Step 4: Run** the tests — expect PASS.
- [ ] **Step 5: Implement `index.ts`.** `POST` only. Load the event (`events` by id: name, state, files_deleted_at, sales_end_at, currency, price_clip_cents, price_game_cents, discount_tiers) and its published games with published clips (two queries, as `studio`'s `eventGet`), map to `SaleEvent`/`SaleGame`, call `planOrder`. On refusal answer `json(refusal, refusal.status)`. Otherwise: `code = newCode()`; insert into `orders` (`event_id`, `code_hash: '\\x' + await sha256Hex(code)`, `email: ''`, `currency: 'brl'`, subtotal, total, `state: 'pending'`) returning id; insert `order_items`; create the session with `new Stripe(env('STRIPE_SECRET_KEY'), { httpClient: Stripe.createFetchHttpClient() })` and `sessionParams(...)`; update `orders.stripe_session_id`; answer `{ clientSecret: session.client_secret, code }`. Any thrown error: `console.error('event-checkout', message)` (never the code) and `json({ error: 'server' }, 500)`. Check the current Stripe docs for the embedded `ui_mode` value of the pinned API version before writing it.
- [ ] **Step 6: Run** `deno check supabase/functions/event-checkout/index.ts` — expect no errors.
- [ ] **Step 7: Commit** `feat(events): event-checkout creates the order and the embedded Stripe session`.

### Task 4: `stripe-webhook` function

**Files:**
- Create: `supabase/functions/stripe-webhook/webhook.ts` (pure)
- Create: `supabase/functions/stripe-webhook/index.ts`
- Create: `supabase/migrations/20261205020000_order_payment_intent.sql` (`create index orders_payment_intent_idx on public.orders (stripe_payment_intent);`)
- Test: `supabase/functions/stripe-webhook/webhook_test.ts`, fixtures in `supabase/functions/stripe-webhook/fixtures/*.json` (trimmed Stripe events)
- Modify: `supabase/config.toml` (`[functions.stripe-webhook]`, `verify_jwt = false`)

**Interfaces:**
- Produces (webhook.ts):
  - `type StoredOrder = { id: string; state: 'pending' | 'paid' | 'refunded' | 'expired'; totalCents: number; currency: string; sessionId: string | null }`
  - `type Change = { kind: 'paid'; orderId: string; email: string; paymentIntent: string } | { kind: 'email'; orderId: string; email: string } | { kind: 'expired'; orderId: string } | { kind: 'refunded'; paymentIntent: string } | { kind: 'ignore'; reason: string }`
  - `orderIdOf(event: { type: string; data: { object: Record<string, unknown> } }): string | null` (from `metadata.order_id` of a session; null for charges)
  - `decide(event, order: StoredOrder | null): Change`
- `index.ts` applies a `Change` with guarded updates: `paid` → update where `id` and `state in ('pending','expired')` set `state: 'paid'`, `paid_at`, `download_until` (+7 days), `email`, `stripe_payment_intent`; `email` → update `email` where `state = 'pending'`; `expired` → update where `state = 'pending'`; `refunded` → update by `stripe_payment_intent` where `state = 'paid'`.

- [ ] **Step 1: Write fixtures**: `completed_card_paid`, `completed_pix_unpaid`, `async_succeeded`, `async_failed`, `expired`, `charge_refunded_full`, `charge_refunded_partial`, `completed_amount_mismatch` (each with `metadata.order_id`, `id` of the session, `amount_total`, `currency`, `customer_details.email`, `payment_intent`; charges with `amount`, `amount_refunded`, `payment_intent`).
- [ ] **Step 2: Write `webhook_test.ts`:**
  - `card paid unlocks a pending order` → `paid` with email and payment intent;
  - `pix completed but unpaid only stores the email` → `email`;
  - `pix confirmed later unlocks` → `paid`;
  - `pix confirmed after the session expired still unlocks` (order `expired`) → `paid`;
  - `failed or expired session expires a pending order` → `expired`; on a `paid` order → `ignore`;
  - `amount or currency that does not match never unlocks` → `ignore` with reason `amount_mismatch`;
  - `session that is not the order's` (sessionId differs) → `ignore`;
  - `unknown order` (null) → `ignore`, no throw;
  - `completed unpaid after the order is already paid` → `ignore`;
  - `full refund` → `refunded`; `partial refund` → `ignore` with reason `partial_refund`;
  - `other event types` → `ignore`.
- [ ] **Step 3: Run** `deno test supabase/functions/stripe-webhook/` — expect FAIL.
- [ ] **Step 4: Implement `webhook.ts`.**
- [ ] **Step 5: Run** the tests — expect PASS.
- [ ] **Step 6: Implement `index.ts`.** Read the raw body (`await req.text()`); verify with `stripe.webhooks.constructEventAsync(body, signature, env('STRIPE_WEBHOOK_SECRET'), undefined, Stripe.createSubtleCryptoProvider())`; a bad signature → 400. If `stripe_events` has the event id → 200. Load the order by `orderIdOf` (null for charges, which `decide` handles), `decide`, apply, log `ignore` reasons other than unknown types with the order id, then insert `{ id, type }` into `stripe_events` (ignore conflicts) and answer 200. Database errors → 500.
- [ ] **Step 7: Run** `deno check supabase/functions/stripe-webhook/index.ts`.
- [ ] **Step 8: Commit** `feat(events): stripe-webhook unlocks, expires and refunds orders`.

### Task 5: `order` function

**Files:**
- Create: `supabase/functions/order/view.ts` (pure)
- Create: `supabase/functions/order/index.ts`
- Modify: `supabase/functions/_shared/r2.ts` — `presignIn(bucket, key, method, seconds, query?: Record<string, string>)`: extra query parameters set before signing.
- Test: `supabase/functions/order/view_test.ts`
- Modify: `supabase/config.toml` (`[functions.order]`, `verify_jwt = false`)

**Interfaces:**
- Produces (view.ts):
  - `type OrderClip = { id: string; label: string; originalKey: string | null; focusKey: string | null }`
  - `type OrderFile = { label: string; original: string | null; focus: string | null; removed: boolean }`
  - `type OrderAnswer = { state: 'not_found' | 'pending' | 'expired' | 'refunded' } | { state: 'ended'; event: { name: string; slug: string }; downloadUntil: string } | { state: 'paid'; event: { name: string; slug: string }; downloadUntil: string; items: { label: string; files: OrderFile[] }[] }`
  - `validCode(code: unknown): code is string` (matches `CODE`)
  - `fileName(eventSlug: string, label: string, focus: boolean): string` (`<event-slug>-<label slug>[-foco].mp4`, lower case, `[a-z0-9-]` only)
  - `buildAnswer(order: { state; downloadUntil: string | null; event: { name; slug } } | null, items: { label: string; clips: OrderClip[] }[], now: Date, sign: (key: string, fileName: string) => Promise<string>): Promise<OrderAnswer>`
- The site consumes `OrderAnswer` as the JSON body of `POST /functions/v1/order` with `{ code }`.

- [ ] **Step 1: Write `view_test.ts`** (a fake `sign` that returns `signed:<key>:<fileName>`):
  - `rejects malformed codes` → `validCode('abc')`, `validCode('a/b...')`, a 22-char code with a space → false;
  - `unknown order` → `not_found`; `pending`, `expired`, `refunded` → their state, no `sign` call;
  - `paid within the window signs both files of every clip`;
  - `a game item lists its clips in order`;
  - `a clip whose files are gone is removed` → `removed: true`, both URLs null, no `sign` call for it;
  - `after download_until` → `ended`, no `sign` call;
  - `fileName('copa-x', 'Final · Clipe 3', true)` → `copa-x-final-clipe-3-foco.mp4`.
- [ ] **Step 2: Run** `deno test supabase/functions/order/` — expect FAIL.
- [ ] **Step 3: Implement `view.ts`.**
- [ ] **Step 4: Run** the tests — expect PASS.
- [ ] **Step 5: Extend `presignIn`** with the optional `query`; existing callers unchanged. Run `deno test supabase/functions/_shared/` — expect PASS.
- [ ] **Step 6: Implement `index.ts`.** `POST { code }`; `validCode` first (else `not_found`, 404). Find the order by `code_hash = '\\x' + sha256Hex(code)` with its event (name, slug); load items; for `clip` items the clip; for `game` items the game's clips by position (all of them, published or not: what was paid stays the buyer's). `sign` = `presignIn(env('R2_BUCKET'), key, 'GET', 900, { 'response-content-disposition': 'attachment; filename="<fileName>"' })`. Answer `buildAnswer(...)` with 200, `not_found` with 404.
- [ ] **Step 7: Run** `deno check supabase/functions/order/index.ts`.
- [ ] **Step 8: Commit** `feat(events): order function answers the order and signs its downloads`.

### Task 6: Site API routes (site)

**Files:**
- Modify: `lp:src/data/events.ts` — add `functionsBase(): { base: string; key: string }` (from `GALLERY_FUNCTIONS_BASE`, else `SHARE_API_BASE`, else `GALLERY_REST_BASE` with `/rest/v1` → `/functions/v1`, else the development project; key as `backend()`), and `createCheckout(body)`, `loadOrder(code)` returning `{ status: number; body: unknown }`.
- Create: `lp:src/pages/api/events/checkout.ts` (`POST`, `prerender = false`)
- Create: `lp:src/pages/api/orders/[code].ts` (`GET`, `prerender = false`, `Cache-Control: no-store`)
- Modify: `lp:.env.example` (`GALLERY_FUNCTIONS_BASE`, `PUBLIC_STRIPE_PUBLISHABLE_KEY`, commented)

**Interfaces:**
- Consumes: `event-checkout` (Task 3) and `order` (Task 5) contracts.
- Produces: `POST /api/events/checkout` with `{ event, clips, expectedCents }` → the function's status and JSON as is; `GET /api/orders/<code>` → `OrderAnswer`. Network failure → 502 `{ error: 'server' }`.

- [ ] **Step 1: Implement** the helpers and routes (headers `apikey`, `Content-Type`, as `reportShare`). The checkout route rejects bodies over 16 KB with 413.
- [ ] **Step 2: Verify** with `astro dev --background` and curl against DEVL (after the functions are deployed there, Task 10): `curl -X POST localhost:4321/api/events/checkout -d '{"event":"95e37ddb-bb4e-428e-aa31-c4c47ca54ef6","clips":[],"expectedCents":0}'` → 400 `{"error":"empty"}`; `curl localhost:4321/api/orders/abc` → 404 `{"state":"not_found"}`. Before the deploy, expect 404 from the platform for the missing functions.
- [ ] **Step 3: Run** `pnpm check` and `pnpm build`.
- [ ] **Step 4: Commit** `feat(events): checkout and order API routes forward to the functions`.

### Task 7: Order view and `/orders/<code>` page (site)

**Files:**
- Create: `lp:src/scripts/order-view.ts` — `renderOrder(root: HTMLElement, answer: OrderAnswer): void` (the downloads list and the state messages), shared by the page and the event panel; copies the `OrderAnswer` type from Task 5.
- Create: `lp:src/pages/orders/[code].astro` (server-rendered, `noindex`, `prerender = false`)
- Modify: `lp:astro.config.mjs` (sitemap filter: leave out `/orders`)

**Interfaces:**
- Consumes: `loadOrder(code)` (Task 6) on the server for the first render; `GET /api/orders/<code>` in the browser to refresh links older than 15 minutes (on focus, if the page was rendered more than 10 minutes ago).

- [ ] **Step 1: Implement `renderOrder`** with this copy:
  - `pending`: "Aguardando o pagamento." + "Assim que o Pix ou o cartão for confirmado, seus clipes aparecem aqui.";
  - `paid`: title "Seus clipes", "Baixe até <dd/mm/aaaa às hh:mm>" (America/Sao_Paulo), per item its label and, per file, buttons "Original" and "Modo Foco" (links with `download`); a removed file: "Arquivo removido";
  - `ended`: "O prazo para baixar terminou em <data>.";
  - `refunded`: "Este pedido foi reembolsado.";
  - `expired`: "O pagamento não foi concluído. Os clipes continuam na página do evento." + link to the event when known;
  - `not_found`: "Pedido não encontrado. Confira o link no recibo do Stripe."
- [ ] **Step 2: Implement the page** with the base layout (`noindex`), a link back to `/eventos/<slug>` when known, and `renderOrder` on load.
- [ ] **Step 3: Verify** in the dev server: `/orders/abc` shows "Pedido não encontrado"; the page has `<meta name="robots" content="noindex">`; `pnpm build` lists no `/orders` in the sitemap.
- [ ] **Step 4: Commit** `feat(events): order page with the downloads`.

### Task 8: Checkout panel on the event page (site)

**Files:**
- Create: `lp:src/scripts/event-checkout.ts` — `openCheckout(a: { eventId: string; clips: string[]; expectedCents: number; onPriceChanged(totalCents: number): void; onUnavailable(ids: string[]): void; onPaid(): void }): Promise<string | null>` (returns an error message to show in the cart, or null when the panel opened) and `resumeOrder(eventId: string): void`.
- Modify: `lp:src/scripts/event-gallery.ts:863-897` (the buy handler calls `openCheckout`; calls `resumeOrder` at start)
- Modify: `lp:src/components/event-page.astro` (the panel markup: a `<dialog>` that is a bottom sheet under `sm` and centered above, with a mount for Stripe, a status area and the order view; styles beside the cart's)
- Modify: `lp:package.json` (`@stripe/stripe-js`)

**Interfaces:**
- Consumes: `POST /api/events/checkout`, `GET /api/orders/<code>` (Task 6), `renderOrder` (Task 7), `quote` total already computed by the page (`q.totalCents`).

- [ ] **Step 1: Install** `pnpm add @stripe/stripe-js`.
- [ ] **Step 2: Implement `event-checkout.ts`:**
  - Errors: `price_changed` → `onPriceChanged(totalCents)` and "O preço mudou para <valor>. Confira o total e toque de novo."; `clips_unavailable` → `onUnavailable(ids)` and "<n> clipe(s) saíram da venda e foram tirados do carrinho."; `sales_closed` → "As vendas deste evento terminaram."; `currency_unsupported` → "A compra ainda não está disponível para este evento."; `empty` → "Escolha pelo menos um clipe."; `too_many` → "Escolha até 200 clipes por compra."; 404 → the current "A compra abre em breve…"; anything else → "Não deu para abrir o pagamento. Tente de novo.".
  - On `{ clientSecret, code }`: store `code` in `localStorage['reprize-order-<eventId>']`, open the dialog, `loadStripe(PUBLIC_STRIPE_PUBLISHABLE_KEY)` → `initEmbeddedCheckout({ fetchClientSecret: async () => clientSecret, onComplete })` → `mount`.
  - `onComplete`: destroy the checkout, show "Confirmando o pagamento…", poll every 2 s. While `pending` after 15 s, the text becomes "Aguardando o Pix…". On `paid`: `renderOrder`, `onPaid()` (empties the cart), keep the code. On `expired`: show its message and remove the code.
  - After 10 minutes pending: stop, show the button **"Já fiz o pagamento"** and under it "O link também chega no recibo do Stripe, no seu e-mail." The button checks at once; if still pending, polls for 2 more minutes, then shows the button again.
  - `resumeOrder`: a stored code → fetch it; `pending` opens the dialog in the waiting state; `paid` adds a "Ver meus clipes" link in the cart area to the order view; `not_found`/`expired`/`refunded`/`ended` remove the code.
  - Closing the dialog while waiting keeps the code (resume on the next visit).
- [ ] **Step 3: Wire** `event-gallery.ts`: the buy handler sends `expectedCents: quote(picked, data.games, data.prices).totalCents`; `onPriceChanged` re-renders the cart; `onUnavailable` removes the ids from `picked` and re-renders; `onPaid` clears `picked`.
- [ ] **Step 4: Verify** `pnpm check` and `pnpm build`.
- [ ] **Step 5: Commit** `feat(events): pay inside the event page and download right after`.

### Task 9: Terms, privacy and production runbook

**Files:**
- Modify: `lp:src/content/legal/pt-br/terms.md`, `lp:src/content/legal/en/terms.md`, `lp:src/content/legal/pt-br/privacy.md`, `lp:src/content/legal/en/privacy.md`
- Create: `docs/superpowers/plans/2026-12-04-event-checkout-production-setup.md`

- [ ] **Step 1: Legal text** (proposal, marked for the team's legal review in the PR description): event clip purchases on the site; Stripe as payment processor (receives email and payment data; Reprize keeps the email, amount, items and dates of the order); 7-day download window from payment; refunds through contact@reprizeapp.com (the address the site already uses — check `lp:src/i18n/ui.ts`); the consumer's right of withdrawal for digital content (CDC art. 49) and its limit once the files are downloaded. Same content in both languages.
- [ ] **Step 2: Runbook**, in the format of `2026-11-19-sharing-production-setup.md`: per environment (DEVL with test keys first, then PROD with live keys) — `npx supabase db push --remote` (the index migration); secrets `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, optional `SITE_URL` via an env file outside the repository; `npx supabase functions deploy event-checkout stripe-webhook order --project-ref <ref>`; Stripe Dashboard webhook endpoint `https://<ref>.supabase.co/functions/v1/stripe-webhook` with the 5 events (`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`); "Successful payments" receipts on; Vercel `PUBLIC_STRIPE_PUBLISHABLE_KEY` (test key in Preview, live in Production) and redeploy; checks: a card purchase and a Pix purchase on DEVL with `stripe listen --forward-to`, then one real low-value purchase on PROD, refunded.
- [ ] **Step 3: Commit** each repository: `docs(legal): event clip purchases, Stripe and the download window` (site) and `docs(events): checkout production runbook` (backend).

### Task 10: End to end on DEVL

Needs a person with admin access to the DEVL Supabase project (the current CLI account gets 403 on its secrets) and the Stripe test keys.

- [ ] **Step 1:** Follow the runbook's DEVL part.
- [ ] **Step 2:** On `localhost:4321/eventos/camp-devl` (with `PUBLIC_STRIPE_PUBLISHABLE_KEY` = test key in `lp:.env`): buy 1 clip with card `4242 4242 4242 4242` → downloads appear in the panel; both files download and play.
- [ ] **Step 3:** Buy with Pix (Stripe's test Pix) → "Aguardando o Pix…", then the downloads; reload while waiting → the wait resumes.
- [ ] **Step 4:** Open `/orders/<code>` from the test receipt (send it from the Dashboard) → the same downloads. Refund in full in the Dashboard → "Este pedido foi reembolsado."
- [ ] **Step 5:** Change the clip price in the Studio with the cart open, then buy → "O preço mudou…" and the cart shows the new total.
- [ ] **Step 6:** Open pull requests in both repositories, each linking the other and the spec.
