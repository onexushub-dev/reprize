import type { DownloadEntry, DownloadItem } from '../../../modules/replay-camera/src/ReplayCamera.types';
import type { Clip, Session, SessionReceived } from '../../data/schema';
import type { OpenedClip } from '../receivedClip';
import { createRepo } from '../../data/repo';
import { CHECK_MS, createReceiveQueue, downloadId, LOOK_MS, type OpenResult } from '../receiveQueue';

const clip = (position: number, ready = true, url = `u/${position}.mp4`): OpenedClip => ({
  position,
  bytes: 10,
  durationMs: 30000,
  edit: { number: position },
  ready,
  video: ready ? url : undefined,
  focus: ready && position === 1 ? `u/${position}.focus.json` : undefined,
  thumb: `u/${position}.jpg`,
});

const active = (clips: OpenedClip[]): OpenResult => ({
  state: 'active',
  shareId: 'sh',
  kind: 'recording',
  title: null,
  sport: null,
  from: 'Ana',
  expiresAt: 'x',
  total: 3,
  clips,
});

/**
 * A stand-in for the system's background downloads: files stay `running` until the test finishes them, but the stills,
 * which come down at once unless `slowStills`.
 */
function fakeNative(slowStills = false) {
  const files = new Map<string, DownloadEntry>();
  const native = {
    available: () => true,
    start: jest.fn((items: DownloadItem[], paused: boolean) => {
      for (const i of items) {
        const status = paused ? 'paused' : !slowStills && i.id.endsWith('/thumb') ? 'done' : 'running';
        files.set(i.id, { id: i.id, url: i.url, path: i.path, status, bytes: 0, received: 0, attempts: 0, queuedAt: 0 });
      }
    }),
    state: () => [...files.values()],
    pause: jest.fn(() => {
      for (const e of files.values()) if (e.status === 'running') e.status = 'paused';
    }),
    resume: jest.fn(() => {
      for (const e of files.values()) if (e.status === 'paused') e.status = 'running';
    }),
    remove: jest.fn((ids: string[]) => ids.forEach((id) => files.delete(id))),
  };
  const end = (position: number, kind: 'video' | 'focus' | 'ball' | 'thumb' | 'copy', ok = true) => {
    const id = downloadId('sh', position, kind);
    const entry = files.get(id);
    if (entry !== undefined) entry.status = ok ? 'done' : 'failed';
    return { id, ok };
  };
  return { native, files, end };
}

function setup(
  options: { opened?: OpenResult; now?: () => number; received?: Partial<SessionReceived>; others?: Session[]; slowStills?: boolean } = {},
) {
  const session: Session = {
    id: 's1',
    sport: 'quadra',
    startedAt: 0,
    endedAt: 0,
    received: { shareId: 'sh', code: 'c', receivedAt: 0, expiresAt: 10_000, total: 3, ...options.received },
  };
  const clips: Clip[] = [];
  let opened: OpenResult = options.opened || active([clip(1), clip(2), clip(3, false)]);
  const later: (() => void)[] = [];
  const stored = new Map<string, OpenedClip[]>();
  const { native, files, end } = fakeNative(options.slowStills);
  const saved = jest.fn();
  const removeFile = jest.fn();
  const removeShareFiles = jest.fn();
  // Other received recordings (of the same group link, say): no clips of their own.
  let sessions: Session[] = [session, ...(options.others || [])];
  const byId = (id: string) => sessions.find((s) => s.id === id);
  const open = jest.fn(async (_code: string, _shareId?: string) => opened);
  const queue = createReceiveQueue({
    repo: {
      batch: (fn) => fn(),
      receivedSessions: () => sessions,
      getSession: (id) => byId(id),
      listClips: (id) => (id === 's1' ? clips : []),
      getClip: (id) => clips.find((c) => c.id === id),
      addReceivedClip: (input) => {
        const made = { ...input, id: `k${input.sharePosition}` };
        clips.push(made);
        return made;
      },
      updateClip: (id, patch) => {
        const at = clips.findIndex((c) => c.id === id);
        const next: Clip = { ...clips[at], ...patch };
        if ('remote' in patch && patch.remote === undefined) delete next.remote;
        clips[at] = next;
      },
      setReceivedEnded: (id, ended) => {
        const s = byId(id)!;
        s.received = { ...s.received!, ended };
      },
      setReceivedTotal: (id, total) => {
        const s = byId(id)!;
        s.received = { ...s.received!, total };
      },
      deleteSession: (id) => {
        sessions = sessions.filter((s) => s.id !== id);
        return [];
      },
      deleteClip: (id) => {
        const at = clips.findIndex((c) => c.id === id);
        if (at >= 0) clips.splice(at, 1);
      },
    },
    open,
    native,
    meta: { get: (id) => stored.get(id), set: (id, value) => void stored.set(id, value) },
    paths: (_shareId, position) => ({ video: `/r/${position}.mp4`, focus: `/r/${position}.focus.json`, ball: `/r/${position}.ball.json` }),
    now: options.now || (() => 1000),
    later: (fn) => {
      later.push(fn);
      return () => {};
    },
    log: () => {},
    removeFile,
    removeShareFiles,
    saved,
  });
  return {
    queue,
    session,
    clips,
    native,
    files,
    end,
    later,
    open,
    stored,
    saved,
    removeFile,
    removeShareFiles,
    sessions: () => sessions,
    setOpened: (o: OpenResult) => (opened = o),
  };
}

const startedIds = (native: { start: jest.Mock }) =>
  native.start.mock.calls.flatMap(([items]: [DownloadItem[]]) => items.map((i) => i.id));

test('opening a link brings down only the stills and framing files: no video comes down (2026-12-01)', async () => {
  const { queue, native } = setup();
  await queue.run('s1');
  expect(startedIds(native)).toEqual([
    'recv/sh/1/thumb',
    'recv/sh/1/focus',
    'recv/sh/2/thumb',
    'recv/sh/3/thumb',
  ]);
  expect(startedIds(native).some((id) => id.endsWith('/video'))).toBe(false);
});

test('a clip joins the recording in the cloud once its framing files settled, with its address', async () => {
  const { queue, clips, end } = setup();
  await queue.run('s1');
  // Clip 2 has no framing file: it is listed at once. Clip 1 waits for its focus file.
  expect(clips.map((c) => c.sharePosition)).toEqual([2]);
  // With its size in the cloud, for the recording's MB (2026-12-02).
  expect(clips[0]).toMatchObject({ path: '/r/2.mp4', remote: { url: 'u/2.mp4', bytes: 10 } });
  queue.handleDone(end(1, 'focus'));
  expect(clips.map((c) => c.sharePosition)).toEqual([2, 1]);
  expect(clips[1]).toMatchObject({ remote: { url: 'u/1.mp4' }, focus: { status: 'ready', file: '/r/1.focus.json' } });
});

test('a clip waits for its still, so its card never shows dark (2026-12-01)', async () => {
  const { queue, clips, end } = setup({ slowStills: true });
  await queue.run('s1');
  expect(clips).toHaveLength(0);
  queue.handleDone(end(2, 'thumb'));
  expect(clips.map((c) => c.sharePosition)).toEqual([2]);
});

test('a still that failed does not hold the clip back', async () => {
  const { queue, clips, end } = setup({ slowStills: true });
  await queue.run('s1');
  queue.handleDone(end(2, 'thumb', false));
  expect(clips.map((c) => c.sharePosition)).toEqual([2]);
});

test('a failed framing file does not hold the clip back', async () => {
  const { queue, clips, end } = setup();
  await queue.run('s1');
  queue.handleDone(end(1, 'focus', false));
  expect(clips.map((c) => c.sharePosition)).toContain(1);
  expect(clips.find((c) => c.sharePosition === 1)!.focus).toBeUndefined();
});

test('the progress lists every place of the share, how many are listed and how many saved', async () => {
  const { queue } = setup();
  await queue.run('s1');
  expect(queue.progress('s1')).toMatchObject({
    done: 1,
    total: 3,
    saved: 0,
    slots: [
      { position: 1, number: 1 },
      { position: 2, number: 2 },
      { position: 3, number: 3 },
    ],
    running: [],
    state: 'active',
  });
});

test('the sender still uploading: asked again later, and its clip joins then', async () => {
  const { queue, clips, later, setOpened } = setup();
  await queue.run('s1');
  expect(later).toHaveLength(1);
  setOpened(active([clip(1), clip(2), clip(3)]));
  later[0]();
  await new Promise((resolve) => setImmediate(resolve));
  expect(clips.map((c) => c.sharePosition).sort()).toEqual([2, 3]);
});

test('Salvar brings the video down to its place; the clip becomes one of the phone\'s', async () => {
  const { queue, clips, native, end, saved } = setup();
  await queue.run('s1');
  const saving = queue.save('k2');
  expect(native.start).toHaveBeenLastCalledWith([{ id: 'recv/sh/2/video', url: 'u/2.mp4', path: '/r/2.mp4' }], false);
  expect(queue.progress('s1').running).toEqual([2]);
  queue.handleDone(end(2, 'video'));
  await expect(saving).resolves.toBe(true);
  expect(clips[0].remote).toBeUndefined();
  expect(saved).toHaveBeenCalledTimes(1);
  expect(queue.progress('s1').saved).toBe(1);
  // Already on the phone: at once, nothing more comes down.
  native.start.mockClear();
  await expect(queue.save('k2')).resolves.toBe(true);
  expect(native.start).not.toHaveBeenCalled();
});

test('a video that failed to come down answers false and is asked for again on the next Salvar', async () => {
  const { queue, native, end } = setup();
  await queue.run('s1');
  const first = queue.save('k2');
  queue.handleDone(end(2, 'video', false));
  await expect(first).resolves.toBe(false);
  native.start.mockClear();
  void queue.save('k2');
  expect(native.start).toHaveBeenCalledWith([{ id: 'recv/sh/2/video', url: 'u/2.mp4', path: '/r/2.mp4' }], false);
});

test('a video that arrived while the app was closed makes the clip saved at the next launch, without the network', async () => {
  const { queue, clips, files, open } = setup();
  await queue.run('s1');
  files.set('recv/sh/2/video', { id: 'recv/sh/2/video', url: 'u/2.mp4', path: '/r/2.mp4', status: 'done', bytes: 1, received: 1, attempts: 1, queuedAt: 0 });
  open.mockClear();
  queue.sync();
  expect(clips.find((c) => c.sharePosition === 2)!.remote).toBeUndefined();
});

test('a fresh address from the server replaces the one kept on a clip in the cloud', async () => {
  const { queue, clips, setOpened } = setup();
  await queue.run('s1');
  setOpened(active([clip(1), clip(2, true, 'u/2-fresh.mp4'), clip(3, false)]));
  await queue.run('s1');
  expect(clips.find((c) => c.sharePosition === 2)!.remote).toEqual({ url: 'u/2-fresh.mp4', bytes: 10 });
});

test('saving during a recording waits, paused, until it ends (decision 16)', async () => {
  const { queue, native, files } = setup();
  await queue.run('s1');
  queue.setHold(true);
  void queue.save('k2');
  expect(native.start).toHaveBeenLastCalledWith([{ id: 'recv/sh/2/video', url: 'u/2.mp4', path: '/r/2.mp4' }], true);
  expect(queue.progress('s1').paused).toBe(true);
  queue.setHold(false);
  expect(files.get('recv/sh/2/video')!.status).toBe('running');
});

describe('Modo Foco on a clip in the cloud (2026-12-01)', () => {
  test('its video comes down without saving it: the clip stays in the cloud, with its video here', async () => {
    const { queue, clips, native, end, saved } = setup();
    await queue.run('s1');
    queue.study('k2');
    expect(startedIds(native)).toContain('recv/sh/2/copy');
    expect(native.start.mock.calls[native.start.mock.calls.length - 1][0][0]).toMatchObject({ url: 'u/2.mp4', path: '/r/2.mp4' });
    queue.study('k2');
    expect(startedIds(native).filter((id) => id === 'recv/sh/2/copy')).toHaveLength(1);
    queue.handleDone(end(2, 'copy'));
    expect(clips[0].remote).toEqual({ url: 'u/2.mp4', here: true, bytes: 10 });
    expect(saved).not.toHaveBeenCalled();
    expect(queue.progress('s1').saved).toBe(0);
  });

  test('how far its video came down, for the clip screen (nothing once it is here)', async () => {
    const { queue, files, end } = setup();
    await queue.run('s1');
    expect(queue.copyPercent('k2')).toBeUndefined();
    queue.study('k2');
    expect(queue.copyPercent('k2')).toBe(0);
    const copy = files.get('recv/sh/2/copy')!;
    copy.bytes = 200;
    copy.received = 80;
    expect(queue.copyPercent('k2')).toBe(40);
    copy.received = 200;
    expect(queue.copyPercent('k2')).toBe(99);
    queue.handleDone(end(2, 'copy'));
    expect(queue.copyPercent('k2')).toBeUndefined();
  });

  test('saving a clip whose video is here answers at once, with no new download', async () => {
    const { queue, clips, native, end, saved } = setup();
    await queue.run('s1');
    queue.study('k2');
    queue.handleDone(end(2, 'copy'));
    native.start.mockClear();
    await expect(queue.save('k2')).resolves.toBe(true);
    expect(native.start).not.toHaveBeenCalled();
    expect(clips[0].remote).toBeUndefined();
    expect(saved).toHaveBeenCalledTimes(1);
  });

  test('saving while its video comes down for Modo Foco waits for that copy', async () => {
    const { queue, clips, native, end } = setup();
    await queue.run('s1');
    queue.study('k2');
    native.start.mockClear();
    const saving = queue.save('k2');
    expect(native.start).not.toHaveBeenCalled();
    queue.handleDone(end(2, 'copy'));
    await expect(saving).resolves.toBe(true);
    expect(clips[0].remote).toBeUndefined();
  });

  test('a fresh address keeps the video here', async () => {
    const { queue, clips, end, setOpened } = setup();
    await queue.run('s1');
    queue.study('k2');
    queue.handleDone(end(2, 'copy'));
    setOpened(active([{ ...clip(1), video: 'u/1b.mp4' }, { ...clip(2), video: 'u/2b.mp4' }, clip(3, false)]));
    await queue.run('s1');
    expect(clips[0].remote).toEqual({ url: 'u/2b.mp4', here: true, bytes: 10 });
  });

  test('the link over: a clip not saved leaves with the video that came down for it', async () => {
    let now = 1000;
    const { queue, end, removeFile } = setup({ now: () => now });
    await queue.run('s1');
    queue.study('k2');
    queue.handleDone(end(2, 'copy'));
    now = 20_000;
    queue.sync();
    expect(removeFile).toHaveBeenCalledWith('/r/2.mp4');
    expect(removeFile).toHaveBeenCalledWith('/r/2.people.json');
  });
});

describe('a link that is over', () => {
  test('expired: the clips still in the cloud leave, the saved ones stay, and the recording with them', async () => {
    let now = 1000;
    const { queue, clips, end, sessions, removeFile } = setup({ now: () => now });
    await queue.run('s1');
    queue.handleDone(end(1, 'focus'));
    const saving = queue.save('k2');
    queue.handleDone(end(2, 'video'));
    await saving;
    now = 20_000;
    queue.sync();
    expect(clips.map((c) => c.sharePosition)).toEqual([2]);
    expect(sessions()).toHaveLength(1);
    // Clip 1's still and framing file left with it.
    expect(removeFile).toHaveBeenCalledWith('/r/1.thumb.jpg');
    expect(removeFile).toHaveBeenCalledWith('/r/1.focus.json');
  });

  test('expired with nothing saved: the recording leaves the phone', async () => {
    let now = 1000;
    const { queue, sessions, removeShareFiles } = setup({ now: () => now });
    await queue.run('s1');
    now = 20_000;
    queue.sync();
    expect(sessions()).toHaveLength(0);
    expect(removeShareFiles).toHaveBeenCalledWith('sh');
  });

  test('on screen, the clips in the cloud leave at once; the recording leaves once it closes (2026-12-01)', async () => {
    let now = 1000;
    const { queue, clips, sessions } = setup({ now: () => now });
    await queue.run('s1');
    const close = queue.opened('s1');
    now = 20_000;
    queue.sync();
    expect(clips).toHaveLength(0);
    expect(sessions()).toHaveLength(1);
    close();
    expect(sessions()).toHaveLength(0);
  });

  test('the recording and one of its clips open: it stays until both close', async () => {
    let now = 1000;
    const { queue, sessions } = setup({ now: () => now });
    await queue.run('s1');
    const closeRecording = queue.opened('s1');
    const closeClip = queue.opened('s1');
    now = 20_000;
    queue.sync();
    closeClip();
    closeClip();
    expect(sessions()).toHaveLength(1);
    closeRecording();
    expect(sessions()).toHaveLength(0);
  });

  test('while open, the link is asked about every LOOK_MS: turned off, the clips not saved leave at once', async () => {
    let now = 1000;
    const { queue, open, clips, later, setOpened, sessions } = setup({ now: () => now, received: { expiresAt: 1_000_000 } });
    await queue.run('s1');
    expect(clips).toHaveLength(1);
    const before = later.length;
    const close = queue.opened('s1');
    await new Promise((resolve) => setImmediate(resolve));
    expect(later).toHaveLength(before + 1);
    open.mockClear();
    setOpened({ state: 'off' });
    now += LOOK_MS;
    later[before]();
    await new Promise((resolve) => setImmediate(resolve));
    expect(open).toHaveBeenCalledTimes(1);
    expect(clips).toHaveLength(0);
    expect(sessions()).toHaveLength(1);
    close();
    expect(sessions()).toHaveLength(0);
  });

  test('a clip that would not play asks about its link, at most once per CHECK_MS', async () => {
    let now = 1000;
    const { queue, open, clips, setOpened } = setup({ now: () => now, received: { expiresAt: 1_000_000 } });
    await queue.run('s1');
    queue.opened('s1');
    await new Promise((resolve) => setImmediate(resolve));
    open.mockClear();
    setOpened({ state: 'off' });
    queue.check('s1');
    expect(open).not.toHaveBeenCalled();
    now += CHECK_MS;
    queue.check('s1');
    await new Promise((resolve) => setImmediate(resolve));
    expect(open).toHaveBeenCalledTimes(1);
    expect(clips).toHaveLength(0);
  });

  test('Salvar on a clip of a link that is over answers false', async () => {
    let now = 1000;
    const { queue } = setup({ now: () => now });
    await queue.run('s1');
    queue.opened('s1');
    now = 20_000;
    await expect(queue.save('k2')).resolves.toBe(false);
  });

  test('turned off: every recording of the group learns it from one call', async () => {
    const other: Session = {
      id: 's2',
      sport: 'quadra',
      startedAt: 0,
      received: { shareId: 'sh2', code: 'c', receivedAt: 0, expiresAt: 10_000, total: 2, groupId: 'g' },
    };
    const { queue, setOpened, sessions } = setup({ received: { groupId: 'g' }, others: [other] });
    setOpened({ state: 'off' });
    await queue.run('s1');
    expect(sessions()).toHaveLength(0);
  });

  test('the recording keeps only the places of its saved clips: none waits as "Carregando" (2026-12-02)', async () => {
    let now = 1000;
    const { queue, end, removeFile } = setup({ now: () => now });
    await queue.run('s1');
    queue.handleDone(end(1, 'focus'));
    const saving = queue.save('k2');
    queue.handleDone(end(2, 'video'));
    await saving;
    expect(queue.progress('s1').slots).toHaveLength(3);
    now = 20_000;
    queue.sync();
    expect(queue.progress('s1')).toMatchObject({ slots: [{ position: 2, number: 2 }], thumbs: {}, state: 'expired', saved: 1 });
    // The still of clip 3, which never joined (still uploading), leaves the phone too.
    expect(removeFile).toHaveBeenCalledWith('/r/3.thumb.jpg');
  });

  test('Gravações opened: one call per link with clips in the cloud, at most once per LOOK_MS; turned off, it leaves', async () => {
    let now = 1000;
    const { queue, open, setOpened, sessions } = setup({ now: () => now, received: { expiresAt: 1_000_000 } });
    await queue.run('s1');
    open.mockClear();
    setOpened({ state: 'off' });
    expect(queue.pending()).toEqual(['s1']);
    const first = queue.refresh();
    expect(first.checking).toEqual(['s1']);
    await first.done;
    expect(open).toHaveBeenCalledTimes(1);
    expect(sessions()).toHaveLength(0);
    // Over, or asked less than LOOK_MS ago: nothing asked again.
    now += 1000;
    expect(queue.refresh().checking).toEqual([]);
    expect(open).toHaveBeenCalledTimes(1);
  });

  test('Gravações opened: an expired recording leaves with no call', () => {
    let now = 1000;
    const { queue, open, sessions } = setup({ now: () => now });
    now = 20_000;
    const asked = queue.refresh();
    expect(asked.checking).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    expect(sessions()).toHaveLength(0);
  });

  test('Gravações opened: a group asks once for all its recordings, and each card waits', async () => {
    const other: Session = {
      id: 's2',
      sport: 'quadra',
      startedAt: 0,
      received: { shareId: 'sh2', code: 'c', receivedAt: 0, expiresAt: 1_000_000, total: 2, groupId: 'g' },
    };
    const { queue, open } = setup({ received: { groupId: 'g', expiresAt: 1_000_000 }, others: [other] });
    const asked = queue.refresh();
    expect(asked.checking).toEqual(['s1', 's2']);
    await asked.done;
    expect(open).toHaveBeenCalledTimes(1);
  });

  test('opening a recording with clips in the cloud asks about its link at most once per LOOK_MS', async () => {
    let now = 1000;
    const { queue, open } = setup({ now: () => now, received: { expiresAt: 1_000_000 } });
    await queue.run('s1');
    open.mockClear();
    queue.opened('s1')();
    queue.opened('s1')();
    await new Promise((resolve) => setImmediate(resolve));
    expect(open).toHaveBeenCalledTimes(1);
    now += LOOK_MS;
    queue.opened('s1')();
    await new Promise((resolve) => setImmediate(resolve));
    expect(open).toHaveBeenCalledTimes(2);
  });
});

test('a still that arrived shows on its place until the clip is listed, and the downloader forgets it', async () => {
  const { queue, native, end } = setup();
  await queue.run('s1');
  queue.handleDone(end(3, 'thumb'));
  expect(queue.progress('s1').thumbs).toEqual({ 3: 'file:///r/3.thumb.jpg' });
  expect(native.remove).toHaveBeenCalledWith(['recv/sh/3/thumb']);
});

test('files of a recording deleted on this phone are dropped', () => {
  const { queue, native, files } = setup();
  files.set('recv/gone/1/video', { id: 'recv/gone/1/video', url: 'u', path: 'p', status: 'running', bytes: 0, received: 0, attempts: 0, queuedAt: 0 });
  queue.sync();
  expect(native.remove).toHaveBeenCalledWith(['recv/gone/1/video']);
});

test('a group answer where a recording was expected lists nothing', async () => {
  const { queue, clips, setOpened } = setup();
  setOpened({ state: 'active', kind: 'group', shareId: 'g', from: null, expiresAt: 'x', total: 1, recordings: [] });
  await queue.run('s1');
  expect(clips).toHaveLength(0);
  expect(queue.progress('s1').state).toBe('error');
});

describe('the link changed after the clips were listed (Reprize Studio, 2026-12-04)', () => {
  const edited = (c: OpenedClip, edit: Record<string, unknown>): OpenedClip => ({ ...c, edit: { ...c.edit, ...edit } });

  test('a clip taken out of the link leaves the recording, and the count follows', async () => {
    const { queue, clips, session, setOpened } = setup({ opened: active([clip(1), clip(2), clip(3)]) });
    await queue.run('s1');
    expect(clips.map((c) => c.sharePosition).sort()).toEqual([2, 3]);
    setOpened({ ...active([clip(1), clip(2)]), total: 2 } as OpenResult);
    const close = queue.opened('s1');
    await new Promise((resolve) => setImmediate(resolve));
    close();
    expect(clips.map((c) => c.sharePosition)).toEqual([2]);
    expect(session.received!.total).toBe(2);
  });

  test('a clip whose edit changed is listed again with the new cut and name', async () => {
    const { queue, clips, setOpened, removeFile } = setup({ opened: active([clip(1), clip(2), clip(3)]) });
    await queue.run('s1');
    expect(clips.find((c) => c.sharePosition === 2)!.trim).toEqual({ startMs: 0, endMs: 30000 });
    setOpened(active([clip(1), edited(clip(2), { trim: { startMs: 1000, endMs: 5000 }, name: 'Cesta' }), clip(3)]));
    const close = queue.opened('s1');
    await new Promise((resolve) => setImmediate(resolve));
    close();
    const two = clips.find((c) => c.sharePosition === 2)!;
    expect(two).toMatchObject({ trim: { startMs: 1000, endMs: 5000 }, name: 'Cesta', remote: { url: 'u/2.mp4' } });
    expect(clips.filter((c) => c.sharePosition === 2)).toHaveLength(1);
    // Its still stays (the same video).
    expect(removeFile).not.toHaveBeenCalledWith('/r/2.jpg');
    // The clip that did not change is not touched.
    expect(clips.find((c) => c.sharePosition === 3)!.id).toBe('k3');
  });

  test('a clip saved on the phone is the person\'s: neither taken out nor redone', async () => {
    const { queue, clips, end, setOpened } = setup({ opened: active([clip(1), clip(2), clip(3)]) });
    await queue.run('s1');
    const saving = queue.save('k2');
    queue.handleDone(end(2, 'video'));
    await saving;
    setOpened({ ...active([clip(1), clip(3)]), total: 2 } as OpenResult);
    const close = queue.opened('s1');
    await new Promise((resolve) => setImmediate(resolve));
    close();
    expect(clips.find((c) => c.sharePosition === 2)).toMatchObject({ id: 'k2' });
    expect(clips.find((c) => c.sharePosition === 2)!.remote).toBeUndefined();
  });
});

test('an answer with fresh addresses for many clips redraws the screens once, not once per clip (2026-12-10)', async () => {
  const store = new Map<string, string>();
  let n = 0;
  const repo = createRepo(
    { getString: (k) => store.get(k), set: (k, v) => void store.set(k, v), delete: (k) => void store.delete(k) },
    { exists: () => true, sizeBytes: () => 1 },
    () => `id${++n}`,
  );
  const session = repo.startReceivedSession({ sport: 'quadra', now: 0, received: { shareId: 'sh', code: 'c', receivedAt: 0, expiresAt: 10_000, total: 12 } });
  const answer = (from: string) => ({ ...active(Array.from({ length: 12 }, (_, i) => clip(i + 1, true, `${from}/${i + 1}.mp4`))), total: 12 }) as OpenResult;
  let opened = answer('old');
  const stored = new Map<string, OpenedClip[]>();
  const { native, end } = fakeNative();
  const queue = createReceiveQueue({
    repo,
    open: async () => opened,
    native,
    meta: { get: (id) => stored.get(id), set: (id, value) => void stored.set(id, value) },
    paths: (_s, p) => ({ video: `/r/${p}.mp4`, focus: `/r/${p}.f`, ball: `/r/${p}.b` }),
    now: () => 1000,
    later: () => () => {},
    log: () => {},
  });
  const heard = jest.fn();
  repo.subscribe(heard);
  await queue.run(session.id);
  expect(repo.listClips(session.id)).toHaveLength(11); // clip 1 waits for its framing file
  expect(heard).toHaveBeenCalledTimes(1);
  queue.handleDone(end(1, 'focus'));
  expect(repo.listClips(session.id)).toHaveLength(12);

  heard.mockClear();
  opened = answer('new');
  await queue.refresh().done;
  expect(repo.listClips(session.id).every((c) => c.remote !== undefined && c.remote.url.startsWith('new/'))).toBe(true);
  expect(heard).toHaveBeenCalledTimes(1);

  // The link is over: its 12 clips leave with one notice too.
  heard.mockClear();
  repo.setReceivedEnded(session.id, 'off');
  heard.mockClear();
  queue.refresh();
  expect(repo.listSessions()).toEqual([]);
  expect(heard).toHaveBeenCalledTimes(1);
});
