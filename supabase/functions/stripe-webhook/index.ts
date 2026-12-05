// Turns Stripe events into order state changes: paid (card at once, Pix when confirmed), expired, refunded. Called by
// Stripe only, so it checks the Stripe-Signature header itself (verify_jwt = false).
// Spec: docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md §1.2 and §2.2.
//
// Answers 400 to a bad signature, 500 when the database fails (Stripe sends the event again), else 200. Every update
// is guarded by the order's current state, so an event handled twice (a crash before it is recorded in stripe_events)
// changes nothing the second time.
//
// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY come with every Edge
// Function.
import Stripe from 'npm:stripe@23.2.0';

import { db } from '../_shared/auth.ts';
import { env, json } from '../_shared/r2.ts';
import { type Change, decide, orderIdOf, type StoredOrder, type WebhookEvent } from './webhook.ts';

/** How long a paid order's downloads stay open. */
const DOWNLOAD_DAYS = 7;

const check = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`db: ${r.error.message}`);
  return r.data;
};

async function loadOrder(id: string): Promise<StoredOrder | null> {
  const row = check(
    await db.from('orders').select('id, state, total_cents, currency, stripe_session_id').eq('id', id).maybeSingle(),
  );
  if (row === null) return null;
  return {
    id: row.id,
    state: row.state,
    totalCents: row.total_cents,
    currency: row.currency,
    sessionId: row.stripe_session_id,
  };
}

/** The ids of the orders an update changed (none when its guard did not match). */
const changed = (r: { data: { id: string }[] | null; error: { message: string } | null }) => check(r)?.length ?? 0;

/** Applies a change with an update guarded by the order's current state; returns how many orders it changed. */
async function apply(change: Change): Promise<number> {
  const orders = db.from('orders');
  switch (change.kind) {
    case 'paid': {
      const now = new Date();
      const update: Record<string, string> = {
        state: 'paid',
        paid_at: now.toISOString(),
        download_until: new Date(now.getTime() + DOWNLOAD_DAYS * 864e5).toISOString(),
      };
      // Never overwrite a stored value with nothing.
      if (change.email !== '') update.email = change.email;
      if (change.paymentIntent !== '') update.stripe_payment_intent = change.paymentIntent;
      return changed(
        await orders.update(update).eq('id', change.orderId).in('state', ['pending', 'expired']).select('id'),
      );
    }
    case 'email':
      return changed(
        await orders.update({ email: change.email }).eq('id', change.orderId).eq('state', 'pending').select('id'),
      );
    case 'expired':
      return changed(
        await orders.update({ state: 'expired' }).eq('id', change.orderId).eq('state', 'pending').select('id'),
      );
    case 'refunded':
      return changed(
        await orders.update({ state: 'refunded' }).eq('stripe_payment_intent', change.paymentIntent)
          .eq('state', 'paid').select('id'),
      );
    case 'ignore':
      return 0;
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const signature = req.headers.get('stripe-signature');
  if (!signature) return json({ error: 'bad_signature' }, 400);
  const body = await req.text();

  const stripe = new Stripe(env('STRIPE_SECRET_KEY'), { httpClient: Stripe.createFetchHttpClient() });
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      env('STRIPE_WEBHOOK_SECRET'),
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch (e) {
    console.error('stripe-webhook signature', (e as Error).message);
    return json({ error: 'bad_signature' }, 400);
  }

  try {
    const seen = check(await db.from('stripe_events').select('id').eq('id', event.id).maybeSingle());
    if (seen !== null) return json({ received: true });

    const e = event as unknown as WebhookEvent;
    const orderId = orderIdOf(e);
    const order = orderId === null ? null : await loadOrder(orderId);
    const change = decide(e, order);
    if (change.kind === 'ignore') {
      if (change.reason !== 'unhandled_type') {
        console.warn('stripe-webhook ignore', change.reason, event.type, event.id, 'order', orderId);
      }
    } else {
      const count = await apply(change);
      const target = change.kind === 'refunded' ? `payment_intent ${change.paymentIntent}` : `order ${change.orderId}`;
      console.log('stripe-webhook', change.kind, event.type, event.id, target, count === 0 ? '(no change)' : '');
    }

    check(
      await db.from('stripe_events').upsert({ id: event.id, type: event.type }, {
        onConflict: 'id',
        ignoreDuplicates: true,
      }),
    );
    return json({ received: true });
  } catch (e) {
    console.error('stripe-webhook', event.id, (e as Error).message);
    return json({ error: 'server' }, 500);
  }
});
