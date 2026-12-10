import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReactNode } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

import { isFocusSupported } from '../../modules/replay-camera';
import { useT } from '../i18n/useT';
import { colors, fonts, radius } from '../theme/tokens';
import { ClipIcon, ClockIcon, CloseIcon, FilmIcon, LinkShareIcon, WatchIcon } from './icons';
import { GlassButton } from './GlassButton';
import { ProButton } from './ProButton';

export type ProFeature = 'compile' | 'share';

type Props = {
  visible: boolean;
  feature: ProFeature;
  /** Compilar: how many clips are picked. */
  clips: number;
  onChoose: (choice: 'pro' | 'cancel') => void;
  /** The sheet is fully gone (iOS only: Android has no such event). */
  onDismissed?: () => void;
};

/**
 * Before the paywall of a feature asked from an icon or a system menu, which have no room for a price (2026-12-10):
 * what it does, what else PRO gives, the free trial and the prices.
 */
export function ProFeatureSheet({ visible, feature, clips, onChoose, onDismissed }: Props) {
  const { t } = useT();
  const perks: { key: string; icon: ReactNode; text: string }[] = [
    { key: 'quality', icon: <FilmIcon color={colors.accent} size={20} />, text: t(isFocusSupported() ? 'proFeature.quality' : 'proFeature.qualityNoFocus') },
    { key: 'length', icon: <ClockIcon color={colors.accent} size={20} />, text: t('proFeature.length') },
    feature === 'share'
      ? { key: 'compile', icon: <ClipIcon color={colors.accent} size={20} />, text: t('proFeature.compile') }
      : { key: 'share', icon: <LinkShareIcon color={colors.accent} size={20} />, text: t('proFeature.share') },
    ...(Platform.OS === 'ios' ? [{ key: 'watch', icon: <WatchIcon color={colors.accent} size={20} />, text: t('proFeature.watch') }] : []),
  ];
  return (
    <Modal
      transparent
      animationType="slide"
      visible={visible}
      onRequestClose={() => onChoose('cancel')}
      onDismiss={onDismissed}
      supportedOrientations={['portrait', 'landscape']}>
      <View style={styles.backdrop}>
        <Pressable accessibilityLabel={t('common.cancel')} style={StyleSheet.absoluteFill} onPress={() => onChoose('cancel')} />
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.grabber} />
          <GlassButton accessibilityLabel={t('common.close')} hitSlop={8} onPress={() => onChoose('cancel')} style={styles.close}>
            <CloseIcon color={colors.soft} size={18} />
          </GlassButton>
          <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={styles.title}>
            {t(feature === 'share' ? 'sharing.locked' : 'summary.compileLocked')}
          </Text>
          <Text style={styles.body}>{feature === 'share' ? t('proFeature.shareBody') : t('proFeature.compileBody', { count: clips })}</Text>
          <View style={styles.perks}>
            {perks.map((p) => (
              <View key={p.key} style={styles.perk}>
                <View style={styles.perkIcon}>{p.icon}</View>
                <Text style={styles.perkText}>{p.text}</Text>
              </View>
            ))}
          </View>
          <ProButton onPress={() => onChoose('pro')} />
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => onChoose('cancel')} style={styles.cancel}>
            <Text style={styles.cancelText}>{t('proFeature.notNow')}</Text>
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 12,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  close: { position: 'absolute', top: 12, right: 12, zIndex: 1, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.displayBold, fontSize: 30, lineHeight: 32, color: colors.text, textTransform: 'uppercase', marginRight: 40 },
  body: { fontFamily: fonts.body, fontSize: 15, lineHeight: 21, color: colors.soft },
  perks: { gap: 10, paddingBottom: 4 },
  perk: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  perkIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,176,0,0.14)' },
  perkText: { flex: 1, fontFamily: fonts.bodySemi, fontSize: 15, color: colors.text },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontFamily: fonts.bodySemi, fontSize: 14, color: colors.soft },
});
