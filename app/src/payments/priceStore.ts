import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { NO_PRICES, type Prices } from './prices';

/** Coming back to the app asks again after this long (a price or the trial can change; the SDK keeps its own cache). */
const STALE_MS = 10 * 60 * 1000;

let current: Prices = NO_PRICES;
const listeners = new Set<() => void>();

function set(next: Prices): void {
  current = next;
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const now = () => current;

/** The store's prices, kept up to date; empty until they are read (offline, no key). */
export function usePrices(): Prices {
  return useSyncExternalStore(subscribe, now);
}

/**
 * Reads the prices at launch, on coming back to the app and when the plan changes (a first purchase ends the trial).
 * A failed read keeps the last ones. Returns the cleanup.
 */
export function startPrices(
  client: { prices(): Promise<Prices | null> },
  plan: { subscribe(fn: () => void): () => void; getSnapshot(): { proActive: boolean } },
): () => void {
  let readAt = 0;
  let alive = true;
  const read = async () => {
    const prices = await client.prices().catch(() => null);
    if (prices === null || !alive) return;
    readAt = Date.now();
    set(prices);
  };
  void read();
  let pro = plan.getSnapshot().proActive;
  const stopPlan = plan.subscribe(() => {
    const next = plan.getSnapshot().proActive;
    if (next === pro) return;
    pro = next;
    void read();
  });
  const app = AppState.addEventListener('change', (next) => {
    if (next === 'active' && Date.now() - readAt > STALE_MS) void read();
  });
  return () => {
    alive = false;
    stopPlan();
    app.remove();
  };
}

/** Tests only. */
export function setPricesForTest(prices: Prices): void {
  set(prices);
}
