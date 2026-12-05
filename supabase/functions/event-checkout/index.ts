// Opens the payment of a cart of event clips: checks the cart against the database, prices it again on the server,
// creates the pending order and its items and a Stripe Embedded Checkout Session. Called by the site's
// /api/events/checkout. Spec: docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md §1.1 and §2.1.
//
// POST { event: uuid, clips: uuid[], expectedCents: integer } → { clientSecret, code }. Errors are { error: code }
// with a 4xx or 5xx status (price_changed carries totalCents, clips_unavailable its clips).
//
// The order code is never logged nor stored: only its SHA-256 (orders.code_hash).
//
// Secrets: STRIPE_SECRET_KEY, optional SITE_URL (default https://reprizeapp.com). SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY come with every Edge Function.
import Stripe from 'npm:stripe@23.2.0';

import { db } from '../_shared/auth.ts';
import { sha256Hex } from '../_shared/codes.ts';
import type { Tier } from '../_shared/pricing.ts';
import { env, json } from '../_shared/r2.ts';
import { eventIdOf, newCode, planOrder, type SaleEvent, type SaleGame, sessionParams } from './checkout.ts';

const check = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`db: ${r.error.message}`);
  return r.data;
};

/** The championship's discount tiers, keeping only well-formed ones (the Studio already checks them). */
function tiers(v: unknown): Tier[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((t) => {
    const min = (t as { min?: unknown })?.min, pct = (t as { pct?: unknown })?.pct;
    return Number.isInteger(min) && Number.isInteger(pct) && (pct as number) > 0 && (pct as number) < 100
      ? [{ min: min as number, pct: pct as number }]
      : [];
  });
}

async function loadEvent(eventId: string): Promise<SaleEvent | null> {
  const row = check(
    await db
      .from('events')
      .select(
        'id, name, state, files_deleted_at, sales_end_at, currency, price_clip_cents, price_game_cents, discount_tiers',
      )
      .eq('id', eventId)
      .maybeSingle(),
  );
  if (row === null) return null;
  return {
    id: row.id,
    name: row.name,
    state: row.state,
    filesDeletedAt: row.files_deleted_at,
    salesEndAt: row.sales_end_at,
    currency: row.currency,
    // No clip price: planOrder answers sales_closed.
    prices: { clipCents: row.price_clip_cents ?? 0, gameCents: row.price_game_cents, tiers: tiers(row.discount_tiers) },
  };
}

/** The event's published games with their published clips, as the page shows them. */
async function loadGames(eventId: string): Promise<SaleGame[]> {
  const games = check(
    await db
      .from('event_games')
      .select('id, name, round, position, price_game_cents')
      .eq('event_id', eventId)
      .eq('published', true)
      .order('position'),
  ) ?? [];
  const clips = check(
    await db
      .from('event_clips')
      .select('id, game_id, position, name')
      .eq('event_id', eventId)
      .eq('published', true)
      .order('position'),
  ) ?? [];
  return games.map((g) => ({
    id: g.id,
    name: g.name,
    round: g.round,
    position: g.position,
    gameCents: g.price_game_cents,
    clips: clips.filter((c) => c.game_id === g.id).map((c) => ({ id: c.id, position: c.position, name: c.name })),
  }));
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }

  let orderId: string | null = null;
  let sessionId: string | null = null;
  let code = '';
  try {
    const eventId = eventIdOf(body);
    const event = eventId === null ? null : await loadEvent(eventId);
    const games = event === null ? [] : await loadGames(event.id);
    const plan = planOrder(body, event, games, new Date());
    if ('refusal' in plan) return json(plan.refusal, plan.refusal.status);
    const { order } = plan;

    code = newCode();
    const created = check(
      await db
        .from('orders')
        .insert({
          event_id: event!.id,
          code_hash: `\\x${await sha256Hex(code)}`,
          email: '',
          currency: 'brl',
          subtotal_cents: order.subtotalCents,
          total_cents: order.totalCents,
          state: 'pending',
        })
        .select('id')
        .single(),
    );
    if (created === null) throw new Error('order insert returned nothing');
    orderId = created.id as string;
    check(
      await db.from('order_items').insert(
        order.items.map((i) => ({
          order_id: orderId,
          kind: i.kind,
          clip_id: i.clipId,
          game_id: i.gameId,
          label: i.label,
          price_cents: i.priceCents,
        })),
      ),
    );

    const stripe = new Stripe(env('STRIPE_SECRET_KEY'), { httpClient: Stripe.createFetchHttpClient() });
    const session = await stripe.checkout.sessions.create(
      sessionParams({
        orderId,
        code,
        eventName: event!.name,
        summary: order.summary,
        totalCents: order.totalCents,
        siteUrl: Deno.env.get('SITE_URL') || 'https://reprizeapp.com',
        now: new Date(),
      }),
    );
    sessionId = session.id;
    if (!session.client_secret) throw new Error(`session ${session.id} without a client secret`);
    check(await db.from('orders').update({ stripe_session_id: session.id }).eq('id', orderId));
    return json({ clientSecret: session.client_secret, code });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('event-checkout', code === '' ? message : message.replaceAll(code, '<code>'));
    // An order that never got a session cannot be paid: take it out (its items go with it). Once Stripe has a
    // session for it, the order stays, so a payment always finds it (the webhook expires what is never paid).
    if (orderId !== null && sessionId === null) {
      const { error } = await db.from('orders').delete().eq('id', orderId).is('stripe_session_id', null);
      if (error) console.error('event-checkout cleanup', orderId, error.message);
    }
    return json({ error: 'server' }, 500);
  }
});
