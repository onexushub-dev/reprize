import { act, fireEvent, screen } from '@testing-library/react-native';
import { router, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { setLocale } from '../../i18n';
import { receiveShare } from '../../cloud/receive';
import { openKeptShare } from '../../install/openKeptShare';
import { keepPendingShare, takePendingShare } from '../../install/shareReferrer';
import * as Linking from 'expo-linking';
import { applyPartnerCode } from '../../partner';
import Index from '../index';
import PartnerCode from '../p/[code]';
import SharedLink from '../v/[code]';

const mockPrefs = { onboardingDone: true };
const mockKv = new Map<string, string>();
jest.mock('../../data/mmkv', () => ({
  repo: { getPrefs: () => mockPrefs },
  kv: { getString: (k: string) => mockKv.get(k), set: (k: string, v: string) => mockKv.set(k, v), delete: (k: string) => mockKv.delete(k) },
}));
jest.mock('../../cloud/receive', () => ({ receiveShare: jest.fn() }));
jest.mock('../../install/shareReferrer', () => ({
  ...jest.requireActual('../../install/shareReferrer'),
  readShareReferrer: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../analytics', () => ({ track: jest.fn() }));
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
      'v/[code]': SharedLink,
      'session/[id]': () => <Text>recording</Text>,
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
  mockKv.clear();
  jest.restoreAllMocks();
  (receiveShare as jest.Mock).mockClear();
  (receiveShare as jest.Mock).mockResolvedValue({ ok: true, kind: 'recording', sessionId: 's1' });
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

const CODE = 'abcdefghijklmnopqrstuv';

describe('a recording kept from the install', () => {
  test('opens /v/<code> with the onboarding under it', async () => {
    mockPrefs.onboardingDone = false;
    keepPendingShare(CODE);
    await open('/');
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    await act(async () => {
      await openKeptShare();
    });
    expect(receiveShare).toHaveBeenCalledWith(CODE);
    expect(stack()).toEqual(['onboarding', 'session/[id]']);
    expect(takePendingShare()).toBeNull();
  });

  test('a link that opened the app wins: the kept code is dropped and not opened', async () => {
    keepPendingShare(CODE);
    await open('/setup');
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue('https://reprizeapp.com/v/other');
    await act(async () => {
      await openKeptShare();
    });
    expect(receiveShare).not.toHaveBeenCalled();
    expect(takePendingShare()).toBeNull();
  });

  test('offline: the code is still kept for the next start', async () => {
    (receiveShare as jest.Mock).mockResolvedValue({ ok: false, state: 'error' });
    keepPendingShare(CODE);
    await open('/setup');
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    await act(async () => {
      await openKeptShare();
    });
    expect(await screen.findByText('Try again')).toBeTruthy();
    expect(takePendingShare()).toBe(CODE);
  });

  test('a direct link opened while a code is kept drops the kept code', async () => {
    keepPendingShare(CODE);
    await open('/v/zyxwvutsrqponmlkjihgfe');
    await act(async () => {});
    expect(receiveShare).toHaveBeenCalledWith('zyxwvutsrqponmlkjihgfe');
    expect(takePendingShare()).toBeNull();
  });
});
