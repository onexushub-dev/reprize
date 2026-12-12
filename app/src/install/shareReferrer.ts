import * as Application from 'expo-application';
import { Platform } from 'react-native';

import { track } from '../analytics';
import { kv } from '../data/mmkv';

const CHECKED_KEY = 'install.shareReferrerChecked';
const FAILURES_KEY = 'install.shareReferrerFailures';
const PENDING_KEY = 'install.pendingShare';
/** Launches whose reads all failed before the referrer is given up. */
const MAX_FAILED_LAUNCHES = 5;
/** Right after the install the Play Store is often still busy: one more try after this wait, in the same launch. */
const RETRY_MS = 3000;
/** Only an install this young can carry a link: an update reaching an old install never opens anything. */
const MAX_INSTALL_AGE_MS = 24 * 60 * 60 * 1000;
/** The Play Store has no referrer API: it will not gain one, so asking again is pointless. */
const UNAVAILABLE = 'ERR_APPLICATION_INSTALL_REFERRER_UNAVAILABLE';
const CODE_PATTERN = /^[0-9A-Za-z]{22}$/;

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The raw value of `share` in a Play install referrer (possibly percent-encoded once or twice); null without one. */
function rawShare(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  // Decoded twice: a referrer encoded twice reads like one encoded once, and a base62 code is not changed by it.
  for (const pair of decode(decode(referrer)).split('&')) {
    const i = pair.indexOf('=');
    if (i > 0 && pair.slice(0, i) === 'share') {
      const value = decode(pair.slice(i + 1));
      return value === '' ? null : value;
    }
  }
  return null;
}

/** The recording code in a Play install referrer (`share=CODE&utm_source=...`); null when there is none or it is not 22 letters and digits. */
export function shareCodeFromReferrer(referrer: string | null | undefined): string | null {
  const value = rawShare(referrer);
  return value !== null && CODE_PATTERN.test(value) ? value : null;
}

/** A code waiting to be opened: read from the install, or put back after an offline failure. Never logged or tracked. */
export function takePendingShare(): string | null {
  try {
    const code = kv.getString(PENDING_KEY);
    if (code === undefined) return null;
    kv.delete(PENDING_KEY);
    return code;
  } catch {
    return null;
  }
}

export function keepPendingShare(code: string): void {
  try {
    kv.set(PENDING_KEY, code);
  } catch {
    // the recording is still in the link the player came from
  }
}

export function dropPendingShare(): void {
  try {
    kv.delete(PENDING_KEY);
  } catch {
    // nothing to drop
  }
}

function markChecked(): void {
  try {
    kv.set(CHECKED_KEY, 'true');
  } catch {
    // read again next time at worst
  }
}

type Read = { ok: true; referrer: string | null } | { ok: false; reason: string };

async function ask(): Promise<Read> {
  try {
    return { ok: true, referrer: await Application.getInstallReferrerAsync() };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return { ok: false, reason: typeof code === 'string' ? code : 'unknown' };
  }
}

function countFailure(failures: number): void {
  track('share_install_link', { source: 'install_referrer', outcome: 'failed' });
  if (failures + 1 >= MAX_FAILED_LAUNCHES) markChecked();
  else {
    try {
      kv.set(FAILURES_KEY, String(failures + 1));
    } catch {
      // counted again next time
    }
  }
}

/**
 * Android: the Play install referrer may carry the recording a player opened before installing. Its own reader and mark,
 * apart from the partner reader (whose mark the store build sets at the first open). Only an install under 24 hours old
 * is read; the code is kept in `install.pendingShare` until it opens. Never throws.
 */
export async function readShareReferrer(deps: { now?: () => number } = {}): Promise<void> {
  if (Platform.OS !== 'android') return;
  const now = deps.now ?? Date.now;
  let failures = 0;
  try {
    if (kv.getString(CHECKED_KEY) !== undefined) return;
    failures = Number(kv.getString(FAILURES_KEY) ?? '0') || 0;
  } catch {
    return;
  }
  try {
    const installedAt = await Application.getInstallationTimeAsync();
    if (now() - installedAt.getTime() > MAX_INSTALL_AGE_MS) {
      markChecked();
      return;
    }
  } catch {
    countFailure(failures);
    return;
  }
  let read = await ask();
  if (!read.ok && read.reason !== UNAVAILABLE) {
    await new Promise((r) => setTimeout(r, RETRY_MS));
    read = await ask();
  }
  if (!read.ok) {
    if (read.reason === UNAVAILABLE) markChecked();
    else countFailure(failures);
    return;
  }
  markChecked();
  const code = shareCodeFromReferrer(read.referrer);
  if (code !== null) {
    keepPendingShare(code);
    return;
  }
  track('share_install_link', { source: 'install_referrer', outcome: rawShare(read.referrer) === null ? 'none' : 'invalid' });
}
