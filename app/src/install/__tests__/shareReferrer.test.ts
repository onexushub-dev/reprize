import { Platform } from 'react-native';

import { dropPendingShare, keepPendingShare, readShareReferrer, shareCodeFromReferrer, takePendingShare } from '../shareReferrer';

const mockData = new Map<string, string>();
const mockTrack = jest.fn();
const mockReferrer = jest.fn();
const mockInstalledAt = jest.fn();

jest.mock('../../data/mmkv', () => ({
  kv: {
    getString: (k: string) => mockData.get(k),
    set: (k: string, v: string) => void mockData.set(k, v),
    delete: (k: string) => void mockData.delete(k),
  },
}));
jest.mock('../../analytics', () => ({ track: (...a: unknown[]) => mockTrack(...a) }));
jest.mock('expo-application', () => ({
  getInstallReferrerAsync: () => mockReferrer(),
  getInstallationTimeAsync: () => mockInstalledAt(),
}));

const CODE = 'aB3dE5gH7jK9mN1pQ3sT5u';
const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const deps = { now: () => NOW };
const unavailable = () => Object.assign(new Error('no api'), { code: 'ERR_APPLICATION_INSTALL_REFERRER_UNAVAILABLE' });
const busy = () => Object.assign(new Error('busy'), { code: 'ERR_APPLICATION_INSTALL_REFERRER_SERVICE_DISCONNECTED' });
const sent = () => mockTrack.mock.calls;

describe('shareCodeFromReferrer', () => {
  it('reads share=<code>', () => {
    expect(shareCodeFromReferrer(`share=${CODE}&utm_source=wa`)).toBe(CODE);
  });
  it('reads a percent-encoded referrer, once or twice', () => {
    expect(shareCodeFromReferrer(`share%3D${CODE}%26utm_source%3Dwa`)).toBe(CODE);
    expect(shareCodeFromReferrer(`share%253D${CODE}`)).toBe(CODE);
  });
  it('finds it beside a partner code', () => {
    expect(shareCodeFromReferrer(`partner=ABC&share=${CODE}`)).toBe(CODE);
  });
  it('rejects a code that is not 22 letters and digits', () => {
    expect(shareCodeFromReferrer(`share=${CODE.slice(1)}`)).toBeNull();
    expect(shareCodeFromReferrer(`share=${CODE}x`)).toBeNull();
    expect(shareCodeFromReferrer(`share=${CODE.slice(1)}-`)).toBeNull();
  });
  it('is null without a share parameter', () => {
    expect(shareCodeFromReferrer('utm_source=google-play')).toBeNull();
    expect(shareCodeFromReferrer('')).toBeNull();
    expect(shareCodeFromReferrer(null)).toBeNull();
    expect(shareCodeFromReferrer(undefined)).toBeNull();
  });
});

describe('readShareReferrer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockData.clear();
    Platform.OS = 'android';
    mockInstalledAt.mockResolvedValue(new Date(NOW - HOUR));
    mockReferrer.mockResolvedValue(`share=${CODE}&utm_source=wa`);
  });

  it('keeps the code of a fresh install and marks it checked', async () => {
    await readShareReferrer(deps);
    expect(takePendingShare()).toBe(CODE);
    expect(takePendingShare()).toBeNull();
    expect(mockData.get('install.shareReferrerChecked')).toBe('true');
    expect(sent()).not.toContainEqual(expect.arrayContaining(['share_install_link']));
  });

  it('does nothing on iOS', async () => {
    Platform.OS = 'ios';
    await readShareReferrer(deps);
    expect(mockReferrer).not.toHaveBeenCalled();
    expect(mockData.size).toBe(0);
  });

  it('does not read again once checked', async () => {
    mockData.set('install.shareReferrerChecked', 'true');
    await readShareReferrer(deps);
    expect(mockInstalledAt).not.toHaveBeenCalled();
    expect(mockReferrer).not.toHaveBeenCalled();
  });

  it('leaves an install older than 24 h, marked checked', async () => {
    mockInstalledAt.mockResolvedValue(new Date(NOW - 25 * HOUR));
    await readShareReferrer(deps);
    expect(mockReferrer).not.toHaveBeenCalled();
    expect(takePendingShare()).toBeNull();
    expect(mockData.get('install.shareReferrerChecked')).toBe('true');
  });

  it('marks checked when the Play Store has no referrer API', async () => {
    mockReferrer.mockRejectedValue(unavailable());
    await readShareReferrer(deps);
    expect(mockReferrer).toHaveBeenCalledTimes(1);
    expect(mockData.get('install.shareReferrerChecked')).toBe('true');
    expect(takePendingShare()).toBeNull();
  });

  it('reports a referrer without a code as none, and one with a bad code as invalid', async () => {
    mockReferrer.mockResolvedValue('utm_source=google-play');
    await readShareReferrer(deps);
    expect(sent()).toContainEqual(['share_install_link', { source: 'install_referrer', outcome: 'none' }]);
    mockData.clear();
    mockReferrer.mockResolvedValue('share=short');
    await readShareReferrer(deps);
    expect(sent()).toContainEqual(['share_install_link', { source: 'install_referrer', outcome: 'invalid' }]);
    expect(takePendingShare()).toBeNull();
    expect(mockData.get('install.shareReferrerChecked')).toBe('true');
  });

  describe('a busy Play Store', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('is asked again after 3 s in the same launch', async () => {
      mockReferrer.mockRejectedValueOnce(busy()).mockResolvedValueOnce(`share=${CODE}`);
      const done = readShareReferrer(deps);
      await jest.advanceTimersByTimeAsync(3000);
      await done;
      expect(mockReferrer).toHaveBeenCalledTimes(2);
      expect(takePendingShare()).toBe(CODE);
    });

    it('counts a failed launch, and gives up at the fifth', async () => {
      mockReferrer.mockRejectedValue(busy());
      for (let i = 1; i <= 4; i++) {
        const done = readShareReferrer(deps);
        await jest.advanceTimersByTimeAsync(3000);
        await done;
        expect(mockData.get('install.shareReferrerFailures')).toBe(String(i));
        expect(mockData.get('install.shareReferrerChecked')).toBeUndefined();
      }
      expect(sent().filter((c) => c[0] === 'share_install_link')).toHaveLength(4);
      expect(sent()[0]).toEqual(['share_install_link', { source: 'install_referrer', outcome: 'failed' }]);
      const done = readShareReferrer(deps);
      await jest.advanceTimersByTimeAsync(3000);
      await done;
      expect(mockData.get('install.shareReferrerChecked')).toBe('true');
    });
  });
});

describe('the pending share', () => {
  beforeEach(() => mockData.clear());
  it('is kept, taken once, or dropped', () => {
    keepPendingShare(CODE);
    expect(takePendingShare()).toBe(CODE);
    expect(takePendingShare()).toBeNull();
    keepPendingShare(CODE);
    dropPendingShare();
    expect(takePendingShare()).toBeNull();
  });
});
