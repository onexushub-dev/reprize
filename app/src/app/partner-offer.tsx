import { router } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PartnerResult } from '../components/PartnerResult';
import { useT } from '../i18n/useT';
import { partner, takePartnerOffer } from '../partner';
import { useSession } from '../session/SessionContext';
import { activatePartnerDiscount } from '../partner/activate';
import { colors, fonts } from '../theme/tokens';

const close = () => {
  if (router.canGoBack()) router.back();
  else router.replace('/');
};

/**
 * A code that came with the install (Android, from the Play install referrer) is applied in silence at the first run:
 * the camera screen opens this once, after the onboarding and the tour, to show what it gives. Nothing is applied here.
 */
export default function PartnerOffer() {
  const { t } = useT();
  const offer = partner.active();
  // A recording started under it (a remote's start lands on the camera screen): the camera comes first.
  const phase = useSession().state.phase;

  useEffect(() => {
    // On screen: no longer owed (consumed here, so an app closed before it showed still owes it).
    takePartnerOffer();
    if (offer === null) close();
  }, [offer]);

  useEffect(() => {
    if (phase !== 'idle') close();
  }, [phase]);

  if (offer === null) return <SafeAreaView style={styles.root} />;
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.body}>
        <Text style={styles.role}>{t('partner.title')}</Text>
        <PartnerResult
          result="applied"
          name={offer.name}
          discountPercent={offer.discountPercent}
          offering={offer.offering}
          onActivate={() => void activatePartnerDiscount(t, close)}
          onClose={close}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  body: { flex: 1, padding: 20, gap: 16, justifyContent: 'center', alignItems: 'stretch' },
  role: { fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 1.2, color: colors.muted, textAlign: 'center' },
});
