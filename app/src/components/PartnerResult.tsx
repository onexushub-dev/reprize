import { StyleSheet, Text, View } from 'react-native';

import { useT } from '../i18n/useT';
import type { ApplyResult } from '../partner';
import { colors, fonts } from '../theme/tokens';
import { usePrices } from '../payments/priceStore';
import type { PartnerOffering } from '../payments/types';
import { Button } from './Button';
import { ProButton } from './ProButton';
import { CheckIcon, CloseIcon } from './icons';

type Props = {
  result: ApplyResult;
  /** The partner's display name; only shown when the code was applied. */
  name?: string;
  /** The discount of the partner's price tier; only shown when the code was applied. */
  discountPercent?: number;
  /** The partner's price tier, for its prices. */
  offering?: PartnerOffering;
  onActivate: () => void;
  onClose: () => void;
};

/** What a referral code did: applied (with the way to the discount), waiting for a connection, not found, or not valid for this player. */
export function PartnerResult({ result, name, discountPercent, offering, onActivate, onClose }: Props) {
  const { t } = useT();
  const prices = usePrices();
  if (result === 'applied') {
    const tier = offering === undefined ? undefined : prices.tiers[offering];
    const normal = prices.pro;
    const rows =
      tier === undefined || normal === undefined
        ? []
        : [
            { plan: t('partner.monthly'), before: normal.monthly, after: t('partner.perMonth', { price: tier.monthly }) },
            { plan: t('partner.annual'), before: normal.annual, after: t('partner.perYear', { price: tier.annual }) },
          ];
    return (
      <View style={styles.box}>
        <View testID="partner-badge" style={styles.badge}>
          <CheckIcon size={64} />
        </View>
        <Text style={styles.title}>{t('partner.appliedTitle')}</Text>
        <Text style={styles.text}>{t('partner.appliedText', { name: name ?? '', percent: discountPercent ?? 0 })}</Text>
        {rows.length === 0 ? null : (
          <View style={styles.prices}>
            {rows.map((row, i) => (
              <View key={row.plan} accessible accessibilityLabel={t('partner.pricesA11y', row)} style={[styles.price, i > 0 && styles.priceNext]}>
                <Text style={styles.plan}>{row.plan}</Text>
                <Text style={styles.before}>{row.before}</Text>
                <Text style={styles.after}>{row.after}</Text>
              </View>
            ))}
          </View>
        )}
        <ProButton
          offering={offering}
          title={t(tier !== undefined && tier.trialDays !== undefined ? 'partner.activateTrial' : 'partner.activate')}
          onPress={onActivate}
        />
        <Button label={t('partner.later')} variant="secondary" onPress={onClose} />
      </View>
    );
  }
  if (result === 'pending') {
    // Not an error: the code is kept and confirmed when the connection returns.
    return (
      <View style={styles.box}>
        <Text style={styles.text}>{t('partner.pendingText')}</Text>
        <Button label={t('common.close')} variant="secondary" onPress={onClose} />
      </View>
    );
  }
  return (
    <View style={styles.box}>
      <View testID="partner-badge" style={[styles.badge, styles.badgeBad]}>
        <CloseIcon color={colors.ground} size={56} />
      </View>
      <Text style={styles.warning}>{result === 'locked' ? t('partner.lockedText') : t('partner.invalidText')}</Text>
      <Button label={t('common.close')} variant="secondary" onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 16, alignItems: 'stretch' },
  badge: {
    alignSelf: 'center',
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prices: { borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 16 },
  price: { flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingVertical: 12 },
  priceNext: { borderTopWidth: 1, borderTopColor: colors.border },
  plan: { flex: 1, fontFamily: fonts.bodySemi, fontSize: 15, color: colors.text },
  before: { fontFamily: fonts.body, fontSize: 13, color: colors.muted, textDecorationLine: 'line-through' },
  after: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.accent },
  badgeBad: { backgroundColor: colors.warning },
  title: { fontFamily: fonts.bodyBold, fontSize: 20, lineHeight: 28, color: colors.accent, textAlign: 'center' },
  text: { fontFamily: fonts.bodySemi, fontSize: 16, lineHeight: 23, color: colors.text, textAlign: 'center' },
  warning: { fontFamily: fonts.bodySemi, fontSize: 16, lineHeight: 23, color: colors.warning, textAlign: 'center' },
});
