import * as Application from 'expo-application';
import { AppState, Platform } from 'react-native';

import { track } from '../analytics';
import { kv } from '../data/mmkv';
import { payments, paymentsClient } from '../payments';
import { codeFromReferrer } from './code';
import { type ApplyResult, type Attribution, createPartnerStore, type PartnerSource } from './store';

export type { ApplyResult, Attribution, PartnerSource } from './store';

const OWNER_KEY = 'partner.owner';
const ANONYMOUS_PREFIX = '$RCAnonymousID:';
/** Tolerance between this phone's clock and the store's purchase dates. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function readOwner(): { id: string; appliedAt: number } | null {
  try {
    const raw = kv.getString(OWNER_KEY);
    return raw === undefined ? null : (JSON.parse(raw) as { id: string; appliedAt: number });
  } catch {
    return null;
  }
}

/**
 * The attribution belongs to the install but RevenueCat attributes belong to a customer: they are written only for the
 * customer who applied the code, or the account an anonymous customer signed in to (RevenueCat moves its purchases there).
 */
async function writeAttributes(a: Attribution): Promise<void> {
  if (!a.offering) return;
  const id = await paymentsClient.appUserId();
  if (id === null) return;
  const owner = readOwner();
  const same = owner?.appliedAt === a.appliedAt;
  if (same && owner.id !== id && !owner.id.startsWith(ANONYMOUS_PREFIX)) return;
  if (!same || owner.id !== id) {
    try {
      kv.set(OWNER_KEY, JSON.stringify({ id, appliedAt: a.appliedAt }));
    } catch {
      // claimed again at the next write
    }
  }
  await paymentsClient.setPartner(a.code, a.source, a.offering, a.appliedAt);
}

/** App-wide partner attribution: valid codes are written to RevenueCat as customer attributes (and again at every start). */
export const partner = createPartnerStore({
  kv,
  directory: () => paymentsClient.partners(),
  now: () => Date.now(),
  onValid: (a) => void writeAttributes(a).catch(() => {}),
});

/** A code is reported once per launch: a start and a link can both confirm the same one. */
const announced = new Set<string>();
function announce(code: string, source: PartnerSource): void {
  if (announced.has(code)) return;
  announced.add(code);
  track('partner_code_applied', { code, source });
  // A link or the typed field already shows what the code gives; a code from the install arrives in silence.
  if (source === 'install_referrer') setOfferDue(true);
}

const OFFER_KEY = 'partner.offerDue';
const offerListeners = new Set<() => void>();

function setOfferDue(due: boolean): void {
  try {
    if (due) kv.set(OFFER_KEY, 'true');
    else kv.delete(OFFER_KEY);
  } catch {
    // at worst the offer shows again, or not at all
  }
  offerListeners.forEach((fn) => fn());
}

/**
 * The discount screen is owed to a player whose code came with the install (Android): due until it is shown, across
 * launches, and only while the code still gives a discount to someone without PRO.
 */
export function partnerOfferDue(): boolean {
  let due = false;
  try {
    due = kv.getString(OFFER_KEY) !== undefined;
  } catch {
    return false;
  }
  return due && partner.active() !== null && !payments.getSnapshot().proActive;
}

/** The discount screen is being shown: it is no longer owed. */
export function takePartnerOffer(): void {
  setOfferDue(false);
}

export function subscribePartnerOffer(fn: () => void): () => void {
  offerListeners.add(fn);
  const unsubscribe = partner.subscribe(fn);
  return () => {
    offerListeners.delete(fn);
    unsubscribe();
  };
}

/** A code from a link, the install referrer or the typed field. Reports the result; a customer who has PRO never applies one. */
export async function applyPartnerCode(raw: string, source: PartnerSource): Promise<ApplyResult> {
  // A fresh read, not getSnapshot(): at a cold start the store still holds the empty snapshot, and a subscriber opening a
  // partner link must not get a code (it would also re-attribute their renewals to the partner).
  const { proActive } = await payments.refresh();
  const result = await partner.apply(raw, source, { blocked: proActive });
  if (result === 'applied') {
    const code = partner.current()?.code;
    if (code) announce(code, source);
  } else if (result === 'invalid' || result === 'locked') {
    track('partner_code_rejected', { source, reason: result });
  }
  return result;
}

const REFERRER_KEY = 'partner.referrerChecked';
const REFERRER_FAILURES_KEY = 'partner.referrerFailures';
/** Launches whose reads all failed before the referrer is given up. */
const REFERRER_MAX_FAILED_LAUNCHES = 5;
/** Right after the install the Play Store is often still busy: one more try after this wait, in the same launch. */
const REFERRER_RETRY_MS = 3000;
/** The Play Store has no referrer API: it will not gain one, so asking again is pointless. */
const REFERRER_UNAVAILABLE = 'ERR_APPLICATION_INSTALL_REFERRER_UNAVAILABLE';

type ReferrerRead = { ok: true; referrer: string | null } | { ok: false; reason: string };

async function askReferrer(): Promise<ReferrerRead> {
  try {
    return { ok: true, referrer: await Application.getInstallReferrerAsync() };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return { ok: false, reason: typeof code === 'string' ? code : 'unknown' };
  }
}

function markReferrerRead(): void {
  try {
    kv.set(REFERRER_KEY, 'true');
  } catch {
    // read again next time at worst
  }
}

/**
 * Android: the Play install referrer carries the code from the store link. It is read at the first run and kept as read
 * only once the Play Store answered: a busy Play Store right after the install is asked again a moment later, then at the
 * next launches, so the code is not lost.
 */
async function readInstallReferrer(): Promise<void> {
  if (Platform.OS !== 'android') return;
  let failures = 0;
  try {
    if (kv.getString(REFERRER_KEY) !== undefined) return;
    failures = Number(kv.getString(REFERRER_FAILURES_KEY) ?? '0') || 0;
  } catch {
    return;
  }
  let read = await askReferrer();
  if (!read.ok && read.reason !== REFERRER_UNAVAILABLE) {
    await new Promise((r) => setTimeout(r, REFERRER_RETRY_MS));
    read = await askReferrer();
  }
  if (!read.ok) {
    if (read.reason === REFERRER_UNAVAILABLE) {
      markReferrerRead();
      track('partner_referrer_read', { outcome: 'unavailable' });
      return;
    }
    track('partner_referrer_read', { outcome: 'failed', reason: read.reason });
    if (failures + 1 >= REFERRER_MAX_FAILED_LAUNCHES) markReferrerRead();
    else {
      try {
        kv.set(REFERRER_FAILURES_KEY, String(failures + 1));
      } catch {
        // counted again next time
      }
    }
    return;
  }
  markReferrerRead();
  const code = codeFromReferrer(read.referrer);
  track('partner_referrer_read', { outcome: code === null ? 'none' : 'code' });
  if (code !== null) await applyPartnerCode(code, 'install_referrer');
}

/** Fresh from the SDK: unlike the store's snapshot, a failed read is null rather than "no PRO". */
async function readPro(): Promise<boolean | null> {
  try {
    return (await paymentsClient.getSnapshot()).proActive;
  } catch {
    return null;
  }
}

/** Confirms a code that waited for the directory (offline) and reports it once it is valid. */
async function confirmAndAnnounce(): Promise<void> {
  const hadPending = partner.pending();
  const before = partner.current();
  await partner.start({ pro: await readPro() });
  const now = partner.current();
  if (hadPending && now?.status === 'valid' && (before?.status !== 'valid' || before.code !== now.code)) {
    announce(now.code, now.source);
  }
}

/** The app is used again with a code still waiting: asks the directory again, so the player need not restart the app. */
export async function refreshPartner(): Promise<void> {
  if (!partner.pending()) return;
  try {
    await confirmAndAnnounce();
  } catch {
    // the partner discount is an extra: it never stops the app
  }
}

/** Locks a code when the customer's first PRO purchase came after it: from then on the attribution cannot move. */
function settlePurchases(): void {
  const a = partner.active();
  const { proActive, proSince } = payments.getSnapshot();
  if (a && proActive && proSince !== undefined && proSince >= a.appliedAt - CLOCK_SKEW_MS) partner.lock();
}

let listening = false;

/** Once: PRO arriving from the SDK, and the app coming back to the front, both lock a code after a purchase and retry a waiting code. */
function listen(): void {
  if (listening) return;
  listening = true;
  payments.subscribe(settlePurchases);
  AppState.addEventListener('change', (next) => {
    if (next !== 'active') return;
    void (async () => {
      try {
        await payments.refresh();
        settlePurchases();
        await refreshPartner();
      } catch {
        // never reaches the app
      }
    })();
  });
}

/** Once per launch, from the root layout: locks a code after a purchase, confirms a waiting code, reads the install referrer. Never throws. */
export async function startPartner(): Promise<void> {
  try {
    listen();
    // Purchases first: a purchase made on a tier must be locked before the directory can move the attribution.
    await payments.refresh();
    settlePurchases();
    await confirmAndAnnounce();
    await readInstallReferrer();
  } catch {
    // the partner discount is an extra: it never stops the app
  }
}
