import { createRepo, type KV } from '../../data/repo';
import { ballSportIdOf } from '../../focus/sportCheck';
import { DEV_IMPORT_ENABLED, IMPORT_SPORTS, importableVideos, importVideo, modeFor, sportLabel } from '../devImport';

function memoryKV(map = new Map<string, string>()): KV {
  return {
    getString: (k) => map.get(k),
    set: (k, v) => void map.set(k, v),
    delete: (k) => void map.delete(k),
    keys: () => [...map.keys()],
  };
}

function setup(durationMs = 8553) {
  let n = 0;
  const repo = createRepo(memoryKV(), { exists: () => true, sizeBytes: () => 1 }, () => `id-${++n}`);
  const copies: [string, string][] = [];
  const deps = {
    repo,
    copy: async (src: string, out: string) => {
      copies.push([src, out]);
      return { durationMs };
    },
    clipPath: (name: string) => `/docs/clips/${name}`,
    now: () => 1000,
  };
  return { repo, copies, deps };
}

test('off unless the build asked for it (tests, store builds)', () => {
  expect(DEV_IMPORT_ENABLED).toBe(false);
});

test('every sport with a ball model can be chosen', () => {
  expect(IMPORT_SPORTS).toEqual(['basquete', 'beachTennis', 'tenis']);
  expect(IMPORT_SPORTS.map(sportLabel)).toEqual(['Basquete', 'Beach tennis', 'Tênis']);
});

test('only the videos of the folder, in name order', () => {
  expect(importableVideos(['b.MOV', '.hidden.mp4', 'notes.txt', 'a.mp4', 'c.m4v'])).toEqual(['a.mp4', 'b.MOV', 'c.m4v']);
});

test.each([
  ['beachTennis', 'beachTennis'],
  ['tenis', 'quadra'],
  ['basquete', 'quadra'],
] as const)('a video imported as %s: a paid, ended recording of that sport with one clip of the whole video', async (sport, mode) => {
  const { repo, copies, deps } = setup();
  const clip = await importVideo('/docs/importar/11.mp4', '11.mp4', sport, deps);
  expect(copies).toEqual([['/docs/importar/11.mp4', '/docs/clips/importado-1000.mp4']]);
  expect(clip).toMatchObject({ path: '/docs/clips/importado-1000.mp4', durationMs: 8553, trim: { startMs: 0, endMs: 8553 } });
  const session = repo.getSession(clip.sessionId)!;
  expect(session).toMatchObject({ sport: mode, paid: true, endedAt: 1000, name: 'Importado · 11.mp4' });
  expect(ballSportIdOf(session)).toBe(sport);
  expect(modeFor(sport)).toBe(mode);
});

test('a file that is not a video makes no recording', async () => {
  const { repo, deps } = setup(0);
  await expect(importVideo('/docs/importar/x.mp4', 'x.mp4', 'beachTennis', deps)).rejects.toThrow();
  expect(repo.listSessions()).toEqual([]);
});
