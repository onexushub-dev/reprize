import { act, fireEvent, screen } from '@testing-library/react-native';
import { router, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { setLocale } from '../../i18n';
import { applyPartnerCode } from '../../partner';
import Index from '../index';
import PartnerCode from '../p/[code]';

const mockPrefs = { onboardingDone: true };
jest.mock('../../data/mmkv', () => ({ repo: { getPrefs: () => mockPrefs } }));
jest.mock('../../partner', () => ({ applyPartnerCode: jest.fn(), partner: { current: jest.fn(() => null) } }));
jest.mock('../../partner/activate', () => ({ activatePartnerDiscount: jest.fn() }));

const stack = () => (screen as unknown as { getRouterState(): { routes: { state?: { routes: { name: string }[] } }[] } })
  .getRouterState().routes[0].state!.routes.map((r) => r.name);

/** The real router: a link over the running app, or opened cold. */
async function open(initialUrl: string) {
  await renderRouter(
    {
      _layout: () => <Stack />,
      index: Index,
      setup: () => <Text>camera</Text>,
      games: () => <Text>games</Text>,
      onboarding: () => <Text>onboarding</Text>,
      'p/[code]': PartnerCode,
    },
    { initialUrl }
  );
}
const go = (href: string) => act(async () => router.push(href as never));
const close = async () => {
  await fireEvent.press(await screen.findByText('Close'));
  await act(async () => {});
};

beforeEach(() => {
  setLocale('en');
  mockPrefs.onboardingDone = true;
  (applyPartnerCode as jest.Mock).mockResolvedValue('invalid');
});

// 2026-11-30, POCO X3: closing left two camera screens, both live over one camera session.
test('a link over the camera: closing goes back to that camera, not to a second one', async () => {
  await open('/setup');
  await go('/p/NOPE');
  await close();
  expect(stack()).toEqual(['setup']);
});

test('two links in a row, or one over another screen: still one camera', async () => {
  await open('/setup');
  await go('/games');
  await go('/p/NOPE');
  await go('/p/NOPE2');
  await close();
  expect(stack()).toEqual(['setup']);
});

test('a link opened cold: closing shows the camera alone', async () => {
  await open('/p/NOPE');
  await close();
  expect(stack()).toEqual(['setup']);
});

test('a link before the onboarding: closing shows the onboarding', async () => {
  mockPrefs.onboardingDone = false;
  await open('/p/NOPE');
  await close();
  expect(stack()).toEqual(['onboarding']);
});
