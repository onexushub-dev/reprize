import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, fonts } from '../theme/tokens';
import { CloseIcon, CrownIcon } from './icons';
import { ProBadge } from './ProBadge';

type Props = {
  title: string;
  message: string;
  /** The free trial and the Single Pass's price, once the store's prices are known. */
  offer?: string;
  action: string;
  badge: string;
  onPress: () => void;
  closeLabel: string;
  onClose: () => void;
};

/**
 * An invitation to unlock what the free plan holds back: the amber outline and the one small "Pro" pill of the paid
 * groups, a crown, a title, a short message, what it costs and the action under it. The whole card is the button, with an
 * ✕ over its corner for who wants the clips in view (2026-12-10).
 */
export function UpgradeCard({ title, message, offer, action, badge, onPress, closeLabel, onClose }: Props) {
  const spoken = [`${title}.`, message, offer].filter((part) => part !== undefined).join(' ');
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={spoken} onPress={onPress} style={styles.card}>
        <View style={styles.icon}>
          <CrownIcon color={colors.accent} size={26} />
        </View>
        <View style={styles.text}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.title}>
            {title}
          </Text>
          <Text style={styles.message}>{message}</Text>
          {offer === undefined ? null : (
            <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.85} style={styles.offer}>
              {offer}
            </Text>
          )}
          {/* Under the text, not beside it: the message keeps the card's whole width. */}
          <Text style={styles.action}>{`${action} →`}</Text>
        </View>
        <ProBadge label={badge} left={14} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} style={styles.close}>
        <CloseIcon color={colors.soft} size={18} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    minHeight: 64,
    marginTop: 12, // the "Pro" pill rises 9 above the card: inside the list, not clipped by its top edge
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.surface,
  },
  icon: { width: 44, height: 44, borderRadius: 12, backgroundColor: 'rgba(255,176,0, 0.12)', alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0, gap: 4 },
  // Room for the ✕ on its line only: the texts under it keep the card's whole width.
  title: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text, marginRight: 32 },
  offer: { fontFamily: fonts.bodySemi, fontSize: 13, lineHeight: 18, color: colors.text },
  close: { position: 'absolute', top: 12, right: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  message: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17, color: colors.muted },
  action: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.accent, marginTop: 2 },
});
