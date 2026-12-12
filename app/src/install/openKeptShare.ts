import { router } from 'expo-router';
import * as Linking from 'expo-linking';

import { track } from '../analytics';
import { dropPendingShare, readShareReferrer, takePendingShare } from './shareReferrer';

/**
 * At start (Android): reads the install referrer, then opens the recording kept from it on the existing `/v/<code>` route.
 * Only when the app was not opened by a link: a link tapped directly wins, and the kept code is dropped. Call it once the
 * root navigator is ready. Never throws; the code is never logged or tracked.
 */
export async function openKeptShare(): Promise<void> {
  try {
    await readShareReferrer();
    if ((await Linking.getInitialURL()) !== null) {
      dropPendingShare();
      return;
    }
    const code = takePendingShare();
    if (code === null) return;
    track('share_install_link', { source: 'install_referrer', outcome: 'opened' });
    router.push(`/v/${code}` as never);
  } catch {
    // the player still has the usual home
  }
}
