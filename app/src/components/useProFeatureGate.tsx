import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { useT } from '../i18n/useT';
import { openPaywall } from '../payments/feedback';
import { ProFeatureSheet, type ProFeature } from './ProFeatureSheet';

/** Longest wait for the sheet to finish closing on iOS before the paywall opens anyway. */
const DISMISS_FALLBACK_MS = 800;

/**
 * Compilar and Compartilhar on the free plan (2026-12-10), as a promise: `ask` shows the sheet with the trial and the
 * prices, then the paywall, and resolves true once PRO is bought or restored. The paywall opens only after the sheet
 * has closed (iOS drops a native screen presented while a Modal is still sliding away).
 */
export function useProFeatureGate(): { ask: (feature: ProFeature, clips?: number) => Promise<boolean>; sheet: ReactNode } {
  const { t } = useT();
  const [asked, setAsked] = useState<{ feature: ProFeature; clips: number }>({ feature: 'compile', clips: 0 });
  const [visible, setVisible] = useState(false);
  const request = useRef<((bought: boolean) => void) | null>(null);
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);

  const settle = useCallback((bought: boolean) => {
    const resolve = request.current;
    request.current = null;
    if (resolve) resolve(bought);
  }, []);

  const ask = useCallback(
    (feature: ProFeature, clips = 0) =>
      new Promise<boolean>((resolve) => {
        settle(false);
        request.current = resolve;
        setAsked({ feature, clips });
        setVisible(true);
      }),
    [settle],
  );

  const paywall = useCallback(() => {
    if (waiting.current === null) return;
    clearTimeout(waiting.current);
    waiting.current = null;
    openPaywall(t, 'locked_feature')
      .then((outcome) => settle(outcome === 'purchased' || outcome === 'restored'))
      .catch(() => settle(false));
  }, [settle, t]);

  const choose = useCallback(
    (choice: 'pro' | 'cancel') => {
      setVisible(false);
      if (choice === 'cancel') return settle(false);
      if (waiting.current === null) waiting.current = setTimeout(paywall, Platform.OS === 'ios' ? DISMISS_FALLBACK_MS : 0);
    },
    [paywall, settle],
  );

  useEffect(
    () => () => {
      if (waiting.current !== null) clearTimeout(waiting.current);
      settle(false);
    },
    [settle],
  );

  return {
    ask,
    sheet: <ProFeatureSheet visible={visible} feature={asked.feature} clips={asked.clips} onChoose={choose} onDismissed={paywall} />,
  };
}
