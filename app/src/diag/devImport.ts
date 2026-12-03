// TEMP(dev-import, 2026-12-03): local diagnostics builds only (app.config.js `devImport`); goes with the Diagnóstico.
import Constants from 'expo-constants';

import type { Repo } from '../data/repo';
import type { BallSportId, Clip, Session } from '../data/schema';
import { BALL_SPORTS } from '../focus/sportCheck';

/**
 * Importar vídeo (Victor, 2026-12-03): a video recorded elsewhere (another build, another app) becomes a recording of
 * this phone in the sport chosen, so Jogadores and Bola run on it with that sport's model. Only in local builds made
 * with REPRIZE_DIAGNOSTICS=1: EAS production and testflight builds have it off, and their Info.plist has no Files
 * access to the app's folder.
 */
export const DEV_IMPORT_ENABLED = Constants.expoConfig?.extra?.devImport === true;

/** The folder inside the app's Documents (Arquivos > No meu iPhone > Reprize, or Finder) the videos are copied to. */
export const IMPORT_FOLDER = 'importar';

/** Every sport with a ball model today (`BALL_SPORTS`): a model added later shows up here by itself. */
export const IMPORT_SPORTS: BallSportId[] = BALL_SPORTS;

const LABELS: Partial<Record<BallSportId, string>> = { basquete: 'Basquete', beachTennis: 'Beach tennis', tenis: 'Tênis' };

export function sportLabel(sport: BallSportId): string {
  return LABELS[sport] || sport;
}

/** The videos among a folder's file names, in name order (hidden files left out). */
export function importableVideos(names: string[]): string[] {
  return names.filter((n) => !n.startsWith('.') && /\.(mp4|mov|m4v)$/i.test(n)).sort();
}

/** The recording mode an imported recording is made in (its sport is set apart, in `ballSport`). */
export function modeFor(sport: BallSportId): Session['sport'] {
  return sport === 'beachTennis' ? 'beachTennis' : 'quadra';
}

export type ImportDeps = {
  repo: Pick<Repo, 'startSession' | 'renameSession' | 'setBallSport' | 'addClip' | 'endSession'>;
  /** Copies the video to `out` (the native cut over the whole file) and says how long it is. */
  copy: (src: string, out: string) => Promise<{ durationMs: number }>;
  /** Where a clip file of this name goes (the app's clips folder). */
  clipPath: (name: string) => string;
  now: () => number;
};

/**
 * The video at `src` as a new recording (ended, paid: nothing locked in a test) with one clip of the whole video and
 * the sport chosen, so the editor offers Jogadores and Bola with that sport's model. Returns the clip.
 */
export async function importVideo(src: string, name: string, sport: BallSportId, deps: ImportDeps): Promise<Clip> {
  const now = deps.now();
  const out = deps.clipPath(`importado-${now}.mp4`);
  const { durationMs } = await deps.copy(src, out);
  if (!(durationMs > 0)) throw new Error('o vídeo não tem duração');
  const session = deps.repo.startSession(modeFor(sport), now, { paid: true });
  deps.repo.renameSession(session.id, `Importado · ${name}`);
  deps.repo.setBallSport(session.id, { v: 1, verdict: 'allow', sport });
  const clip = deps.repo.addClip({ sessionId: session.id, createdAt: now, source: 'screen', path: out, durationMs }, durationMs);
  deps.repo.endSession(session.id, now);
  return clip;
}
