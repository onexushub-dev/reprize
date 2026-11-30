import type { TFunction } from '../i18n';
import { openPaywall } from '../payments/feedback';

/**
 * "Ativar desconto": opens the paywall of the partner's price tier, on both stores. Once it ends in a purchase or a
 * restore, the screen that offered the discount has nothing left to offer, so `close` leaves it; a cancel keeps it open.
 */
export async function activatePartnerDiscount(t: TFunction, close: () => void): Promise<void> {
  const outcome = await openPaywall(t, 'partner');
  if (outcome === 'purchased' || outcome === 'restored') close();
}
