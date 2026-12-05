// Shared with the site: lp:src/data/pricing.ts must stay identical to this file (except for its `money` helper).
// Both run the same cases in pricing_cases.json, so a change here needs the same change there.
/**
 * What a cart of clips costs in a championship's gallery (Reprize Studio). Used by the page, to show the total as the
 * athlete picks, and by the checkout, which works it out again on the server from the database's prices: what the page
 * shows is never trusted.
 *
 * Rules (set per championship in the Studio):
 * - each clip costs `clipCents`; the clips bought one by one, from any game, together take the best discount tier
 *   their count reaches (3 clips 20% off, 6 clips 30% off…);
 * - a game whose every clip is in the cart can go as a whole game for `gameCents` (the game's own price, or the
 *   championship's), when that is cheaper; the cart always takes the cheapest way.
 */
export type Tier = { min: number; pct: number };
export type Prices = { clipCents: number; gameCents: number | null; tiers: Tier[] };
export type PricedGame = { id: string; clips: string[]; gameCents?: number | null };

export type Quote = {
  /** What is paid, in cents. */
  totalCents: number;
  /** What the clips would cost one by one, with no discount. */
  fullCents: number;
  /** Games bought whole. */
  wholeGames: string[];
  /** Clips bought one by one. */
  looseClips: string[];
  /** The tier the loose clips reached, if any. */
  tier: Tier | null;
};

export function bestTier(count: number, tiers: Tier[]): Tier | null {
  let best: Tier | null = null;
  for (const t of tiers) if (count >= t.min && (!best || t.pct > best.pct)) best = t;
  return best;
}

function looseCost(count: number, prices: Prices): number {
  const tier = bestTier(count, prices.tiers);
  return Math.round(count * prices.clipCents * (1 - (tier ? tier.pct : 0) / 100));
}

export function quote(picked: Iterable<string>, games: PricedGame[], prices: Prices): Quote {
  const chosen = new Set(picked);
  const full = games.filter((g) => g.clips.length > 0 && g.clips.every((c) => chosen.has(c)) && (g.gameCents ?? prices.gameCents));
  const inFull = new Set(full.flatMap((g) => g.clips));
  const alwaysLoose = [...chosen].filter((c) => !inFull.has(c));

  // Every way of taking the complete games whole or clip by clip (at most 2^10 ways; past 10 complete games the rest
  // go whole, which is what such a cart wants anyway).
  const tried = full.slice(0, 10);
  const forced = full.slice(10);
  let best: Quote | null = null;
  for (let mask = 0; mask < 1 << tried.length; mask++) {
    const whole = [...forced, ...tried.filter((_, i) => mask & (1 << i))];
    const loose = [...alwaysLoose, ...tried.filter((_, i) => !(mask & (1 << i))).flatMap((g) => g.clips)];
    const total = whole.reduce((sum, g) => sum + (g.gameCents ?? prices.gameCents ?? 0), 0) + looseCost(loose.length, prices);
    if (!best || total < best.totalCents) {
      best = {
        totalCents: total,
        fullCents: chosen.size * prices.clipCents,
        wholeGames: whole.map((g) => g.id),
        looseClips: loose,
        tier: bestTier(loose.length, prices.tiers),
      };
    }
  }
  return best ?? { totalCents: 0, fullCents: 0, wholeGames: [], looseClips: [], tier: null };
}
