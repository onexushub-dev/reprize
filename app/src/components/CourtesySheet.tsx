import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAccount } from '../account/account';
import { SignInButtons } from '../account/SignInButtons';
import { track } from '../analytics';
import { courtesiesLeft, knownCourtesies, spendCourtesy } from '../cloud/courtesy';
import { deviceId } from '../cloud/receive';
import { useT } from '../i18n/useT';
import { colors, fonts, radius } from '../theme/tokens';
import { Button } from './Button';
import { PlanButtons } from './PlanButtons';
import { CheckIcon, GiftIcon } from './icons';

/**
 * The free recording as a ticket (2026-12-02, Victor's "Final" boards: mescla 2 with ingresso 3): amber with a dashed
 * edge and what it frees listed inside while it is there to use; grey and stamped once it was used elsewhere.
 */
function Ticket({ used }: { used: boolean }) {
  const { t } = useT();
  const tone = used ? USED : colors.accent;
  return (
    <View style={[styles.ticket, used ? styles.ticketUsed : styles.ticketLive]}>
      <View style={styles.ticketHead}>
        <GiftIcon color={tone} size={20} />
        <Text style={[styles.ticketLabel, { color: tone }]}>{t('courtesy.ticketLabel').toUpperCase()}</Text>
      </View>
      <Text style={[styles.ticketTitle, used && { color: colors.muted }]}>{t('courtesy.ticketTitle')}</Text>
      {used ? (
        <>
          <Text style={styles.ticketNote}>{t('courtesy.usedNote')}</Text>
          <View style={styles.stamp}>
            <Text style={styles.stampText}>{t('courtesy.usedStamp').toUpperCase()}</Text>
          </View>
        </>
      ) : (
        <>
          <View style={styles.ticketRule} />
          {(['courtesy.perkSave', 'courtesy.perkQuality', 'courtesy.perkFocus'] as const).map((key) => (
            <View key={key} style={styles.perk}>
              <CheckIcon color={colors.accent} size={18} />
              <Text style={styles.perkText}>{t(key)}</Text>
            </View>
          ))}
        </>
      )}
    </View>
  );
}

/** The gift in its tile beside the title. */
function Header() {
  const { t } = useT();
  return (
    <View style={styles.header}>
      <View style={styles.tile}>
        <GiftIcon color={colors.accent} size={22} />
      </View>
      <Text style={styles.title}>{t('courtesy.title')}</Text>
    </View>
  );
}

/** A plain sentence followed by "Não há cobrança." in bold. */
function Note({ lead }: { lead: string }) {
  const { t } = useT();
  return (
    <Text style={styles.note}>
      {lead} <Text style={styles.noteStrong}>{t('courtesy.noCharge')}</Text>
    </Text>
  );
}

/** `pass`: a Single Pass for this received recording, after the courtesy was used (2026-12-01). */
export type CourtesyChoice = 'go' | 'pro' | 'pass' | 'cancel';

type Props = {
  visible: boolean;
  /** The received recording's share (what the server counts the courtesy on). */
  shareId: string | null;
  /** How many clips the recording has: the list of what unlocking frees says it. */
  clips: number;
  onChoose: (choice: CourtesyChoice) => void;
  onDismissed: () => void;
};

/** Where the sheet is once the account is known. */
type Step =
  | { kind: 'loading' }
  | { kind: 'offer' }
  | { kind: 'spending' }
  | { kind: 'exhausted' }
  | { kind: 'error'; message: 'failed' | 'notMember' };

/**
 * Before the first Save or Send of a received recording without Pro (sharing design §2 decision 9, §3.2 step 4): sign
 * in, then the courtesy as a ticket to use here (one per account); once it is used, PRO or a Single Pass for this
 * recording (2026-12-02, Victor's "Final" boards). The server spends the courtesy.
 */
export function CourtesySheet({ visible, shareId, clips, onChoose, onDismissed }: Props) {
  const { t } = useT();
  const { ready, account } = useAccount();
  const accountId = account === null ? null : account.id;
  // The last answer kept on the phone opens the sheet on its offer (or on "already used") at once; the server is asked
  // again behind it and the spend itself is decided there (2026-11-21).
  const [step, setStep] = useState<Step>(() => {
    const known = accountId === null ? undefined : knownCourtesies(accountId);
    return known === undefined ? { kind: 'loading' } : known > 0 ? { kind: 'offer' } : { kind: 'exhausted' };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!visible || accountId === null) return;
    // Starts as loading: the gate mounts a fresh sheet for every ask, and Tentar de novo sets it again.
    let alive = true;
    void courtesiesLeft(accountId).then((left) => {
      if (!alive) return;
      // A failed read leaves an offer already shown as it is: the spend asks the server anyway.
      if (left === null) setStep((now) => (now.kind === 'offer' ? now : { kind: 'error', message: 'failed' }));
      else if (left === 0) {
        track('courtesy_exhausted');
        setStep({ kind: 'exhausted' });
      } else setStep({ kind: 'offer' });
    });
    return () => {
      alive = false;
    };
  }, [visible, accountId, attempt]);

  async function spend() {
    if (shareId === null) return;
    setStep({ kind: 'spending' });
    const result = await spendCourtesy(shareId, deviceId(), accountId === null ? undefined : accountId);
    if (result.ok) {
      track('courtesy_used', { remaining: result.remaining });
      onChoose('go');
    } else if (result.reason === 'exhausted') {
      track('courtesy_exhausted');
      setStep({ kind: 'exhausted' });
    } else if (result.reason === 'not_member') setStep({ kind: 'error', message: 'notMember' });
    else setStep({ kind: 'error', message: 'failed' });
  }

  /** On the offer the close keeps the courtesy for another recording; it spends nothing either way. */
  function closeLabel() {
    if (step.kind === 'error') return t('common.cancel');
    if (account !== null && step.kind === 'offer') return t('courtesy.keep');
    return t('courtesy.notNow');
  }

  function body() {
    if (!ready) return <ActivityIndicator color={colors.accent} />;
    if (account === null) {
      return (
        <>
          <Header />
          <Text style={styles.text}>{t('courtesy.body')}</Text>
          <Ticket used={false} />
          <Note lead={t('courtesy.signIn')} />
          <SignInButtons />
        </>
      );
    }
    if (step.kind === 'loading') {
      return (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.text}>{t('courtesy.loading')}</Text>
        </View>
      );
    }
    if (step.kind === 'exhausted') {
      return (
        <>
          <Ticket used />
          <Text style={styles.text}>{t('courtesy.usedBody', { count: clips })}</Text>
          <PlanButtons
            proScope={t('courtesy.proScope')}
            pass={{ title: t('courtesy.pass'), scope: t('courtesy.passScope', { count: clips }) }}
            onChoose={onChoose}
          />
        </>
      );
    }
    if (step.kind === 'error') {
      return (
        <>
          <Text style={styles.text}>{t(step.message === 'notMember' ? 'courtesy.notMember' : 'courtesy.failed')}</Text>
          {step.message === 'failed' ? (
            <Button
              label={t('common.tryAgain')}
              onPress={() => {
                setStep({ kind: 'loading' });
                setAttempt((n) => n + 1);
              }}
            />
          ) : null}
        </>
      );
    }
    const spending = step.kind === 'spending';
    return (
      <>
        <Header />
        <Text style={styles.text}>{t('courtesy.body')}</Text>
        <Ticket used={false} />
        <Note lead={t('courtesy.oncePerAccount')} />
        <Button label={t('courtesy.use')} loading={spending} disabled={spending} onPress={() => void spend()} />
      </>
    );
  }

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
          {body()}
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => onChoose('cancel')} style={styles.cancel}>
            <Text style={styles.cancelText}>{closeLabel()}</Text>
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

/** The ticket once used. */
const USED = '#5A5A5A';

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 14,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tile: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2A2110' },
  title: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 22, lineHeight: 27, color: colors.text },
  ticket: { borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed', padding: 16, gap: 8 },
  ticketLive: { borderColor: colors.accent, backgroundColor: '#211A0C' },
  ticketUsed: { borderColor: USED, backgroundColor: '#1A1A1A' },
  ticketHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ticketLabel: { fontFamily: fonts.bodyBold, fontSize: 12, letterSpacing: 1.2 },
  ticketTitle: { fontFamily: fonts.displayBold, fontSize: 30, lineHeight: 31, textTransform: 'uppercase', color: colors.text },
  ticketNote: { fontFamily: fonts.body, fontSize: 13, color: colors.muted },
  ticketRule: { height: 0, marginVertical: 4, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: colors.accent, opacity: 0.4 },
  perk: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 2 },
  perkText: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.text },
  stamp: {
    position: 'absolute',
    top: 14,
    right: 14,
    transform: [{ rotate: '-8deg' }],
    paddingVertical: 2,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.muted,
  },
  stampText: { fontFamily: fonts.displayBold, fontSize: 16, letterSpacing: 1, color: colors.muted },
  note: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: colors.soft },
  noteStrong: { fontFamily: fonts.bodyBold, color: colors.text },
  text: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: colors.soft },
  loading: { alignItems: 'center', gap: 10, paddingVertical: 16 },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontFamily: fonts.bodySemi, fontSize: 14, color: colors.soft },
});
