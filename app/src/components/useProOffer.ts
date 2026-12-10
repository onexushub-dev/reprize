import { useT } from '../i18n/useT';
import { usePrices } from '../payments/priceStore';
import type { PartnerOffering } from '../payments/types';

/**
 * What a PRO button says before the paywall (2026-12-10): the free trial and the prices after it, the monthly one
 * first. Without the trial (already used) only the prices; without prices (offline) `scope` is undefined.
 */
export function useProOffer(offering?: PartnerOffering): { title: string; scope: string | undefined; trialDays: number | undefined } {
  const { t } = useT();
  const prices = usePrices();
  const plan = offering === undefined ? prices.pro : prices.tiers[offering];
  if (plan === undefined) return { title: t('offer.subscribe'), scope: undefined, trialDays: undefined };
  const each = { monthly: plan.monthly, annual: plan.annual };
  if (plan.trialDays === undefined) return { title: t('offer.subscribe'), scope: t('offer.plans', each), trialDays: undefined };
  return { title: t('offer.trial', { count: plan.trialDays }), scope: t('offer.afterTrial', each), trialDays: plan.trialDays };
}
