import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';

import { useProFeatureGate } from '../useProFeatureGate';

jest.mock('../../../modules/replay-camera', () => ({ isFocusSupported: () => true }));
const mockOpenPaywall = jest.fn(async (..._a: unknown[]) => 'cancelled');
jest.mock('../../payments/feedback', () => ({ openPaywall: (...a: unknown[]) => mockOpenPaywall(...a) }));

let gate: ReturnType<typeof useProFeatureGate>;
function Host() {
  const current = useProFeatureGate();
  useEffect(() => {
    gate = current;
  });
  return <>{current.sheet}</>;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockOpenPaywall.mockClear();
});
afterEach(() => jest.useRealTimers());

async function ask(feature: 'compile' | 'share', clips?: number) {
  const answer: { bought?: boolean } = {};
  await act(async () => void gate.ask(feature, clips).then((b) => (answer.bought = b)));
  return answer;
}

test('"Agora não" closes it: nothing bought, no paywall', async () => {
  await render(<Host />);
  const answer = await ask('share');
  expect(screen.getByText('Compartilhar é do PRO')).toBeTruthy();
  expect(screen.queryByText('Compartilhar gravações por link')).toBeNull(); // not listed as something else it gives
  await fireEvent.press(screen.getByRole('button', { name: 'Agora não' }));
  await act(async () => void jest.advanceTimersByTime(1000));
  expect(answer.bought).toBe(false);
  expect(mockOpenPaywall).not.toHaveBeenCalled();
});

test.each([
  ['purchased', true],
  ['restored', true],
  ['cancelled', false],
  ['error', false],
])('the paywall opens after the sheet has closed, and %s answers %s', async (outcome, bought) => {
  mockOpenPaywall.mockResolvedValueOnce(outcome);
  await render(<Host />);
  const answer = await ask('compile', 3);
  expect(screen.getByText('Junte os 3 clipes escolhidos em um único vídeo. O PRO também inclui:')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Assinar o PRO' }));
  expect(mockOpenPaywall).not.toHaveBeenCalled();
  await act(async () => void jest.advanceTimersByTime(900));
  expect(mockOpenPaywall).toHaveBeenCalledTimes(1);
  expect(mockOpenPaywall.mock.calls[0][1]).toBe('locked_feature');
  expect(answer.bought).toBe(bought);
});
