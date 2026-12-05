import { assertEquals } from 'jsr:@std/assert@1';

import { JOINED_EPOCH, joinClips } from './joinedClips.ts';

const at = (minute: number) => JOINED_EPOCH + 300 * 864e5 + minute * 60_000;
const clip = (camera: string, position: number, minute?: number): { position: number; camera: string; edit: Record<string, unknown> } => ({
  position,
  camera,
  edit: minute === undefined ? {} : { createdAt: at(minute) },
});

Deno.test('cameras interleave by the time of the play, numbered 1, 2, 3', () => {
  const out = joinClips([[clip('A', 1, 1), clip('A', 2, 5)], [clip('B', 1, 3), clip('B', 2, 7)]]);
  assertEquals(out.map((c) => `${c.camera}${c.edit.number}`), ['A1', 'B2', 'A3', 'B4']);
});

Deno.test('a position stays the same when a later clip arrives', () => {
  const before = joinClips([[clip('A', 1, 1)], [clip('B', 1, 3)]]);
  const after = joinClips([[clip('A', 1, 1), clip('A', 2, 2)], [clip('B', 1, 3)]]);
  assertEquals(before.map((c) => c.position), [after[0].position, after[2].position]);
});

Deno.test('clips without a time go last; same second on two cameras stays apart', () => {
  const out = joinClips([[clip('A', 1), clip('A', 2, 1)], [clip('B', 1, 1)]]);
  assertEquals(out.map((c) => c.camera), ['A', 'B', 'A']);
  assertEquals(new Set(out.map((c) => c.position)).size, 3);
  assertEquals(out.every((c) => c.position < 2 ** 31), true);
});
