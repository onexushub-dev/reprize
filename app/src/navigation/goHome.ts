import { router } from 'expo-router';

import { repo } from '../data/mmkv';

/**
 * Leaves a screen opened by a link for the camera already in the stack, closing whatever is over it; with none (a cold
 * link), the camera takes this screen's place. A plain replace left a second camera screen over the first, both live
 * (2026-11-30). Before the onboarding there is no camera to go back to.
 */
export function goHome(): void {
  if (repo.getPrefs().onboardingDone) router.dismissTo('/setup');
  else router.replace('/');
}
