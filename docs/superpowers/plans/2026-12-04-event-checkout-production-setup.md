# Event checkout: production setup (runbook)

Spec: `docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md`. Everything the Stripe checkout of event clips
needs, per environment: first DEVL (`reprize-dev`, ref `wkscydgikynfpfltpmht`) with Stripe **test** keys, then PROD
(ref `nrghzfivcbluwqctkkug`) with **live** keys. Secrets are typed in the terminal or in dashboards, or kept in an env
file outside the repository and deleted afterwards. Never in the repository or in a chat. Deploying needs an account
with admin access to the Supabase project.

## What reads what

| Part | Development | Production |
|---|---|---|
| Edge Functions `event-checkout`, `stripe-webhook`, `order` | secrets of `reprize-dev` (Stripe test mode) | secrets of the production project (live mode) |
| Stripe Dashboard | test mode: webhook endpoint, Pix, receipts | live mode: the same, set again |
| Site (`reprize-lp`, Vercel) | Preview: `PUBLIC_STRIPE_PUBLISHABLE_KEY` = test | Production: `PUBLIC_STRIPE_PUBLISHABLE_KEY` = live |

## 1. Database

Migration `20261205020000_order_payment_intent.sql` (the payment intent index). From `reprize/supabase`:

```
npx supabase link --project-ref <ref>
npx supabase db push --remote
npx supabase migration list --remote          # every migration in both columns
```

Do DEVL first, then PROD (`nrghzfivcbluwqctkkug`). Link back to DEVL afterwards.

## 2. Functions

```
npx supabase functions deploy event-checkout stripe-webhook order --project-ref <ref>
```

`verify_jwt = false` for the three comes from `supabase/config.toml`. They answer errors until the secrets of step 4 are
set.

## 3. Stripe webhook endpoint (once per mode: test, then live)

Developers → Webhooks → Add endpoint `https://<ref>.supabase.co/functions/v1/stripe-webhook` with these 5 events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
- `charge.refunded`

Copy the endpoint's signing secret (`whsec_...`) for step 4. While testing DEVL locally, see step 7 for the
`stripe listen` secret.

## 4. Function secrets

Also create the API key: Developers → API keys → a **restricted key** with **Checkout Sessions: Write** (enough for the
function). Test key in DEVL, live key in PROD. The code uses Stripe 23 with `ui_mode: 'embedded_page'`.

Write the secrets in a file outside the repository, set them, then delete the file:

```
# ~/reprize-event-checkout.env (outside reprize, deleted afterwards)
STRIPE_SECRET_KEY=...              # restricted key (rk_test_... in DEVL, rk_live_... in PROD)
STRIPE_WEBHOOK_SECRET=whsec_...    # of the endpoint made in step 3
SITE_URL=https://reprizeapp.com    # optional; default is https://reprizeapp.com (base of the order link in the receipt)
```

```
cd reprize/supabase
npx supabase secrets set --env-file ~/reprize-event-checkout.env --project-ref <ref>
rm ~/reprize-event-checkout.env
```

The R2 secrets (`R2_*`) already exist from the sharing setup; the downloads sign URLs from the private bucket
(`R2_BUCKET`).

## 5. Stripe Dashboard settings (once per mode)

1. **Payment methods** (Settings → Payment methods): **Pix ON** (and cards). The functions ask for
   `allowed_payment_method_types: ['card', 'pix']`; without Pix on, session creation fails.
2. **Receipts:** Settings → Customer emails → **Successful payments** on. The receipt carries the order link
   `https://reprizeapp.com/orders/<code>`. In test mode Stripe does not send receipts by itself: send them by hand from
   the payment's page ("Send receipt").

## 6. Site (Vercel, project reprize-lp)

Environment variables:

```
PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...   # Preview
PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...   # Production
```

Redeploy after setting them (the key is read at build time). `GALLERY_FUNCTIONS_BASE` only needs setting if the gallery
functions live in a different project than `SHARE_API_BASE`'s; otherwise leave it unset.

## 7. Local test of the webhook (DEVL, optional)

While testing against DEVL, forward Stripe's events to the function:

```
stripe listen --forward-to https://wkscydgikynfpfltpmht.supabase.co/functions/v1/stripe-webhook
```

Its `whsec_...` (printed on start) goes into DEVL's `STRIPE_WEBHOOK_SECRET` while testing (set it as in step 4), and the
Dashboard endpoint's secret goes back afterwards.

## 8. Checks

On DEVL (test keys, Preview site):

1. Card `4242 4242 4242 4242`, any future date and CVC: the order page shows the clips and downloads work.
2. Stripe's test Pix: the wait screen appears; confirm the test payment from the Dashboard / `stripe listen`; the order
   completes.
3. Reload the page during the Pix wait: the order is still pending and then completes.
4. Open `/orders/<code>` from the receipt link (send the receipt by hand in test mode).
5. Full refund of the payment in the Dashboard: the order page says "Este pedido foi reembolsado."

On PROD (live keys, Production site):

6. One real low-value purchase on `reprizeapp.com/eventos`, receipt received, download works, then refund it in the
   Dashboard and check the order page shows the refunded message.
