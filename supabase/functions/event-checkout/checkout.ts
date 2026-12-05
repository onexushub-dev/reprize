// The checkout's decisions, without IO: is this cart on sale, what it costs (worked out again from the database's
// prices, never the page's), which order items it makes and the Stripe Checkout Session to open. index.ts does the
// reads and writes. Spec: docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md §1.1 and §2.1.
import type Stripe from 'npm:stripe@23.2.0';

import { quote, type Prices } from '../_shared/pricing.ts';

export type SaleEvent = {
  id: string;
  name: string;
  state: string;
  filesDeletedAt: string | null;
  salesEndAt: string | null;
  currency: string;
  prices: Prices;
};

/** A published game with its published clips only. */
export type SaleGame = {
  id: string;
  name: string;
  round: string | null;
  position: number;
  gameCents: number | null;
  clips: { id: string; position: number; name: string | null }[];
};

export type OrderItem = {
  kind: 'clip' | 'game';
  clipId: string | null;
  gameId: string | null;
  label: string;
  priceCents: number;
};
export type Planned = { subtotalCents: number; totalCents: number; items: OrderItem[]; summary: string };
export type Refusal = {
  status: number;
  error:
    | 'bad_request'
    | 'empty'
    | 'too_many'
    | 'not_found'
    | 'sales_closed'
    | 'currency_unsupported'
    | 'clips_unavailable'
    | 'price_changed';
  clips?: string[];
  totalCents?: number;
};

/** A cart holds 1 to this many distinct clips. */
export const MAX_CLIPS = 200;
/** The Checkout Session and its Pix code last this long (Stripe's minimum for a session). */
export const SESSION_SECONDS = 1800;
/** Added to the session's expires_at: Stripe measures the 30 minutes from its own creation time, which comes after
 * ours (network, clock skew), and refuses a session that would expire sooner. */
export const SESSION_SLACK_SECONDS = 120;
/** order_items.label's limit in the database. */
const LABEL_MAX = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The event id of a request body, or null when it has none that could be looked up. */
export function eventIdOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const v = (body as Record<string, unknown>).event;
  return typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null;
}

const refuse = (status: number, error: Refusal['error'], extra: Partial<Refusal> = {}) => ({
  refusal: { status, error, ...extra } as Refusal,
});

function label(text: string): string {
  return text.length <= LABEL_MAX ? text : text.slice(0, LABEL_MAX - 1) + '…';
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function planOrder(
  body: unknown,
  event: SaleEvent | null,
  games: SaleGame[],
  now: Date,
): { order: Planned } | { refusal: Refusal } {
  // The body: { event: uuid, clips: uuid[], expectedCents: integer }.
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return refuse(400, 'bad_request');
  const b = body as Record<string, unknown>;
  if (b.clips === undefined || b.clips === null || (Array.isArray(b.clips) && b.clips.length === 0)) {
    return refuse(400, 'empty');
  }
  if (!Array.isArray(b.clips) || !b.clips.every((c) => typeof c === 'string' && UUID.test(c))) {
    return refuse(400, 'bad_request');
  }
  const picked = [...new Set((b.clips as string[]).map((c) => c.toLowerCase()))];
  if (picked.length > MAX_CLIPS) return refuse(400, 'too_many');
  const eventId = eventIdOf(b);
  if (eventId === null) return refuse(400, 'bad_request');
  const expected = b.expectedCents;
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) return refuse(400, 'bad_request');

  // The event: public, with its files, on sale, in BRL.
  if (event === null || event.id.toLowerCase() !== eventId) return refuse(404, 'not_found');
  if (event.state === 'closed' && event.filesDeletedAt === null) return refuse(410, 'sales_closed');
  if (event.state !== 'published' || event.filesDeletedAt !== null) return refuse(404, 'not_found');
  const end = event.salesEndAt === null ? NaN : Date.parse(event.salesEndAt);
  if (Number.isNaN(end) || end <= now.getTime() || !(event.prices.clipCents > 0)) return refuse(410, 'sales_closed');
  if (event.currency.toLowerCase() !== 'brl') return refuse(400, 'currency_unsupported');

  // The clips: every one among the event's published clips (of published games).
  const onSale = new Set(games.flatMap((g) => g.clips.map((c) => c.id.toLowerCase())));
  const missing = picked.filter((c) => !onSale.has(c));
  if (missing.length > 0) return refuse(409, 'clips_unavailable', { clips: missing });

  // The price, as the page works it out.
  const q = quote(
    picked,
    games.map((g) => ({ id: g.id, clips: g.clips.map((c) => c.id.toLowerCase()), gameCents: g.gameCents })),
    event.prices,
  );
  if (q.totalCents !== expected) return refuse(409, 'price_changed', { totalCents: q.totalCents });

  // The items, in page order (game position, then clip position): a whole game at its price, a loose clip at its
  // share of what the loose clips cost together; the last loose clip takes the rounding, so the items add up to the
  // total.
  const whole = new Set(q.wholeGames);
  const loose = new Set(q.looseClips);
  const ordered = [...games].sort((x, y) => x.position - y.position);
  const gameItems: OrderItem[] = [];
  const looseClips: { gameId: string; label: string; clipId: string }[] = [];
  for (const g of ordered) {
    if (whole.has(g.id)) {
      const price = g.gameCents ?? event.prices.gameCents ?? 0;
      gameItems.push({ kind: 'game', clipId: null, gameId: g.id, label: label(`Jogo: ${g.name}`), priceCents: price });
    }
    for (const c of [...g.clips].sort((x, y) => x.position - y.position)) {
      const id = c.id.toLowerCase();
      if (!loose.has(id)) continue;
      const name = c.name !== null && c.name.trim() !== '' ? c.name.trim() : `Clipe ${c.position}`;
      looseClips.push({ gameId: g.id, clipId: id, label: label(`${g.name} · ${name}`) });
    }
  }
  const gamesCents = gameItems.reduce((s, i) => s + i.priceCents, 0);
  const share = q.totalCents - gamesCents;
  if (looseClips.length !== q.looseClips.length || share < 0 || (looseClips.length === 0 && share !== 0)) {
    throw new Error('checkout: items do not match the quote');
  }
  const each = looseClips.length === 0 ? 0 : Math.floor(share / looseClips.length);
  const clipItems: OrderItem[] = looseClips.map((c, i) => ({
    kind: 'clip',
    clipId: c.clipId,
    gameId: c.gameId,
    label: c.label,
    priceCents: i === looseClips.length - 1 ? share - each * (looseClips.length - 1) : each,
  }));
  // Page order across both kinds.
  const rank = new Map(ordered.map((g, i) => [g.id, i]));
  const items = [...gameItems, ...clipItems].sort((x, y) => rank.get(x.gameId!)! - rank.get(y.gameId!)!);

  const parts: string[] = [];
  if (clipItems.length > 0) parts.push(plural(clipItems.length, 'clipe', 'clipes'));
  if (gameItems.length > 0) parts.push(plural(gameItems.length, 'jogo', 'jogos'));

  return {
    order: {
      subtotalCents: picked.length * event.prices.clipCents,
      totalCents: q.totalCents,
      items,
      summary: parts.join(' e '),
    },
  };
}

/** The Checkout Session for an order (the argument of stripe.checkout.sessions.create). */
export function sessionParams(a: {
  orderId: string;
  code: string;
  eventName: string;
  summary: string;
  totalCents: number;
  siteUrl: string;
  now: Date;
}): Stripe.Checkout.SessionCreateParams {
  const site = a.siteUrl.replace(/\/+$/, '');
  return {
    // stripe@23 (API 2026-11-18): Embedded Checkout is 'embedded_page', and the payment methods are
    // allowed_payment_method_types (payment_method_types is no longer a session parameter).
    ui_mode: 'embedded_page',
    redirect_on_completion: 'never',
    mode: 'payment',
    allowed_payment_method_types: ['card', 'pix'],
    currency: 'brl',
    customer_creation: 'if_required',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: 'brl',
          unit_amount: a.totalCents,
          product_data: { name: `${a.eventName} · ${a.summary}` },
        },
      },
    ],
    // Stripe refuses a session that expires sooner than 30 minutes after it creates it, by its own clock: rounded up,
    // plus a margin. The Pix code still lasts exactly 30 minutes.
    expires_at: Math.ceil(a.now.getTime() / 1000) + SESSION_SECONDS + SESSION_SLACK_SECONDS,
    payment_method_options: { pix: { expires_after_seconds: SESSION_SECONDS } },
    metadata: { order_id: a.orderId },
    payment_intent_data: {
      description: `Reprize · ${a.eventName} · seus clipes: ${site}/orders/${a.code}`,
      metadata: { order_id: a.orderId },
    },
  };
}

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** A new order code: 22 characters [0-9A-Za-z], uniform (bytes of 248 or more are dropped, so no modulo bias). */
export function newCode(): string {
  let out = '';
  while (out.length < 22) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 248 && out.length < 22) out += ALPHABET[byte % 62];
    }
  }
  return out;
}
