import { useSyncExternalStore } from 'react';

import { setMicMuted as setNativeMicMuted } from '../../modules/replay-camera';
import { diag } from '../diag/diagLog';

/**
 * The microphone mute (2026-12-02), one switch for the setup screen and the recording: muted, the clips get silence in
 * place of the sound (the voice command still hears). Not saved: the app always opens with the microphone on, so a
 * mute forgotten from another day never takes a game's sound by surprise; within the app it stays as the player left it.
 */
let muted = false;
const listeners = new Set<() => void>();

export function micMuted(): boolean {
  return muted;
}

export function setMicMuted(next: boolean): void {
  if (next === muted) return;
  muted = next;
  setNativeMicMuted(next);
  diag(next ? 'microfone: mutado' : 'microfone: ligado');
  listeners.forEach((listener) => listener());
}

export function subscribeMicMuted(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMicMuted(): boolean {
  return useSyncExternalStore(subscribeMicMuted, micMuted);
}

// The native side outlives a JS reload: start it from the same state as this switch.
setNativeMicMuted(false);
