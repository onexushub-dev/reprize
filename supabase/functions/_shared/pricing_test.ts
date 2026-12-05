// deno test supabase/functions/_shared/pricing_test.ts
import { deepStrictEqual as assertEquals } from 'node:assert/strict';

import cases from './pricing_cases.json' with { type: 'json' };
import { quote } from './pricing.ts';

for (const c of cases) {
  Deno.test(`pricing parity: ${c.name}`, () => {
    const q = quote(c.picked, c.games, c.prices);
    assertEquals(q.totalCents, c.totalCents);
    assertEquals([...q.wholeGames].sort(), [...c.wholeGames].sort());
  });
}
