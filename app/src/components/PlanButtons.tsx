import { Pressable, StyleSheet, Text, View } from 'react-native';

import { usePrices } from '../payments/priceStore';
import { colors, fonts, radius } from '../theme/tokens';
import { ProButton } from './ProButton';

type Props = {
  /** What PRO covers, while the store's prices are not known. */
  proScope: string;
  /** The Single Pass ("Só para esta gravação") and what it covers. */
  pass: { title: string; scope: string };
  onChoose: (choice: 'pro' | 'pass') => void;
};

/**
 * The two ways to pay, one per row: the subscription leads (amber, the crown), the Single Pass is the quiet outline
 * under it, with its price on the right (2026-12-10). The free-export sheet and the free-recording sheet show the same
 * pair (2026-12-02, Victor), each with the texts of its own context.
 */
export function PlanButtons({ proScope, pass, onChoose }: Props) {
  const price = usePrices().pass;
  return (
    <View style={styles.actions}>
      <ProButton fallback={proScope} onPress={() => onChoose('pro')} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pass.title}
        accessibilityHint={price === undefined ? pass.scope : `${pass.scope}, ${price}`}
        onPress={() => onChoose('pass')}
        style={({ pressed }) => [styles.pass, pressed && { opacity: 0.85 }]}>
        <View style={[styles.passText, price === undefined && styles.passCentered]}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.passTitle}>
            {pass.title}
          </Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.passScope}>
            {pass.scope}
          </Text>
        </View>
        {price === undefined ? null : <Text style={styles.price}>{price}</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: 8 },
  pass: {
    minHeight: 56,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  passText: { flex: 1, minWidth: 0 },
  passCentered: { alignItems: 'center' },
  passTitle: { fontFamily: fonts.bodySemi, fontSize: 15, color: colors.text },
  passScope: { fontFamily: fonts.body, fontSize: 12, color: colors.muted, marginTop: 2 },
  price: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text },
});
