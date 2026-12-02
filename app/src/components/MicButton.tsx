import { Pressable, StyleSheet } from 'react-native';

import { useT } from '../i18n/useT';
import { colors } from '../theme/tokens';
import { MicIcon, MicOffIcon } from './icons';

type Props = { muted: boolean; onPress: () => void; size?: number };

/**
 * The microphone mute as one round button (2026-12-02), as the battery-saving one: dark with the microphone when the
 * sound is recorded, red and struck through when muted, so a muted game is plain at a glance.
 */
export function MicButton({ muted, onPress, size = 48 }: Props) {
  const icon = Math.round(size / 2);
  const { t } = useT();
  return (
    <Pressable
      testID="mic-button"
      accessibilityRole="switch"
      accessibilityLabel={t('mic.label')}
      accessibilityHint={t('mic.hint')}
      // On = the microphone records, as the switch reads aloud.
      accessibilityState={{ checked: !muted }}
      onPress={onPress}
      hitSlop={size < 44 ? (44 - size) / 2 : undefined}
      style={[styles.button, { width: size, height: size, borderRadius: size / 2 }, muted ? styles.muted : styles.on]}>
      {muted ? <MicOffIcon color={colors.text} size={icon} /> : <MicIcon color={colors.text} size={icon} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: 'rgba(12,12,12,0.75)', borderWidth: 1, borderColor: colors.border },
  muted: { backgroundColor: colors.rec },
});
