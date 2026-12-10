import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { PartnerOffering } from '../payments/types';
import { colors, fonts, radius } from '../theme/tokens';
import { CrownIcon } from './icons';
import { useProOffer } from './useProOffer';

type Props = {
  onPress: () => void;
  /** The second line while the store's prices are not known. */
  fallback?: string;
  /** A partner's price tier instead of the normal price. */
  offering?: PartnerOffering;
  /** Replaces the first line (the partner's "Testar grátis com desconto"). */
  title?: string;
};

/** The way into PRO wherever it is offered: the trial, or "Assinar o PRO", with the prices under it. One line each. */
export function ProButton({ onPress, fallback, offering, title }: Props) {
  const offer = useProOffer(offering);
  const head = title !== undefined ? title : offer.title;
  const scope = offer.scope !== undefined ? offer.scope : fallback;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={head}
      accessibilityHint={scope}
      onPress={onPress}
      style={({ pressed }) => [styles.pro, pressed && { opacity: 0.85 }]}>
      <View style={styles.head}>
        <CrownIcon color={colors.onAccent} size={20} />
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.title}>
          {head}
        </Text>
      </View>
      {scope === undefined ? null : (
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.scope}>
          {scope}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pro: {
    minHeight: 66,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.button,
    backgroundColor: colors.accent,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, maxWidth: '100%' },
  title: { flexShrink: 1, fontFamily: fonts.bodyBold, fontSize: 18, color: colors.onAccent },
  scope: { fontFamily: fonts.bodySemi, fontSize: 13, color: colors.onAccent, opacity: 0.75, marginTop: 1, textAlign: 'center' },
});
