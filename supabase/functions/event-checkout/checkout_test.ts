// deno test supabase/functions/event-checkout/
import { deepStrictEqual as assertEquals, ok } from 'node:assert/strict';

import { CODE } from '../_shared/codes.ts';
import { newCode, planOrder, type Refusal, type SaleEvent, type SaleGame, sessionParams } from './checkout.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const EVENT_ID = uuid(1);
const G1 = uuid(10);
const G2 = uuid(20);
// g1: 4 clips (11..14); g2: 2 clips (21, 22).
const g1Clips = [11, 12, 13, 14].map((n) => uuid(n));
const g2Clips = [21, 22].map((n) => uuid(n));

function event(extra: Partial<SaleEvent> = {}): SaleEvent {
  return {
    id: EVENT_ID,
    name: 'Copa Verão',
    state: 'published',
    filesDeletedAt: null,
    salesEndAt: new Date(NOW.getTime() + 864e5).toISOString(),
    currency: 'brl',
    prices: { clipCents: 1000, gameCents: null, tiers: [{ min: 3, pct: 20 }] },
    ...extra,
  };
}

const games: SaleGame[] = [
  {
    id: G1,
    name: 'Final',
    round: 'Final',
    position: 1,
    gameCents: 2500,
    clips: g1Clips.map((id, i) => ({ id, position: i + 1, name: i === 0 ? 'Ace' : null })),
  },
  {
    id: G2,
    name: 'Semi A',
    round: null,
    position: 2,
    gameCents: null,
    clips: g2Clips.map((id, i) => ({ id, position: i + 1, name: null })),
  },
];

function refusal(r: ReturnType<typeof planOrder>): Refusal {
  if (!('refusal' in r)) throw new Error(`expected a refusal, got ${JSON.stringify(r)}`);
  return r.refusal;
}
function planned(r: ReturnType<typeof planOrder>) {
  if (!('order' in r)) throw new Error(`expected an order, got ${JSON.stringify(r)}`);
  return r.order;
}
const body = (clips: unknown, expectedCents: unknown = 1000, extra: Record<string, unknown> = {}) => ({
  event: EVENT_ID,
  clips,
  expectedCents,
  ...extra,
});

Deno.test('refuses a body without clips', () => {
  const empty = { status: 400, error: 'empty' };
  assertEquals(refusal(planOrder({ event: EVENT_ID, expectedCents: 0 }, event(), games, NOW)), empty);
  assertEquals(refusal(planOrder(body([]), event(), games, NOW)), empty);
  const many = Array.from({ length: 201 }, (_, i) => uuid(1000 + i));
  assertEquals(refusal(planOrder(body([...many, many[0]]), event(), games, NOW)), { status: 400, error: 'too_many' });
});

Deno.test('takes 200 distinct clips (the limit) past the size check', () => {
  const two = Array.from({ length: 200 }, (_, i) => uuid(1000 + i));
  // Unknown clips, so it stops at clips_unavailable: what matters is that it is not too_many.
  assertEquals(refusal(planOrder(body(two), event(), games, NOW)).error, 'clips_unavailable');
});

Deno.test('refuses a malformed body', () => {
  const bad = { status: 400, error: 'bad_request' };
  assertEquals(refusal(planOrder(null, event(), games, NOW)), bad);
  assertEquals(refusal(planOrder('x', event(), games, NOW)), bad);
  assertEquals(refusal(planOrder([g1Clips[0]], event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body(g1Clips[0]), event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body([g1Clips[0], 'nope']), event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body([g1Clips[0], 7]), event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body([g1Clips[0]], { event: 'nope' }), event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body([g1Clips[0]], undefined, { event: 'nope' }), event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body([g1Clips[0]], 10.5), event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body([g1Clips[0]], '1000'), event(), games, NOW)), bad);
  assertEquals(refusal(planOrder(body([g1Clips[0]], -1), event(), games, NOW)), bad);
});

Deno.test('refuses a missing or unpublished event', () => {
  const notFound = { status: 404, error: 'not_found' };
  assertEquals(refusal(planOrder(body([g1Clips[0]]), null, games, NOW)), notFound);
  assertEquals(refusal(planOrder(body([g1Clips[0]]), event({ state: 'draft' }), games, NOW)), notFound);
  assertEquals(
    refusal(planOrder(body([g1Clips[0]]), event({ filesDeletedAt: '2026-12-01T00:00:00Z' }), games, NOW)),
    notFound,
  );
  // An event other than the one asked for.
  assertEquals(refusal(planOrder(body([g1Clips[0]]), event({ id: uuid(2) }), games, NOW)), notFound);
});

Deno.test('refuses after sales end', () => {
  const closed = { status: 410, error: 'sales_closed' };
  assertEquals(refusal(planOrder(body([g1Clips[0]]), event({ state: 'closed' }), games, NOW)), closed);
  assertEquals(
    refusal(planOrder(body([g1Clips[0]]), event({ state: 'closed', filesDeletedAt: '2026-12-01T00:00:00Z' }), games, NOW)),
    { status: 404, error: 'not_found' },
  );
  const ended = new Date(NOW.getTime() - 1000).toISOString();
  assertEquals(refusal(planOrder(body([g1Clips[0]]), event({ salesEndAt: ended }), games, NOW)), closed);
  assertEquals(refusal(planOrder(body([g1Clips[0]]), event({ salesEndAt: NOW.toISOString() }), games, NOW)), closed);
  assertEquals(refusal(planOrder(body([g1Clips[0]]), event({ salesEndAt: null }), games, NOW)), closed);
  // No clip price set in the Studio: nothing to sell.
  const unpriced = event({ prices: { clipCents: 0, gameCents: null, tiers: [] } });
  assertEquals(refusal(planOrder(body([g1Clips[0]]), unpriced, games, NOW)), closed);
});

Deno.test('refuses a USD event', () => {
  assertEquals(
    refusal(planOrder(body([g1Clips[0]]), event({ currency: 'usd' }), games, NOW)),
    { status: 400, error: 'currency_unsupported' },
  );
});

Deno.test('lists clips that are not on sale', () => {
  const otherEvent = uuid(99); // a clip of another event: not among this event's published games
  const unknown = uuid(98);
  assertEquals(
    refusal(planOrder(body([g1Clips[0], otherEvent, g2Clips[0], unknown]), event(), games, NOW)),
    { status: 409, error: 'clips_unavailable', clips: [otherEvent, unknown] },
  );
});

Deno.test('refuses a stale total', () => {
  assertEquals(
    refusal(planOrder(body([g1Clips[0]], 999), event(), games, NOW)),
    { status: 409, error: 'price_changed', totalCents: 1000 },
  );
});

Deno.test('counts a repeated clip once', () => {
  const order = planned(planOrder(body([g1Clips[0], g1Clips[0], g2Clips[0]], 2000), event(), games, NOW));
  assertEquals(order.totalCents, 2000);
  assertEquals(order.items.length, 2);
  assertEquals(order.subtotalCents, 2000);
});

Deno.test('sells a complete game as a game item', () => {
  const order = planned(planOrder(body([...g1Clips, g2Clips[1]], 3500), event(), games, NOW));
  assertEquals(order.totalCents, 3500);
  assertEquals(order.items, [
    { kind: 'game', clipId: null, gameId: G1, label: 'Jogo: Final', priceCents: 2500 },
    { kind: 'clip', clipId: g2Clips[1], gameId: G2, label: 'Semi A · Clipe 2', priceCents: 1000 },
  ]);
  assertEquals(order.summary, '1 clipe e 1 jogo');
});

Deno.test('clip items add up to the discounted total', () => {
  const ev = event({ prices: { clipCents: 990, gameCents: null, tiers: [{ min: 3, pct: 10 }] } });
  const order = planned(planOrder(body([g1Clips[0], g1Clips[1], g2Clips[0]], 2673), ev, games, NOW));
  assertEquals(order.totalCents, 2673);
  assertEquals(order.items.reduce((s, i) => s + i.priceCents, 0), 2673);
  ok(order.items.every((i) => i.priceCents >= 0));
  assertEquals(order.summary, '3 clipes');
});

Deno.test('the last clip on the page takes the rounding', () => {
  // 3 × 1001 × 0.8 = 2402.4 → 2402: 800 + 800 + 802. Asked in reverse, but the items follow the page.
  const ev = event({ prices: { clipCents: 1001, gameCents: null, tiers: [{ min: 3, pct: 20 }] } });
  const order = planned(planOrder(body([g2Clips[0], g1Clips[3], g1Clips[0]], 2402), ev, games, NOW));
  assertEquals(order.items, [
    { kind: 'clip', clipId: g1Clips[0], gameId: G1, label: 'Final · Ace', priceCents: 800 },
    { kind: 'clip', clipId: g1Clips[3], gameId: G1, label: 'Final · Clipe 4', priceCents: 800 },
    { kind: 'clip', clipId: g2Clips[0], gameId: G2, label: 'Semi A · Clipe 1', priceCents: 802 },
  ]);
});

Deno.test('every complete game and loose clips together add up', () => {
  // Both games whole (g2 at the event's game price) and nothing loose.
  const ev = event({ prices: { clipCents: 1000, gameCents: 1500, tiers: [{ min: 3, pct: 20 }] } });
  const order = planned(planOrder(body([...g1Clips, ...g2Clips], 4000), ev, games, NOW));
  assertEquals(order.items.map((i) => [i.kind, i.gameId, i.priceCents]), [['game', G1, 2500], ['game', G2, 1500]]);
  assertEquals(order.summary, '2 jogos');
  assertEquals(order.subtotalCents, 6000);
});

Deno.test('subtotal is the price without discounts', () => {
  const order = planned(planOrder(body([g1Clips[0], g1Clips[1], g2Clips[0]], 2400), event(), games, NOW));
  assertEquals(order.totalCents, 2400);
  assertEquals(order.subtotalCents, 3000);
});

Deno.test('labels stay within 200 characters', () => {
  const long = 'x'.repeat(120);
  const named: SaleGame[] = [{ ...games[0], name: long, clips: [{ id: g1Clips[0], position: 1, name: long }] }];
  const order = planned(planOrder(body([g1Clips[0]], 1000), event(), named, NOW));
  ok(order.items[0].label.length <= 200);
});

Deno.test('sessionParams', () => {
  const orderId = uuid(500);
  const code = 'aB3dE5gH7jK9mN1pQ3sT5v';
  const p = sessionParams({
    orderId,
    code,
    eventName: 'Copa Verão',
    summary: '3 clipes e 1 jogo',
    totalCents: 4900,
    siteUrl: 'https://reprizeapp.com/',
    now: NOW,
  });
  assertEquals(p.ui_mode, 'embedded_page');
  assertEquals(p.redirect_on_completion, 'never');
  assertEquals(p.mode, 'payment');
  assertEquals(p.allowed_payment_method_types, ['card', 'pix']);
  assertEquals(p.currency, 'brl');
  assertEquals(p.customer_creation, 'if_required');
  assertEquals(p.line_items, [
    {
      quantity: 1,
      price_data: { currency: 'brl', unit_amount: 4900, product_data: { name: 'Copa Verão · 3 clipes e 1 jogo' } },
    },
  ]);
  assertEquals(p.expires_at, NOW.getTime() / 1000 + 1800 + 120);
  assertEquals(p.payment_method_options?.pix?.expires_after_seconds, 1800);
  assertEquals(p.metadata, { order_id: orderId });
  assertEquals(p.payment_intent_data?.metadata, { order_id: orderId });
  assertEquals(
    p.payment_intent_data?.description,
    `Reprize · Copa Verão · seus clipes: https://reprizeapp.com/orders/${code}`,
  );
});

Deno.test('the session never expires before 30 minutes', () => {
  const now = new Date('2026-12-04T12:00:00.400Z');
  const site = 'https://reprizeapp.com';
  const p = sessionParams({ orderId: uuid(1), code: 'x', eventName: 'E', summary: '1 clipe', totalCents: 1, siteUrl: site, now });
  // Two minutes beyond Stripe's 30-minute minimum, for its creation time coming after ours.
  ok((p.expires_at as number) * 1000 >= now.getTime() + (1800 + 120) * 1000);
  ok(Number.isInteger(p.expires_at));
  assertEquals(p.payment_method_options?.pix?.expires_after_seconds, 1800);
});

Deno.test('newCode', () => {
  const codes = Array.from({ length: 1000 }, () => newCode());
  ok(codes.every((c) => CODE.test(c)));
  assertEquals(new Set(codes).size, 1000);
});
