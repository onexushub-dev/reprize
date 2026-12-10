import type { PurchasesOffering, PurchasesPackage } from 'react-native-purchases';

import type { PartnerOffering } from './types';

/** What PRO costs, as the store writes it ("R$ 14,90"). `trialDays`: only while this person can still have the free trial. */
export type PlanPrices = { monthly: string; annual: string; trialDays?: number };

/** Every price the app shows before a paywall. A missing one is never made up: the button goes without it. */
export type Prices = { pro?: PlanPrices; pass?: string; tiers: Record<string, PlanPrices> };

export const NO_PRICES: Prices = { tiers: {} };

const UNIT_DAYS: Record<string, number> = { DAY: 1, WEEK: 7, MONTH: 30, YEAR: 365 };

function days(unit: string, count: number): number | undefined {
  const of = UNIT_DAYS[unit];
  return of === undefined || !(count > 0) ? undefined : of * count;
}

/**
 * The free days `pack` would give this person. Android lists the free phase only for who can have it; the App Store
 * lists the offer to everyone, so there `eligible` (asked to the store) decides. In doubt, no trial is promised.
 */
function trialOf(pack: PurchasesPackage, os: string, eligible: ReadonlySet<string>): number | undefined {
  const product = pack.product;
  if (os === 'android') {
    const option = product.defaultOption;
    const period = option && option.freePhase ? option.freePhase.billingPeriod : undefined;
    return period ? days(period.unit, period.value) : undefined;
  }
  const intro = product.introPrice;
  if (!intro || intro.price !== 0 || !eligible.has(product.identifier)) return undefined;
  return days(intro.periodUnit, intro.periodNumberOfUnits * Math.max(1, intro.cycles));
}

function planPrices(offering: PurchasesOffering | null | undefined, os: string, eligible: ReadonlySet<string>): PlanPrices | undefined {
  if (!offering || !offering.monthly || !offering.annual) return undefined;
  const monthlyTrial = trialOf(offering.monthly, os, eligible);
  const annualTrial = trialOf(offering.annual, os, eligible);
  const prices = { monthly: offering.monthly.product.priceString, annual: offering.annual.product.priceString };
  // Promised only when both plans give it: the button does not say which plan it is for.
  return monthlyTrial !== undefined && monthlyTrial === annualTrial ? { ...prices, trialDays: monthlyTrial } : prices;
}

/** The subscriptions of every offering that sells PRO: what to ask the App Store about the trial. */
export function trialProducts(offerings: { current: PurchasesOffering | null; all: Record<string, PurchasesOffering> }): string[] {
  const sold = [offerings.current, ...Object.values(offerings.all)];
  const ids = sold.flatMap((o) => (o ? [o.monthly, o.annual] : [])).flatMap((p) => (p ? [p.product.identifier] : []));
  return [...new Set(ids)];
}

export function readPrices(
  offerings: { current: PurchasesOffering | null; all: Record<string, PurchasesOffering> },
  os: string,
  eligible: ReadonlySet<string>,
): Prices {
  const pass = offerings.all.pass;
  const passPack = pass && pass.availablePackages ? pass.availablePackages[0] : undefined;
  const tiers: Record<string, PlanPrices> = {};
  for (const [id, offering] of Object.entries(offerings.all)) {
    const prices = id.startsWith('partner_') ? planPrices(offering, os, eligible) : undefined;
    if (prices !== undefined) tiers[id as PartnerOffering] = prices;
  }
  const pro = planPrices(offerings.current, os, eligible);
  return {
    ...(pro !== undefined ? { pro } : {}),
    ...(passPack ? { pass: passPack.product.priceString } : {}),
    tiers,
  };
}
