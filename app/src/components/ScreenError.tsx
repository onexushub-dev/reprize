import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { reportError } from '../analytics';
import { useT } from '../i18n/useT';
import { colors, fonts } from '../theme/tokens';
import { Button } from './Button';

/** What expo-router shows in place of a screen that threw while rendering (the root layout's ErrorBoundary). */
export function ScreenError({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  const { t } = useT();
  useEffect(() => reportError('screen', error), [error]);
  return (
    <View style={styles.root}>
      <Text style={styles.text}>{t('common.screenFailed')}</Text>
      <Button label={t('common.tryAgain')} onPress={() => void retry()} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center', gap: 20, padding: 24, backgroundColor: colors.ground },
  text: { fontFamily: fonts.bodySemi, fontSize: 18, lineHeight: 26, color: colors.text, textAlign: 'center' },
});
