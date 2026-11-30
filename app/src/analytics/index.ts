import { randomUUID } from 'expo-crypto';
import Constants from 'expo-constants';

import type { AppExit } from '../../modules/replay-camera/src/ReplayCamera.types';
import { kv } from '../data/mmkv';
import { type AnalyticsAdapter, createAnalytics, type Props } from './core';
import { reportExits } from './exits';
import { createPostHogAdapter } from './posthogAdapter';
import { createSessionSummary } from './session';

// The vendor is chosen at start-up (initAnalytics); until then, and in builds without a key, events go nowhere.
let target: AnalyticsAdapter = { capture: () => {} };
let started = false;

export const analytics = createAnalytics({
  adapter: {
    capture: (name, props) => target.capture(name, props),
    screen: (name) => {
      if (target.screen) target.screen(name);
    },
    exception: (error, props) => {
      if (target.exception) target.exception(error, props);
    },
    setEnabled: (on) => {
      if (target.setEnabled) target.setEnabled(on);
    },
  },
  kv,
  newId: randomUUID,
});

export const track = analytics.track;
export const reportError = analytics.reportError;

/** The frequent small things (zooms, guides, exports...) gathered into one event per session. */
export const sessionSummary = createSessionSummary(analytics);

/** Reads the project key and host from app.config.js (`extra.posthog`); null when the build has none. */
function posthogConfig(): { key: string; host: string } | null {
  const expo = Constants.expoConfig;
  const extra = expo && expo.extra ? (expo.extra.posthog as { key?: string; host?: string } | undefined) : undefined;
  return extra && extra.key && extra.host ? { key: extra.key, host: extra.host } : null;
}

/**
 * Starts analytics once, from the root layout: picks the vendor, begins the first session and sends `app_open` and why the
 * app closed before (`takeExits`: the native module's, injected so tests need no native code).
 */
export function initAnalytics(takeExits: () => AppExit[] = () => []): void {
  if (started) return;
  started = true;
  const config = posthogConfig();
  if (config) {
    // Built on the first event that is actually sent, never before: the SDK talks to the server as soon as it exists, and
    // someone who opted out must not cause a single request.
    let client: AnalyticsAdapter | null = null;
    /** The SDK, built on first use; null when it failed to start (the app goes on without metrics). */
    const sdk = (): AnalyticsAdapter | null => {
      try {
        if (client === null) client = createPostHogAdapter({ ...config, installId: analytics.installId() });
      } catch {
        return null;
      }
      return client;
    };
    target = {
      capture(name, props) {
        const c = sdk();
        if (c !== null) c.capture(name, props);
      },
      screen(name) {
        const c = sdk();
        if (c !== null && c.screen) c.screen(name);
      },
      exception(error, props) {
        const c = sdk();
        if (c !== null && c.exception) c.exception(error, props);
      },
      // Only an SDK that already exists is told: opting out must not be what starts it.
      setEnabled(on) {
        if (client !== null && client.setEnabled) client.setEnabled(on);
      },
    };
  }
  analytics.startSession();
  sessionSummary.start();
  analytics.track('app_open', { cold_start: true });
  reportExits({
    enabled: analytics.isEnabled,
    take: takeExits,
    exit: (event) => analytics.track('app_exit', event),
    exception: (props) => target.capture('$exception', props as Props),
  });
}
