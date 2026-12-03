import type { Session } from '../../data/schema';
import {
  autoSport,
  ballSportIdOf,
  INHERIT_MS,
  inheritedSport,
  labelSummary,
  recordingSportOf,
  SPORT_TRIES,
  sportNeedsCheck,
  sportAskShows,
  sportUnknown,
  sportVerdict,
} from '../sportCheck';

test('test 43 rule: another sport for sure only with its label >= 0.4 and no basketball', () => {
  expect(sportVerdict({ volleyball: 0.75, people: 0.8 })).toBe('other');
  expect(sportVerdict({ tennis: 0.4 })).toBe('other');
  expect(sportVerdict({ volleyball: 0.39 })).toBe('allow');
  // yt-basket-04: tennis 0.50 but basketball 0.12
  expect(sportVerdict({ tennis: 0.5, basketball: 0.12 })).toBe('allow');
  expect(sportVerdict({ people: 0.8, structure: 0.7 })).toBe('allow');
  expect(sportVerdict({})).toBe('allow');
});

test('spec 2026-11-11: the recording\'s sport and how it came', () => {
  const s = (extra: Partial<Session>): Session => ({ id: 's', sport: 'quadra', startedAt: 0, ...extra });
  expect(recordingSportOf(undefined)).toBeUndefined();
  expect(recordingSportOf(s({}))).toBeUndefined();
  // test 51's answer ended in basketball by default: not trusted
  expect(recordingSportOf(s({ ballSport: { v: 1, verdict: 'allow', auto: 'basquete' } }))).toBeUndefined();
  expect(recordingSportOf(s({ ballSport: { v: 1, verdict: 'allow', auto: 'basquete', rule: 2 } }))).toEqual({
    sport: 'basquete',
    how: 'detected',
  });
  expect(recordingSportOf(s({ ballSport: { v: 1, verdict: 'allow', auto: 'unsure', rule: 2 } }))).toBeUndefined();
  expect(recordingSportOf(s({ ballSport: { v: 1, verdict: 'allow', sport: 'tenis' } }))).toEqual({ sport: 'tenis', how: 'chosen' });
  expect(recordingSportOf(s({ ballSport: { v: 1, verdict: 'allow', sport: 'futebol', inherited: true } }))).toEqual({
    sport: 'futebol',
    how: 'inherited',
  });
  expect(recordingSportOf(s({ sport: 'futevolei' }))).toEqual({ sport: 'futevolei', how: 'chosen' });
  expect(recordingSportOf(s({ ballSport: { v: 1, verdict: 'other', unlocked: true } }))).toEqual({ sport: 'basquete', how: 'chosen' });
});

test('the Diagnóstico line: the sports first, then the strongest other labels', () => {
  expect(labelSummary({ volleyball: 0.751, people: 0.76, adult: 0.7, sport: 0.75, sky: 0.1 })).toBe(
    'volleyball 0.75, people 0.76, sport 0.75, adult 0.70',
  );
});

test('the sport Seguir a Bola analyses a recording as: only a sport with a ball model', () => {
  const s = (extra: Partial<Session>): Session => ({ id: 's', sport: 'quadra', startedAt: 0, ...extra });
  expect(ballSportIdOf(undefined)).toBeUndefined();
  expect(ballSportIdOf(s({}))).toBeUndefined();
  expect(ballSportIdOf(s({ ballSport: { v: 1, verdict: 'other', unlocked: true } }))).toBe('basquete');
  expect(ballSportIdOf(s({ ballSport: { v: 1, verdict: 'other', sport: 'beachTennis' } }))).toBe('beachTennis');
  expect(ballSportIdOf(s({ ballSport: { v: 1, verdict: 'allow', sport: 'tenis' } }))).toBe('tenis');
  expect(ballSportIdOf(s({ ballSport: { v: 1, verdict: 'allow', sport: 'futevolei' } }))).toBeUndefined();
  expect(ballSportIdOf(s({ sport: 'beachTennis' }))).toBe('beachTennis');
  expect(ballSportIdOf(s({ sport: 'futevolei' }))).toBeUndefined();
  expect(ballSportIdOf(s({ ballSport: { v: 1, verdict: 'allow', auto: 'beachTennis', rule: 2 } }))).toBe('beachTennis');
});

test('spec 2026-11-11: no proof, no sport — never basketball by default', () => {
  // arena A / B (lab): sand 0.54-0.80, grain 5-15
  expect(autoSport({ volleyball: 0.75, _floorSand: 0.79, _floorTex: 14.7 })).toBe('beachTennis');
  // the living room with a person walking (2026-11-11): nothing to say it is basketball
  expect(autoSport({ people: 0.8, _floorSand: 0.1, _floorTex: 3 })).toBe('unsure');
  // a wooden gym with a weak basketball label: unsure
  expect(autoSport({ basketball: 0.12, _floorSand: 0.44, _floorTex: 4.1 })).toBe('unsure');
  // Apple sure it is basketball
  expect(autoSport({ basketball: 0.31, _floorSand: 0.04, _floorTex: 9 })).toBe('basquete');
  // indoor volleyball: another sport for sure, so unsure (the sheet shows every sport)
  expect(autoSport({ volleyball: 0.62, _floorSand: 0.51, _floorTex: 1.3 })).toBe('unsure');
  // a build without the floor measure: not worked out
  expect(autoSport({ volleyball: 0.62 })).toBeUndefined();
});

test('spec 2026-11-11: which recordings still have their sport to work out', () => {
  const s = (extra: Partial<Session>): Session => ({ id: 's', sport: 'quadra', startedAt: 0, ...extra });
  expect(sportNeedsCheck(undefined)).toBe(false);
  expect(sportNeedsCheck(s({}))).toBe(true);
  // looked at with test 51's rule: again
  expect(sportNeedsCheck(s({ ballSport: { v: 1, verdict: 'allow', labels: {}, auto: 'basquete' } }))).toBe(true);
  // looked at with rule 2 (before tennis, 2026-12-03): again, even when it named a sport
  expect(sportNeedsCheck(s({ ballSport: { v: 1, verdict: 'allow', labels: {}, auto: 'unsure', rule: 2 } }))).toBe(true);
  expect(sportNeedsCheck(s({ ballSport: { v: 1, verdict: 'allow', labels: {}, auto: 'beachTennis', rule: 2 } }))).toBe(true);
  // rule 3 named a sport: done
  expect(sportNeedsCheck(s({ ballSport: { v: 1, verdict: 'allow', auto: 'tenis', rule: 3, tried: ['a'] } }), 'b')).toBe(false);
  // rule 3 unsure: another clip is looked at, the same clip is not, and it stops after SPORT_TRIES clips
  const unsure = (tried: string[]) => s({ ballSport: { v: 1, verdict: 'allow', auto: 'unsure', rule: 3, tried } });
  expect(sportNeedsCheck(unsure(['a']), 'b')).toBe(true);
  expect(sportNeedsCheck(unsure(['a']), 'a')).toBe(false);
  expect(SPORT_TRIES).toBe(3);
  expect(sportNeedsCheck(unsure(['a', 'b', 'c']), 'd')).toBe(false);
  // a build without the floor measure (no answer): not looked at again, as before
  expect(sportNeedsCheck(s({ ballSport: { v: 1, verdict: 'allow', labels: {}, rule: 3, tried: ['a'] } }), 'b')).toBe(false);
  expect(sportNeedsCheck(s({ ballSport: { v: 1, verdict: 'allow', sport: 'tenis' } }))).toBe(false);
  expect(sportNeedsCheck(s({ sport: 'beachTennis' }))).toBe(false);
  expect(sportNeedsCheck(s({ sport: 'voleiPraia' }))).toBe(false);
});

test('spec 2026-11-11: the previous recording\'s sport, within 3 h, unless the floors disagree', () => {
  const H = 60 * 60 * 1000;
  const sand = { _floorSand: 0.7, _floorTex: 9 };
  const gym = { _floorSand: 0.05, _floorTex: 9 };
  const me: Session = { id: 'me', sport: 'quadra', startedAt: 10 * H };
  const bt: Session = { id: 'a', sport: 'quadra', startedAt: 9 * H, ballSport: { v: 1, verdict: 'allow', sport: 'beachTennis', labels: sand } };
  const old: Session = { id: 'b', sport: 'quadra', startedAt: 10 * H - INHERIT_MS - 1, ballSport: { v: 1, verdict: 'allow', sport: 'tenis' } };
  const unknown: Session = { id: 'c', sport: 'quadra', startedAt: 9.5 * H, ballSport: { v: 1, verdict: 'allow', auto: 'unsure', rule: 2 } };
  expect(inheritedSport(me, [bt], sand)).toBe('beachTennis');
  // the floors disagree: this recording's own detection decides
  expect(inheritedSport(me, [bt], gym)).toBeUndefined();
  // no floor measured here: inherited
  expect(inheritedSport(me, [bt], undefined)).toBe('beachTennis');
  // more than 3 h before
  expect(inheritedSport(me, [old], undefined)).toBeUndefined();
  // the latest one counts, and it did not know its sport
  expect(inheritedSport(me, [bt, unknown], sand)).toBeUndefined();
  // a later recording is not "previous"
  expect(inheritedSport({ ...me, startedAt: 8 * H }, [bt], sand)).toBeUndefined();
});

test('rule 3 (2026-12-03): tennis only when Apple is sure of it, and never against the evidence', () => {
  // quadra-a (Victor's lesson court): tennis 0.32, badminton with it
  expect(autoSport({ tennis: 0.32, badminton: 0.2, racquet: 0.9, _floorSand: 0.01, _floorTex: 3 })).toBe('tenis');
  // too weak
  expect(autoSport({ tennis: 0.09, _floorSand: 0.01, _floorTex: 3 })).toBe('unsure');
  // indoor volleyball with a "tennis" label (yt1105-volei-b: tennis 0.20, volleyball 0.43): not twice the rival
  expect(autoSport({ tennis: 0.2, volleyball: 0.43, _floorSand: 0.05, _floorTex: 2 })).toBe('unsure');
  expect(autoSport({ tennis: 0.2, volleyball: 0.11, _floorSand: 0.05, _floorTex: 2 })).toBe('unsure');
  // yt-basket-04: tennis 0.50 but basketball 0.12
  expect(autoSport({ tennis: 0.5, basketball: 0.12, _floorSand: 0.05, _floorTex: 2 })).toBe('unsure');
  expect(autoSport({ tennis: 0.5, basketball: 0.05, _floorSand: 0.05, _floorTex: 2 })).toBe('unsure');
  // a hard court with a beige surround reads as sand (tenis-yh-06a: tennis 0.55, volleyball 0.06): unsure
  expect(autoSport({ tennis: 0.55, volleyball: 0.06, _floorSand: 0.26, _floorTex: 6.3 })).toBe('unsure');
  // beach tennis with some "tennis" (the most in the test: 0.46) and volleyball: still beach tennis
  expect(autoSport({ tennis: 0.46, volleyball: 0.9, _floorSand: 0.6, _floorTex: 9 })).toBe('beachTennis');
  expect(autoSport({ tennis: 0.6, volleyball: 0.3, _floorSand: 0.6, _floorTex: 9 })).toBe('beachTennis');
});

test('rule 3: the player is asked for the sport only once it was looked at and is still unknown', () => {
  const s = (extra: Partial<Session>): Session => ({ id: 's', sport: 'quadra', startedAt: 0, ...extra });
  expect(sportUnknown(undefined)).toBe(false);
  // not looked at yet: no question while it works
  expect(sportUnknown(s({}))).toBe(false);
  expect(sportUnknown(s({ ballSport: { v: 1, verdict: 'allow', auto: 'unsure', rule: 2 } }))).toBe(false);
  expect(sportUnknown(s({ ballSport: { v: 1, verdict: 'allow', auto: 'unsure', rule: 3, tried: ['a'] } }))).toBe(true);
  expect(sportUnknown(s({ ballSport: { v: 1, verdict: 'allow', auto: 'tenis', rule: 3 } }))).toBe(false);
  expect(sportUnknown(s({ ballSport: { v: 1, verdict: 'allow', auto: 'unsure', rule: 3, sport: 'futebol' } }))).toBe(false);
  expect(sportUnknown(s({ sport: 'beachTennis' }))).toBe(false);
});

test('2026-12-03: the ask shows on the first clip where it was shown, and only there', () => {
  const s = (extra: Partial<Session>): Session => ({ id: 's', sport: 'quadra', startedAt: 0, ...extra });
  const unknown = { v: 1 as const, verdict: 'allow' as const, auto: 'unsure' as const, rule: 3 as const, tried: ['a'] };
  expect(sportAskShows(s({ ballSport: unknown }), 'a')).toBe(true);
  expect(sportAskShows(s({ ballSport: { ...unknown, askedOn: 'a' } }), 'a')).toBe(true);
  expect(sportAskShows(s({ ballSport: { ...unknown, askedOn: 'a' } }), 'b')).toBe(false);
  expect(sportAskShows(s({ ballSport: { ...unknown, sport: 'tenis', askedOn: 'a' } }), 'a')).toBe(false);
  expect(sportAskShows(s({}), 'a')).toBe(false);
});
