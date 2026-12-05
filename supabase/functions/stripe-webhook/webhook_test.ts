// deno test supabase/functions/stripe-webhook/
import { deepStrictEqual as assertEquals, doesNotThrow } from 'node:assert/strict';

import async_failed from './fixtures/async_failed.json' with { type: 'json' };
import async_succeeded from './fixtures/async_succeeded.json' with { type: 'json' };
import charge_refunded_full from './fixtures/charge_refunded_full.json' with { type: 'json' };
import charge_refunded_partial from './fixtures/charge_refunded_partial.json' with { type: 'json' };
import completed_amount_mismatch from './fixtures/completed_amount_mismatch.json' with { type: 'json' };
import completed_card_paid from './fixtures/completed_card_paid.json' with { type: 'json' };
import completed_pix_unpaid from './fixtures/completed_pix_unpaid.json' with { type: 'json' };
import expired from './fixtures/expired.json' with { type: 'json' };
import { type Change, decide, orderIdOf, type StoredOrder, type WebhookEvent } from './webhook.ts';

const ORDER_ID = '0b6f3c2e-5a1d-4c8e-9f7a-2d4e6b8c0a12';

const FIXTURES: Record<string, unknown> = {
  async_failed,
  async_succeeded,
  charge_refunded_full,
  charge_refunded_partial,
  completed_amount_mismatch,
  completed_card_paid,
  completed_pix_unpaid,
  expired,
};

/** A fresh copy of a trimmed Stripe event. */
function fixture(name: string): WebhookEvent {
  return structuredClone(FIXTURES[name]) as WebhookEvent;
}

/** A copy of a fixture with its session (or charge) changed. */
function withObject(name: string, extra: Record<string, unknown>): WebhookEvent {
  const e = fixture(name);
  return { ...e, data: { object: { ...e.data.object, ...extra } } };
}

function order(extra: Partial<StoredOrder> = {}): StoredOrder {
  return {
    id: ORDER_ID,
    state: 'pending',
    totalCents: 3600,
    currency: 'brl',
    sessionId: 'cs_test_card0001',
    ...extra,
  };
}
const pixOrder = (extra: Partial<StoredOrder> = {}) => order({ sessionId: 'cs_test_pix00001', ...extra });

const ignored = (c: Change) => (c.kind === 'ignore' ? c.reason : `not ignored: ${c.kind}`);

Deno.test('orderIdOf reads metadata.order_id of a session, null for charges and odd values', () => {
  assertEquals(orderIdOf(fixture('completed_card_paid')), ORDER_ID);
  assertEquals(orderIdOf(fixture('expired')), ORDER_ID);
  assertEquals(orderIdOf(fixture('charge_refunded_full')), null);
  assertEquals(orderIdOf(withObject('completed_card_paid', { metadata: {} })), null);
  assertEquals(orderIdOf(withObject('completed_card_paid', { metadata: null })), null);
  // Never sent to the database as is: not a uuid.
  assertEquals(orderIdOf(withObject('completed_card_paid', { metadata: { order_id: "x' or 1=1" } })), null);
  assertEquals(
    orderIdOf(withObject('completed_card_paid', { metadata: { order_id: ORDER_ID.toUpperCase() } })),
    ORDER_ID,
  );
});

Deno.test('card paid unlocks a pending order', () => {
  assertEquals(decide(fixture('completed_card_paid'), order()), {
    kind: 'paid',
    orderId: ORDER_ID,
    email: 'ana@example.com',
    paymentIntent: 'pi_3QxCard0001',
  });
});

Deno.test('paid takes customer_email when customer_details has none', () => {
  const e = withObject('completed_card_paid', { customer_details: null, customer_email: 'carla@example.com' });
  assertEquals(decide(e, order()), {
    kind: 'paid',
    orderId: ORDER_ID,
    email: 'carla@example.com',
    paymentIntent: 'pi_3QxCard0001',
  });
});

Deno.test('a paid session without any email still unlocks, with an empty email', () => {
  const e = withObject('completed_card_paid', { customer_details: null, customer_email: null });
  assertEquals(decide(e, order()), { kind: 'paid', orderId: ORDER_ID, email: '', paymentIntent: 'pi_3QxCard0001' });
});

Deno.test('an expanded payment intent gives its id', () => {
  const e = withObject('completed_card_paid', { payment_intent: { id: 'pi_3QxCard0001', object: 'payment_intent' } });
  assertEquals(decide(e, order()), {
    kind: 'paid',
    orderId: ORDER_ID,
    email: 'ana@example.com',
    paymentIntent: 'pi_3QxCard0001',
  });
});

Deno.test('pix completed but unpaid only stores the email', () => {
  assertEquals(decide(fixture('completed_pix_unpaid'), pixOrder()), {
    kind: 'email',
    orderId: ORDER_ID,
    email: 'bruno@example.com',
  });
});

Deno.test('pix completed and unpaid without an email changes nothing', () => {
  const e = withObject('completed_pix_unpaid', { customer_details: null, customer_email: null });
  assertEquals(ignored(decide(e, pixOrder())), 'no_email');
});

Deno.test('pix confirmed later unlocks', () => {
  assertEquals(decide(fixture('async_succeeded'), pixOrder()), {
    kind: 'paid',
    orderId: ORDER_ID,
    email: 'bruno@example.com',
    paymentIntent: 'pi_3QxPix00001',
  });
});

Deno.test('pix confirmed after the session expired still unlocks', () => {
  assertEquals(decide(fixture('async_succeeded'), pixOrder({ state: 'expired' })), {
    kind: 'paid',
    orderId: ORDER_ID,
    email: 'bruno@example.com',
    paymentIntent: 'pi_3QxPix00001',
  });
});

Deno.test('a paid event on an order already paid or refunded changes nothing', () => {
  assertEquals(ignored(decide(fixture('async_succeeded'), pixOrder({ state: 'paid' }))), 'already_paid');
  assertEquals(ignored(decide(fixture('completed_card_paid'), order({ state: 'refunded' }))), 'already_refunded');
});

Deno.test('failed or expired session expires a pending order', () => {
  assertEquals(decide(fixture('async_failed'), pixOrder()), { kind: 'expired', orderId: ORDER_ID });
  assertEquals(decide(fixture('expired'), order()), { kind: 'expired', orderId: ORDER_ID });
});

Deno.test('failed or expired session on a paid order changes nothing', () => {
  assertEquals(decide(fixture('async_failed'), pixOrder({ state: 'paid' })).kind, 'ignore');
  assertEquals(decide(fixture('expired'), order({ state: 'paid' })).kind, 'ignore');
  assertEquals(decide(fixture('expired'), order({ state: 'expired' })).kind, 'ignore');
  assertEquals(decide(fixture('expired'), order({ state: 'refunded' })).kind, 'ignore');
});

Deno.test('amount or currency that does not match never unlocks', () => {
  assertEquals(ignored(decide(fixture('completed_amount_mismatch'), order())), 'amount_mismatch');
  assertEquals(ignored(decide(fixture('completed_card_paid'), order({ totalCents: 3601 }))), 'amount_mismatch');
  assertEquals(ignored(decide(withObject('completed_card_paid', { currency: 'usd' }), order())), 'amount_mismatch');
  assertEquals(ignored(decide(withObject('completed_card_paid', { amount_total: null }), order())), 'amount_mismatch');
  assertEquals(ignored(decide(fixture('async_succeeded'), pixOrder({ totalCents: 1 }))), 'amount_mismatch');
  assertEquals(
    ignored(decide(fixture('async_succeeded'), pixOrder({ state: 'expired', totalCents: 1 }))),
    'amount_mismatch',
  );
  // The currency is compared without case.
  assertEquals(decide(withObject('completed_card_paid', { currency: 'BRL' }), order()).kind, 'paid');
});

Deno.test('a session marked anything but paid never unlocks', () => {
  const e = withObject('async_succeeded', { payment_status: 'unpaid' });
  assertEquals(decide(e, pixOrder()).kind, 'ignore');
  const free = withObject('completed_card_paid', { payment_status: 'no_payment_required' });
  assertEquals(decide(free, order()).kind !== 'paid', true);
});

Deno.test("session that is not the order's changes nothing", () => {
  for (const name of ['completed_card_paid', 'completed_pix_unpaid', 'async_succeeded', 'async_failed', 'expired']) {
    assertEquals(ignored(decide(fixture(name), order({ sessionId: 'cs_test_other' }))), 'session_mismatch', name);
    assertEquals(ignored(decide(fixture(name), order({ sessionId: null }))), 'session_mismatch', name);
  }
});

Deno.test('unknown order changes nothing and does not throw', () => {
  for (const name of ['completed_card_paid', 'completed_pix_unpaid', 'async_succeeded', 'async_failed', 'expired']) {
    doesNotThrow(() => decide(fixture(name), null));
    assertEquals(ignored(decide(fixture(name), null)), 'unknown_order', name);
  }
});

Deno.test('completed unpaid after the order is already paid changes nothing', () => {
  assertEquals(decide(fixture('completed_pix_unpaid'), pixOrder({ state: 'paid' })).kind, 'ignore');
  assertEquals(decide(fixture('completed_pix_unpaid'), pixOrder({ state: 'expired' })).kind, 'ignore');
});

Deno.test('full refund refunds the order of its payment intent', () => {
  assertEquals(decide(fixture('charge_refunded_full'), null), { kind: 'refunded', paymentIntent: 'pi_3QxCard0001' });
  // amount_refunded reaching amount is a full refund even if refunded is not set.
  const e = withObject('charge_refunded_full', { refunded: false });
  assertEquals(decide(e, null), { kind: 'refunded', paymentIntent: 'pi_3QxCard0001' });
});

Deno.test('partial refund changes nothing', () => {
  assertEquals(ignored(decide(fixture('charge_refunded_partial'), null)), 'partial_refund');
});

Deno.test('a refund without a payment intent changes nothing', () => {
  assertEquals(
    ignored(decide(withObject('charge_refunded_full', { payment_intent: null }), null)),
    'no_payment_intent',
  );
});

Deno.test('other event types change nothing', () => {
  const e = { ...fixture('completed_card_paid'), type: 'checkout.session.created' };
  assertEquals(ignored(decide(e, order())), 'unhandled_type');
  assertEquals(ignored(decide({ type: 'payment_intent.succeeded', data: { object: {} } }, null)), 'unhandled_type');
});
