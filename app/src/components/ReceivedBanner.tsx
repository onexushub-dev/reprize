import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useReceiveProgress } from '../cloud/receive';
import type { SessionReceived } from '../data/schema';
import { useT } from '../i18n/useT';
import { colors, fonts } from '../theme/tokens';
import { Button } from './Button';
import { PanelInfo } from './SetupPanel';
import { hoursLeft } from './shareTime';

/**
 * On a received recording (sharing design §6), in as little room as it takes, so the clips keep the screen: who sent
 * how many clips and how long the link lasts, then one line on what stays (2026-12-01: the clips are watched online,
 * and only the ones saved or sent stay once the link is over). The free unlock is offered on Salvar. Denunciar is in
 * the recording's menu.
 */
export function ReceivedBanner({
  sessionId,
  received,
  onDelete,
}: {
  sessionId: string;
  received: SessionReceived;
  /** Apagar gravação, offered when the link is over and nothing of it was saved. */
  onDelete?: () => void;
}) {
  const { t } = useT();
  const progress = useReceiveProgress(sessionId);
  // The clock for how long the link lasts, read again every minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  const live = progress.state === 'active';
  const headline = received.from
    ? t('received.sentBy', { name: received.from, count: progress.total })
    : t('received.fromUnknown');
  const hours = hoursLeft(received.expiresAt, now);
  let counter: string | undefined;
  if (live) counter = hours >= 1 ? t('received.hoursLeft', { count: hours }) : t('received.lastHour');
  else if (progress.saved > 0) counter = t('received.savedShort', { count: progress.saved });

  // The link is over (turned off, expired, reported) and nothing was saved: without a new link the recording keeps
  // nothing, so the card offers to delete it instead of leaving an empty recording behind.
  const over = progress.state === 'off' || progress.state === 'expired' || progress.state === 'removed';
  const empty = over && progress.saved === 0 && progress.total > 0;
  let status: string;
  if (progress.state === 'expired') status = t('received.expired');
  else if (progress.state === 'off') status = t('received.off');
  else if (progress.state === 'removed') status = t('received.removed');
  else if (progress.paused) status = t('received.savingPaused');
  else if (progress.done < progress.total && progress.slots.length > 0)
    status = t('received.waiting', { done: progress.done, count: progress.total });
  else status = t('received.watchNote');
  const initial = received.from ? received.from.trim().charAt(0).toUpperCase() : '';

  return (
    <View style={styles.root}>
      <View style={styles.card}>
        <View style={styles.row}>
          <View style={styles.avatar}>
            <Text style={styles.initial}>{initial}</Text>
          </View>
          <Text style={styles.headline} numberOfLines={1}>
            {headline}
          </Text>
          {counter !== undefined ? <Text style={styles.counter}>{counter}</Text> : null}
        </View>
        {/* What stays and for how long, set apart a little so it is read (2026-12-01, Victor): the info box of the setup panels. */}
        <PanelInfo text={empty ? t('received.nothingHere') : over ? `${status} ${t('received.onlySaved')}` : status} />
        {empty && onDelete !== undefined ? <Button label={t('games.deleteRecording')} variant="secondary" onPress={onDelete} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  // No card of its own (2026-12-01, Victor): only the info box below the line of who shared it has a ground.
  card: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  initial: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
  headline: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 14, color: colors.text },
  counter: { fontFamily: fonts.body, fontSize: 13, color: colors.muted },
});
