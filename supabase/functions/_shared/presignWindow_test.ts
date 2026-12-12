// deno test supabase/functions/_shared/
import { deepStrictEqual as assertEquals } from 'node:assert/strict';

import { MAX_PRESIGN_SECONDS, presignSeconds } from './presignWindow.ts';

const NOW = Date.parse('2026-12-12T12:00:00.000Z');
const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();

Deno.test('presignSeconds: less than the cap left: what is left', () => {
  assertEquals(presignSeconds(at(3600), NOW), 3600);
});

Deno.test('presignSeconds: a kept-alive share (weeks left) is capped under the 7 days R2 allows', () => {
  assertEquals(presignSeconds(at(30 * 86400), NOW), MAX_PRESIGN_SECONDS);
  assertEquals(presignSeconds(at(MAX_PRESIGN_SECONDS), NOW), MAX_PRESIGN_SECONDS);
  assertEquals(MAX_PRESIGN_SECONDS < 7 * 86400, true);
});

Deno.test('presignSeconds: already past (or about to end): 60 seconds', () => {
  assertEquals(presignSeconds(at(-5000), NOW), 60);
  assertEquals(presignSeconds(at(10), NOW), 60);
});
