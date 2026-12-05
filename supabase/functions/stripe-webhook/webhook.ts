// The webhook's decisions, without IO: which order a Stripe event is about and what it changes. index.ts verifies the
// signature, loads the order, applies the change with guarded updates and records the event.
// Spec: docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md §1.2 and §2.2.
//
// Nothing here unlocks an order unless the session is the order's own, Stripe marks it paid, and its amount and
// currency are exactly the order's.

export type OrderState = 'pending' | 'paid' | 'refunded' | 'expired';

export type StoredOrder = {
  id: string;
  state: OrderState;
  totalCents: number;
  currency: string;
  sessionId: string | null;
};

export type Change =
  | { kind: 'paid'; orderId: string; email: string; paymentIntent: string }
  | { kind: 'email'; orderId: string; email: string }
  | { kind: 'expired'; orderId: string }
  | { kind: 'refunded'; paymentIntent: string }
  | { kind: 'ignore'; reason: string };

/** The part of a Stripe event this module reads. */
export type WebhookEvent = { type: string; data: { object: Record<string, unknown> } };

const SESSION_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** orders.email's limit in the database: a longer one would fail the update on every retry. */
const EMAIL_MAX = 254;

const ignore = (reason: string): Change => ({ kind: 'ignore', reason });

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

/** An id that Stripe may send as a string or, expanded, as an object with an id. */
function idOf(v: unknown): string | null {
  if (typeof v === 'string' && v !== '') return v;
  const id = record(v)?.id;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** The buyer's email from a session: customer_details.email, else customer_email; '' when there is none. */
function emailOf(session: Record<string, unknown>): string {
  for (const v of [record(session.customer_details)?.email, session.customer_email]) {
    if (typeof v === 'string') {
      const email = v.trim();
      if (email !== '' && email.length <= EMAIL_MAX) return email;
    }
  }
  return '';
}

/** The order id a Checkout Session carries in metadata.order_id (lower-case uuid); null for any other object. */
export function orderIdOf(event: WebhookEvent): string | null {
  if (!SESSION_EVENTS.has(event.type)) return null;
  const v = record(record(event.data?.object)?.metadata)?.order_id;
  return typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null;
}

/** "Becomes paid": only from pending or expired, and only when the amount and currency are the order's. */
function paid(session: Record<string, unknown>, order: StoredOrder): Change {
  if (session.payment_status !== 'paid') return ignore('not_paid');
  if (order.state !== 'pending' && order.state !== 'expired') return ignore(`already_${order.state}`);
  const amount = session.amount_total;
  const currency = session.currency;
  if (
    typeof amount !== 'number' || amount !== order.totalCents ||
    typeof currency !== 'string' || currency.toLowerCase() !== order.currency.toLowerCase()
  ) {
    return ignore('amount_mismatch');
  }
  return {
    kind: 'paid',
    orderId: order.id,
    email: emailOf(session),
    paymentIntent: idOf(session.payment_intent) ?? '',
  };
}

function refunded(charge: Record<string, unknown>): Change {
  const amount = charge.amount, back = charge.amount_refunded;
  const full = charge.refunded === true ||
    (typeof amount === 'number' && typeof back === 'number' && amount > 0 && back >= amount);
  if (!full) return ignore('partial_refund');
  const paymentIntent = idOf(charge.payment_intent);
  return paymentIntent === null ? ignore('no_payment_intent') : { kind: 'refunded', paymentIntent };
}

/** What a verified Stripe event changes. `order` is the one orderIdOf named (null if none or not found). */
export function decide(event: WebhookEvent, order: StoredOrder | null): Change {
  const object = record(event.data?.object) ?? {};
  if (event.type === 'charge.refunded') return refunded(object);
  if (!SESSION_EVENTS.has(event.type)) return ignore('unhandled_type');

  if (order === null) return ignore('unknown_order');
  if (order.sessionId === null || object.id !== order.sessionId) return ignore('session_mismatch');

  switch (event.type) {
    case 'checkout.session.completed': {
      if (object.payment_status === 'paid') return paid(object, order);
      // Pix still unpaid: keep the email for the receipt, nothing else.
      if (order.state !== 'pending') return ignore(`already_${order.state}`);
      const email = emailOf(object);
      return email === '' ? ignore('no_email') : { kind: 'email', orderId: order.id, email };
    }
    case 'checkout.session.async_payment_succeeded':
      return paid(object, order);
    default: // async_payment_failed, expired
      return order.state === 'pending' ? { kind: 'expired', orderId: order.id } : ignore(`already_${order.state}`);
  }
}
