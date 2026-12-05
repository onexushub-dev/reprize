-- The Stripe webhook finds the order of a refund (charge.refunded) by its payment intent.
create index orders_payment_intent_idx on public.orders (stripe_payment_intent);
