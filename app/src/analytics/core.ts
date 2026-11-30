import type { KV } from '../data/repo';
import type { EventArgs, EventName } from './events';

export type Props = Record<string, string | number | boolean>;

/** The only thing the app needs from a vendor SDK; src/analytics/posthogAdapter.ts is the one real implementation. */
export interface AnalyticsAdapter {
  capture(name: string, props?: Props): void;
  /** A screen view (`$screen`), by route pattern only. */
  screen?(name: string): void;
  /** A handled error; the vendor adapter sends its type and stack only (scrub.ts). */
  exception?(error: unknown, props: Props): void;
  /** Mirrors the opt-out into the SDK, so its own lifecycle events stop too. */
  setEnabled?(on: boolean): void;
}

export interface Analytics {
  track<E extends EventName>(name: E, ...props: EventArgs<E>): void;
  setEnabled(on: boolean): void;
  isEnabled(): boolean;
  installId(): string;
  /** A screen view, by route pattern (`clip/[id]`), never by the ids in the URL. */
  screen(name: string): void;
  /** An error the app handled: where, its closed code when it has one, its type and stack. */
  reportError(area: ErrorArea, error: unknown): void;
  /** Starts a new session: the per-session caps count from zero again. */
  startSession(): void;
}

export type ErrorArea = 'camera' | 'recording' | 'export' | 'focus' | 'ball' | 'account' | 'sharing' | 'payments' | 'screen';

/** Error reports per run, not per session: a loop of returns to the app starts a session each time. */
const ERROR_CAP = 20;
const CODE = /^[A-Z][A-Z0-9_]{2,39}$/;

function errorCodeOf(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' && CODE.test(code) ? code : undefined;
}

const ID_KEY = 'analytics.installId';
const ENABLED_KEY = 'analytics.enabled';

const DEFAULT_CAP = 20;
// Screen views: enough for a long evening of browsing clips, bounded all the same.
const SCREEN_CAP = 100;
// A busy evening can legitimately save and miss many clips; these two get more room before the cap drops a send.
const CAPS: Partial<Record<EventName, number>> = { clip_saved: 50, trigger_failed: 50 };

/**
 * Anonymous analytics core: owns the install id, the opt-out, the per-session cap and the guarantee that analytics
 * never throws into the app. Storage and the vendor are injected so tests run without either.
 */
export function createAnalytics(o: { adapter: AnalyticsAdapter; kv: KV; newId: () => string }): Analytics {
  const { adapter, kv, newId } = o;
  // Kept in memory too, so a storage that fails still gives a stable id and a working opt-out for this run.
  let id: string | null = null;
  let enabled: boolean | null = null;
  let counts = new Map<EventName, number>();
  let screens = 0;
  let errors = 0;

  function isEnabled(): boolean {
    if (enabled === null) {
      try {
        enabled = kv.getString(ENABLED_KEY) !== 'false';
      } catch {
        enabled = true;
      }
    }
    return enabled;
  }

  function installId(): string {
    if (id) return id;
    try {
      id = kv.getString(ID_KEY) ?? null;
    } catch {
      id = null;
    }
    if (!id) {
      id = newId();
      try {
        kv.set(ID_KEY, id);
      } catch {
        // not saved: this run keeps the id, the next one makes another
      }
    }
    return id;
  }

  return {
    track(name, ...args) {
      try {
        if (!isEnabled()) return;
        const sent = counts.get(name) ?? 0;
        if (sent >= (CAPS[name] ?? DEFAULT_CAP)) return;
        counts.set(name, sent + 1);
        adapter.capture(name, args[0] as Props | undefined);
      } catch {
        // analytics must never reach the app
      }
    },
    screen(name) {
      try {
        if (!isEnabled() || screens >= SCREEN_CAP || !adapter.screen) return;
        screens += 1;
        adapter.screen(name);
      } catch {
        // analytics must never reach the app
      }
    },
    reportError(area, error) {
      try {
        if (!isEnabled() || errors >= ERROR_CAP || !adapter.exception) return;
        errors += 1;
        const code = errorCodeOf(error);
        adapter.exception(error, code === undefined ? { area } : { area, code });
      } catch {
        // analytics must never reach the app
      }
    },
    setEnabled(on) {
      enabled = on;
      try {
        if (adapter.setEnabled) adapter.setEnabled(on);
      } catch {
        // the SDK keeps its own state; ours still gates every send
      }
      try {
        kv.set(ENABLED_KEY, on ? 'true' : 'false');
      } catch {
        // kept in memory for this run
      }
    },
    isEnabled,
    installId,
    startSession() {
      counts = new Map();
      screens = 0;
    },
  };
}
