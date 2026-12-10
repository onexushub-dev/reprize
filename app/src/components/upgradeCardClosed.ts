import { useSyncExternalStore } from 'react';

/** The PRO card closed by the player: gone from every recording until the app opens again (2026-12-10), so never saved. */
let closed = false;
const listeners = new Set<() => void>();

export function setUpgradeCardClosed(next: boolean): void {
  if (closed === next) return;
  closed = next;
  listeners.forEach((fn) => fn());
}

export function useUpgradeCardClosed(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => closed,
  );
}
