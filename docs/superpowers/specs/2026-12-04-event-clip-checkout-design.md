# Buying event clips on the site (Stripe) — design (2026-12-04)

Builds on the events migrations (`supabase/migrations/20261203200000_events.sql` and the four after it), the `studio`
function and the events site in `reprize-lp` (`/eventos/<slug>`, its cart and `src/data/pricing.ts`). This is the
"Phase 2" those files name: the checkout and webhook functions.

Status (2026-12-04): design approved in conversation, not implemented.

## Intent

An athlete (or a parent) finds their clips on an event's page, puts them in the cart and pays **on that same page**,
with Pix or card. As soon as the payment is confirmed, the same page shows the downloads: for each clip, the original
and the Modo Foco: Bola file. The buyer has no account. The order also has its own address,
`reprizeapp.com/orders/<code>`, which reaches the buyer through the Stripe receipt, for downloading again within 7 days.

## Goals

- Pix and card, in BRL, through **Stripe Embedded Checkout** inside the event page (no redirect to Stripe).
- Downloads unlocked on the event page right after payment; for Pix, the page waits for the confirmation.
- The price is always worked out again on the server from the database; what the page shows is never trusted.
- A repeated or late Stripe webhook never unlocks twice, never unlocks an order whose amount does not match, and never
  loses a payment.
- Downloads through signed R2 URLs that last 15 minutes, for 7 days after payment.

## Non-goals (later plans)

- The athlete pack (`events.athlete_pack_pct`, order item kind `athlete`): stays unused.
- The discount for an app account (`orders.app_account`): stays null.
- A sales or refunds screen in the Studio: refunds are made in the Stripe Dashboard.
- Our own order email: the link goes in the Stripe receipt.
- The daily cleanup job (`events_to_clean`, `mark_events_cleaned`).
- Events priced in USD: v1 sells BRL events only (Pix is BRL only).

## Decisions

| Question | Decision |
|---|---|
| Payment methods | Pix and card. The Stripe account is approved for both. |
| Where payment happens | Stripe Embedded Checkout (`ui_mode: 'embedded_page'`, `redirect_on_completion: 'never'`) in a panel on the event page. |
| Where the logic lives | Supabase Edge Functions in this repository (`event-checkout`, `stripe-webhook`, `order`). The site only forwards calls, as it already does for `report-share`. |
| How the buyer keeps the link | `reprizeapp.com/orders/<code>` in the payment's description, which Stripe prints on the receipt. |
| Athlete pack, app discount | Not in v1. |

## 1. Architecture and flow

```
event page (reprize-lp)                 Supabase functions (this repo)             Stripe
  cart ── POST /api/events/checkout ──▶ event-checkout ─ create session ─────────▶
         ◀── { clientSecret, code } ───   order pending + items
  Embedded Checkout (Pix QR / card) ────────────────────────────────────────────▶ payment
                                         stripe-webhook ◀── session events ────── 
                                           order paid, download_until
  poll GET /api/orders/<code> ─────────▶ order ── signed R2 URLs (15 min)
  downloads shown on the page
```

### 1.1 `event-checkout` (new function)

`POST { event: uuid, clips: uuid[], expectedCents: integer }`, called by the site's `/api/events/checkout`.

1. Reads the event. It must be `published`, with `files_deleted_at` null, `sales_end_at` in the future (null means not
   on sale) and `currency = 'brl'`.
2. Reads the published games and clips of the event, as the page does (a clip counts only if it and its game are
   published). Every requested clip must be among them.
3. Prices the cart with `_shared/pricing.ts` (the same `quote` as the site): loose clips with the best discount tier,
   complete games as a whole game when cheaper.
4. Compares the total with `expectedCents`. If they differ, it answers `price_changed` (§2.1) without creating anything.
5. Creates the order code: 22 random characters `[0-9A-Za-z]`, the same alphabet and length as share codes. Only its
   SHA-256 is stored (`orders.code_hash`).
6. Inserts the order (`pending`, `subtotal_cents` = the price without discounts, `total_cents` = the quote,
   `email` = '' until the webhook fills it) and its items: one `game` item per whole game (its price), one `clip` item
   per loose clip (its share of the discounted total, so the items add up to the total; the last item absorbs rounding).
   Item labels are what the buyer reads: "Jogo: <game name>" and "<game name> · Clipe <n>" (or the clip's name).
7. Creates the Stripe Checkout Session:
   - `ui_mode: 'embedded_page'`, `redirect_on_completion: 'never'`, `mode: 'payment'`;
   - `allowed_payment_method_types: ['card', 'pix']`, `currency: 'brl'`;
   - one line item with the order total, named after the event ("<event name> · 3 clipes e 1 jogo"), so the Stripe page
     shows the same total as the cart without repeating the discount rules in Stripe;
   - `expires_at`: 30 minutes from now (Stripe's minimum); `payment_method_options.pix.expires_after_seconds`: 1800;
   - `payment_intent_data.description`: "Reprize · <event name> · seus clipes: https://reprizeapp.com/orders/<code>",
     which Stripe prints on the receipt;
   - `metadata.order_id` and `payment_intent_data.metadata.order_id`;
   - `customer_creation: 'if_required'`; Checkout collects the email.
8. Stores `stripe_session_id` on the order and answers `{ clientSecret, code }`.

### 1.2 `stripe-webhook` (new function, `verify_jwt = false`)

Verifies the `Stripe-Signature` header with `STRIPE_WEBHOOK_SECRET` (raw body, `constructEventAsync`). Handles:

| Stripe event | What happens |
|---|---|
| `checkout.session.completed` | If `payment_status = 'paid'` (card): the order becomes paid. Otherwise (Pix still unpaid): stores the email, nothing else. |
| `checkout.session.async_payment_succeeded` | The order becomes paid (Pix confirmed). |
| `checkout.session.async_payment_failed` | The order becomes `expired`. |
| `checkout.session.expired` | The order becomes `expired` if still `pending`. |
| `charge.refunded` | The order (found by `stripe_payment_intent`) becomes `refunded`. |

"Becomes paid" means one update: `state = 'paid'`, `paid_at = now()`, `download_until = now() + 7 days`, `email` and
`stripe_payment_intent` from the session, **only where** `state in ('pending', 'expired')` and
`session.amount_total = total_cents` and `session.currency = currency`. A mismatched amount leaves the order as it is
and logs `amount_mismatch` with the order id.

The order is found by `metadata.order_id` and checked against `stripe_session_id`. After the event is handled, its id is
inserted into `stripe_events` (on conflict, nothing). An event already in `stripe_events` answers 200 at once. Because
every update is guarded by the current state, an event processed twice (a crash between the update and the insert)
changes nothing the second time. Any other failure answers 500, so Stripe sends the event again.

### 1.3 `order` (new function)

`POST { code: string }`, called by the site's `/api/orders/[code]`.

Finds the order by the code's SHA-256 and answers:

- `{ state: 'pending' }`;
- `{ state: 'paid', event: { name, slug }, downloadUntil, items: [...] }` while `download_until` is in the future. Each
  item lists its clips (a game item lists all the game's clips, in order), and each clip has `original` and `focus`:
  signed GET URLs of 15 minutes from the private bucket, with `response-content-disposition: attachment;
  filename="<event>-<game>-clipe-<n>[-foco].mp4"` so the phone saves the file instead of playing it. A clip whose file
  is gone (the event was cleaned, `clip_id` null) has `removed: true`;
- `{ state: 'ended', event, downloadUntil }` after the 7 days;
- `{ state: 'refunded' }`, `{ state: 'expired' }`, `{ state: 'not_found' }`.

No URL is ever stored; each call signs new ones.

### 1.4 The site (`reprize-lp`)

- `src/pages/api/events/checkout.ts`: forwards `{ event, clips, expectedCents }` to `event-checkout` and its answer and
  status back, like `reportShare` (same backend lookup, `GALLERY_*` / `SHARE_*` environment).
- `src/pages/api/orders/[code].ts`: forwards to `order`. `Cache-Control: no-store`.
- **Event page:** "Ir para o carrinho" sends the cart with its total. On `{ clientSecret, code }` it opens a panel (a
  sheet on phones, a dialog on wider screens) with Stripe's Embedded Checkout (`@stripe/stripe-js`,
  `initEmbeddedCheckout`, `PUBLIC_STRIPE_PUBLISHABLE_KEY`). The code is kept in `localStorage` under the event
  (`reprize-order-<eventId>`).
  - `onComplete`: the panel shows "Confirmando o pagamento…" and polls `/api/orders/<code>` every 2 seconds. Card
    payments are paid within seconds; for Pix the panel says "Aguardando o Pix…".
  - When paid: the panel shows the downloads (per clip, "Original" and "Modo Foco" buttons), "Baixar de novo até
    <date>" and the order's address. The cart is emptied.
  - After 10 minutes without confirmation the polling stops and the panel shows a **"Já fiz o pagamento"** button and,
    under it, "O link também chega no recibo do Stripe, no seu e-mail." The button checks at once and, if still
    pending, polls again for 2 minutes, then shows the button again.
  - On reload, a code in `localStorage` whose order is still pending resumes the wait; a paid one shows the downloads.
- `src/pages/orders/[code].astro` (server-rendered, `noindex`, out of the sitemap): the order's page from the receipt,
  with the same states and the same download list.
- Copy in Portuguese (the events pages are Portuguese only today), in the same place as the rest of the events copy.

### 1.5 Configuration

| Where | Name | Value |
|---|---|---|
| Supabase secrets (dev and prod) | `STRIPE_SECRET_KEY` | test key in dev, live key in prod |
| Supabase secrets (dev and prod) | `STRIPE_WEBHOOK_SECRET` | the signing secret of that project's webhook endpoint |
| Supabase secrets (optional) | `SITE_URL` | `https://reprizeapp.com` (the order address in the receipt) |
| Vercel (reprize-lp) | `PUBLIC_STRIPE_PUBLISHABLE_KEY` | test key in Preview, live key in Production |
| Stripe Dashboard | webhook endpoint | `https://<ref>.supabase.co/functions/v1/stripe-webhook`, the 5 events of §1.2 |
| Stripe Dashboard | emails | "Successful payments" receipts on |

`supabase/config.toml`: `verify_jwt = false` for the three functions, like the others.

## 2. Errors and edge cases

### 2.1 Checkout answers

| Code | Status | When | The page |
|---|---|---|---|
| `price_changed` | 409 | The server's total differs from `expectedCents`; the answer carries `totalCents`. | Updates the total and asks to confirm again. |
| `clips_unavailable` | 409 | Some clips are no longer published; the answer carries their ids. | Takes them out of the cart and says so. |
| `sales_closed` | 410 | `sales_end_at` passed, or the event is not on sale. | "As vendas deste evento terminaram." |
| `not_found` | 404 | No such public event. | Same as today's 404 message. |
| `empty` / `too_many` | 400 | No clips, or more than 200. | Asks to pick clips / to split the purchase. |
| `currency_unsupported` | 400 | The event is not in BRL. | "A compra ainda não está disponível para este evento." |
| `server` | 500 | Anything else (Stripe down, database error). | "Não deu para abrir o pagamento. Tente de novo." |

### 2.2 Payment

- A session lasts 30 minutes and its Pix code expires with it. On `checkout.session.expired` the order becomes
  `expired`; the cart is still on the page (it is kept in `localStorage`), so buying again is one tap.
- A Pix confirmed after the session expired still unlocks the order (`expired` → `paid`), as long as the amount matches.
- An amount that does not match the order never unlocks it; it is logged for a person to look at.
- A refund in the Stripe Dashboard turns the order `refunded`; its page shows no downloads.
- Unpublishing or deleting a clip after it was paid does not take it from the buyer: `order` signs whatever file the
  clip still has. Deleting an event with orders is already refused (`has_orders`).

### 2.3 Downloads

- Links are signed on each call and last 15 minutes; the page asks for new ones when it is opened again.
- After `download_until`: "O prazo para baixar terminou em <date>." No links.
- From day 37 the event's files are gone and the items lose their clip: "Arquivo removido."
- The order code is the only key to the downloads: the order page is `noindex`, out of the sitemap, and the code is
  never logged or stored in plain text.

## 3. Testing

- **Pricing parity:** one list of cases (cart, games, prices, tiers → total) as a JSON file, run by the site's tests
  against `src/data/pricing.ts` and by `deno test` against `_shared/pricing.ts`. The file lives in this repository
  (`supabase/functions/_shared/pricing_cases.json`) and is copied to the site with the module; a case that differs fails
  on either side.
- **Function logic** in pure modules (`checkout.ts`, `webhook.ts`, `order.ts` next to each `index.ts`), with the
  database and Stripe passed in, tested with `deno test`:
  - checkout: published/unpublished clips, whole games, tiers, price changed, sales closed, item amounts adding up;
  - webhook: card paid, Pix completed-unpaid then async succeeded, async failed, expired, refunded, the same event
    twice, an amount that does not match, a Pix paid after the session expired;
  - order: pending, paid (game items expanded, removed clips), ended, refunded, unknown code.
- **End to end on DEVL** with Stripe test keys and `stripe listen --forward-to <dev>/functions/v1/stripe-webhook`: a card
  purchase and a Pix purchase (Stripe's test Pix) on a published DEVL event; downloads on the event page and on
  `/orders/<code>`; reload while waiting; "Já fiz o pagamento".
- **Site:** `astro check` and `astro build`.

## 4. Production

A runbook (`docs/superpowers/plans/2026-12-04-event-checkout-production-setup.md`, in the format of the sharing one):
secrets, `functions deploy event-checkout stripe-webhook order`, the webhook endpoint and its signing secret, receipts on,
the Vercel key and a redeploy, and a real low-value purchase refunded afterwards.

## 5. Terms and privacy (reprize-lp)

The site's Terms and Privacy pages (pt-BR and en) get: Stripe as the payment processor (it receives the email and payment
data; Reprize stores the email, the amount and the items), the 7-day download window, refunds, and the consumer's right
of withdrawal for digital content. The text is proposed with the code; the legal review is the team's.
