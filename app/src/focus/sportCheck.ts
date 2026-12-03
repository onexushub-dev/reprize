import type { BallSportId, RecordingSportId, Session } from '../data/schema';

/** Apple's scene labels that mean another sport (test 43: beach tennis comes out as "volleyball"). */
export const OTHER_SPORT_LABELS = ['volleyball', 'tennis', 'ping_pong', 'badminton', 'soccer', 'football'];
/** Test 43: another sport's label at 0.4 or more, with "basketball" under 0.1 — 14 of 18 other sports, 0 of 75 basketball. */
export const OTHER_SPORT_MIN = 0.4;
export const BASKETBALL_MAX = 0.1;

/** The classifier's labels → another sport for sure, or allowed (unsure is allowed). */
export function sportVerdict(labels: Record<string, number>): 'other' | 'allow' {
  const other = Math.max(0, ...OTHER_SPORT_LABELS.map((l) => labels[l] || 0));
  const basketball = labels.basketball || 0;
  return other >= OTHER_SPORT_MIN && basketball < BASKETBALL_MAX ? 'other' : 'allow';
}

/**
 * Spec 2026-11-11: the sports with a Seguir a Bola model (the Bola card shows only for them). Tennis (2026-11-30): its
 * Jogadores is made from the ball too (`tennisPlayers`).
 */
export const BALL_SPORTS: BallSportId[] = ['basquete', 'beachTennis', 'tenis'];

/** The sport sheet's sports, in its order (spec 2026-11-11 §3). */
export const RECORDING_SPORTS: RecordingSportId[] = [
  'basquete',
  'beachTennis',
  'tenis',
  'futevolei',
  'futebol',
  'volei',
  'voleiPraia',
  'handebol',
  'outro',
];

export function hasBallModel(sport: RecordingSportId | undefined): sport is BallSportId {
  return sport !== undefined && (BALL_SPORTS as RecordingSportId[]).includes(sport);
}

/** How the recording's sport came: worked out by itself, chosen by the player, or taken from the previous recording. */
export type SportHow = 'detected' | 'chosen' | 'inherited';

/** Recordings made in a sport mode (before the single court mode) say their sport themselves. */
const MODE_SPORTS: Partial<Record<Session['sport'], RecordingSportId>> = {
  beachTennis: 'beachTennis',
  futevolei: 'futevolei',
  voleiPraia: 'voleiPraia',
};

/**
 * The recording's sport and how it came (spec 2026-11-11); undefined = not known (nothing marked: the sport sheet opens
 * with nothing selected). Only rule 2's own answer counts as worked out by itself: test 51's ended in basketball by
 * default.
 */
export function recordingSportOf(
  session: Session | undefined,
): { sport: RecordingSportId; how: SportHow } | undefined {
  if (!session) return undefined;
  const b = session.ballSport;
  if (b && b.sport) return { sport: b.sport, how: b.inherited ? 'inherited' : 'chosen' };
  const mode = MODE_SPORTS[session.sport];
  if (mode !== undefined) return { sport: mode, how: 'chosen' };
  if (b && b.unlocked) return { sport: 'basquete', how: 'chosen' };
  if (b && (b.rule === 2 || b.rule === SPORT_RULE) && b.auto !== undefined && b.auto !== 'unsure' && b.auto !== 'other') {
    return { sport: b.auto, how: 'detected' };
  }
  return undefined;
}

/** The sport Seguir a Bola analyses this recording as (its model and rules); undefined = no Bola for it. */
export function ballSportIdOf(session: Session | undefined): BallSportId | undefined {
  const r = recordingSportOf(session);
  return r !== undefined && hasBallModel(r.sport) ? r.sport : undefined;
}

/**
 * Spec 2026-11-11, phase 1 (before the native ball probe): Apple's "basketball" label at this or more names basketball
 * (13 of 75 basketball clips in test 43, no other sport); under it, unsure.
 */
export const BASKETBALL_SURE = 0.3;

/**
 * Test 51 (2026-11-10): the floor of the classifier's 3 frames (native `SportFloor`, the lab's `sport_sand.py`): a sand
 * court is beach tennis'. Sand-coloured share of the bottom of the picture >= 0.2 and its grain >= 4.5 (wooden floors
 * are sand-coloured but smooth): in the lab 0 of 79 basketball clips, 39 of 43 beach tennis clips; beach volleyball /
 * futevôlei also pass half the time (Victor, 2026-11-10: accepted for now).
 */
export const SAND_MIN = 0.2;
export const SAND_GRAIN_MIN = 4.5;

/** Whether the labels' floor is a sand court; undefined = a build without the floor measure. */
export function sandFloor(labels: Record<string, number> | undefined): boolean | undefined {
  if (!labels) return undefined;
  const sand = labels._floorSand;
  const grain = labels._floorTex;
  if (typeof sand !== 'number' || typeof grain !== 'number') return undefined;
  return sand >= SAND_MIN && grain >= SAND_GRAIN_MIN;
}

/**
 * 2026-12-03 (Victor: never a sport without enough certainty): Apple's "tennis" label at TENNIS_SURE or more, with
 * "basketball" under TENNIS_BASKETBALL_MAX and "tennis" over TENNIS_MARGIN times every other ball game's label, names
 * tennis. In the 473-clip test (lab replica on the Mac): 113 of 153 tennis clips (39 of 58 of Victor's own court), no
 * clip of another sport or without a game; the closest misses were volleyball (its label 2x "tennis" or more) and a
 * basketball clip with "tennis" 0.50 and "basketball" 0.12. Padel and pickleball were not in the test.
 */
export const TENNIS_SURE = 0.1;
export const TENNIS_BASKETBALL_MAX = 0.05;
export const TENNIS_MARGIN = 2;
/** Labels "tennis" has to beat to name tennis ("badminton" comes with tennis on most tennis courts, so it is not one). */
const TENNIS_RIVALS = ['volleyball', 'soccer', 'football', 'ping_pong'];
/**
 * A sand-coloured, grainy floor with Apple sure of tennis and not of volleyball is a hard court with a beige surround
 * (3 tennis clips in the 2026-12-03 test; the most "tennis" on a beach tennis clip was 0.46): unsure, not beach tennis.
 */
export const SAND_TENNIS_CONFLICT = 0.5;
export const SAND_VOLLEYBALL_MAX = 0.1;

/** The rule `autoSport` follows; recordings looked at with an older one are looked at again. */
export const SPORT_RULE = 3;
/** A recording still unsure is looked at again on the next clips opened, up to this many clips in all. */
export const SPORT_TRIES = 3;

/**
 * The sport a recording is worked out as, with no question (spec 2026-11-11 §4.2; rule 3, 2026-12-03): no proof, no
 * sport. A sand court is beach tennis, unless Apple is sure of tennis there (unsure); Apple sure of tennis (TENNIS_SURE)
 * is tennis; another sport for sure (test 43) is unsure (the sheet shows every sport); Apple's "basketball" label at
 * BASKETBALL_SURE or more is basketball; anything else is unsure. Never basketball by default (a living room with a
 * person walking came out basketball, 2026-11-11). undefined = a build without the floor measure.
 */
export function autoSport(labels: Record<string, number>): RecordingSportId | 'unsure' | undefined {
  const sand = sandFloor(labels);
  if (sand === undefined) return undefined;
  const tennis = labels.tennis || 0;
  if (sand) {
    return tennis >= SAND_TENNIS_CONFLICT && (labels.volleyball || 0) < SAND_VOLLEYBALL_MAX ? 'unsure' : 'beachTennis';
  }
  const basketball = labels.basketball || 0;
  const rival = Math.max(0, ...TENNIS_RIVALS.map((l) => labels[l] || 0));
  if (tennis >= TENNIS_SURE && basketball < TENNIS_BASKETBALL_MAX && tennis > TENNIS_MARGIN * rival) return 'tenis';
  if (sportVerdict(labels) === 'other') return 'unsure';
  return basketball >= BASKETBALL_SURE ? 'basquete' : 'unsure';
}

/** Spec 2026-11-11 decision 3: a recording takes the sport of one started at most this long before it. */
export const INHERIT_MS = 3 * 60 * 60 * 1000;

/**
 * The sport this recording takes from the previous one (spec 2026-11-11 decision 3): the latest recording started at
 * most INHERIT_MS before it whose sport is known, unless the floors disagree (sand in one, not in the other); undefined
 * = none.
 */
export function inheritedSport(
  session: Session,
  others: Session[],
  labels: Record<string, number> | undefined,
): RecordingSportId | undefined {
  let best: Session | undefined;
  for (const o of others) {
    if (o.id === session.id || o.startedAt >= session.startedAt) continue;
    if (session.startedAt - o.startedAt > INHERIT_MS) continue;
    if (best === undefined || o.startedAt > best.startedAt) best = o;
  }
  if (best === undefined) return undefined;
  const prev = recordingSportOf(best);
  if (prev === undefined) return undefined;
  const mine = sandFloor(labels);
  const theirs = sandFloor(best.ballSport ? best.ballSport.labels : undefined);
  if (mine !== undefined && theirs !== undefined && mine !== theirs) return undefined;
  return prev.sport;
}

/**
 * Whether the recording's sport still has to be worked out on this clip: never looked at, looked at with an older rule,
 * or still unsure after fewer than SPORT_TRIES other clips (rule 3, 2026-12-03). A sport chosen or inherited is never
 * looked at again. `clipId` undefined = any clip.
 */
export function sportNeedsCheck(session: Session | undefined, clipId?: string): boolean {
  if (!session) return false;
  if (MODE_SPORTS[session.sport] !== undefined) return false;
  const b = session.ballSport;
  if (!b) return true;
  if (b.sport || b.unlocked) return false;
  if (b.rule !== SPORT_RULE) return true;
  if (b.auto !== 'unsure') return false;
  const tried = b.tried || [];
  return tried.length < SPORT_TRIES && (clipId === undefined || !tried.includes(clipId));
}

/** Whether to ask the player for the sport: worked out and still unknown, nothing chosen (rule 3, 2026-12-03). */
export function sportUnknown(session: Session | undefined): boolean {
  if (!session || recordingSportOf(session) !== undefined) return false;
  const b = session.ballSport;
  return b !== undefined && b.rule === SPORT_RULE;
}

/**
 * Whether this clip shows the notice asking for the sport (Victor, 2026-12-03): the sport is still unknown and this is
 * the first clip where it was asked (or none was yet).
 */
export function sportAskShows(session: Session | undefined, clipId: string): boolean {
  if (!sportUnknown(session)) return false;
  const asked = session && session.ballSport ? session.ballSport.askedOn : undefined;
  return asked === undefined || asked === clipId;
}

/** The labels the field test reads on the Diagnóstico screen: the sports' ones and the strongest others. */
export function labelSummary(labels: Record<string, number>): string {
  const keys = ['basketball', ...OTHER_SPORT_LABELS, '_floorSand', '_floorTex'];
  const sports = keys.filter((k) => labels[k] !== undefined).map((k) => `${k} ${labels[k].toFixed(2)}`);
  const top = Object.entries(labels)
    .filter(([k]) => !keys.includes(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k} ${v.toFixed(2)}`);
  return [...sports, ...top].join(', ') || 'nada';
}
