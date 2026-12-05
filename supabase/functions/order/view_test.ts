import assert from 'node:assert/strict';

import { buildAnswer, fileName, type OrderClip, sortItems, validCode } from './view.ts';

const event = { name: 'Copa X', slug: 'copa-x' };
const now = new Date('2026-12-10T12:00:00Z');
const until = '2026-12-14T12:00:00Z';
const paid = { state: 'paid' as const, downloadUntil: until, event, email: 'ana@example.com' };
const clip = (id: string, label: string, original: string | null = `o/${id}`, focus: string | null = `f/${id}`): OrderClip => ({
  id,
  label,
  originalKey: original,
  focusKey: focus,
  coverKey: `c/${id}`,
});

function spy() {
  const calls: string[] = [];
  const sign = (key: string, name: string) => {
    calls.push(key);
    return Promise.resolve(`signed:${key}:${name}`);
  };
  return { calls, sign };
}

Deno.test('rejects malformed codes', () => {
  assert.equal(validCode('abc'), false);
  assert.equal(validCode('a/b...'), false);
  assert.equal(validCode('abcdefghijklmnopqrst v'), false);
  assert.equal(validCode(42), false);
  assert.equal(validCode('abcdefghijklmnopqrstuv'), true);
});

Deno.test('unknown order is not_found', async () => {
  const { calls, sign } = spy();
  assert.deepEqual(await buildAnswer(null, [], now, sign), { state: 'not_found' });
  assert.equal(calls.length, 0);
});

Deno.test('pending, expired and refunded orders answer their state without signing', async () => {
  for (const state of ['pending', 'expired', 'refunded'] as const) {
    const { calls, sign } = spy();
    const answer = await buildAnswer({ state, downloadUntil: until, event, email: 'ana@example.com' }, [{ label: 'x', clips: [clip('1', 'x')] }], now, sign);
    assert.deepEqual(answer, { state });
    assert.equal(calls.length, 0);
  }
});

Deno.test('paid within the window signs both files of every clip', async () => {
  const { calls, sign } = spy();
  const answer = await buildAnswer(paid, [{ label: 'Final · Clipe 3', clips: [clip('1', 'Final · Clipe 3')] }], now, sign);
  assert.deepEqual(answer, {
    state: 'paid',
    event,
    downloadUntil: until,
    email: 'ana@example.com',
    items: [{
      label: 'Final · Clipe 3',
      files: [{
        label: 'Final · Clipe 3',
        original: 'signed:o/1:copa-x-final-clipe-3.mp4',
        focus: 'signed:f/1:copa-x-final-clipe-3-foco.mp4',
        cover: 'c/1',
        removed: false,
      }],
    }],
  });
  assert.deepEqual(calls, ['o/1', 'f/1']);
});

Deno.test('a game item lists its clips in order', async () => {
  const { sign } = spy();
  const answer = await buildAnswer(paid, [{ label: 'Final', clips: [clip('a', 'Clipe 1'), clip('b', 'Clipe 2')] }], now, sign);
  assert.equal(answer.state, 'paid');
  if (answer.state === 'paid') assert.deepEqual(answer.items[0].files.map((f) => f.label), ['Clipe 1', 'Clipe 2']);
});

Deno.test('a clip whose files are gone is removed and not signed', async () => {
  const { calls, sign } = spy();
  const answer = await buildAnswer(paid, [{ label: 'Old', clips: [clip('', 'Old', null, null)] }], now, sign);
  assert.equal(answer.state, 'paid');
  if (answer.state === 'paid') {
    assert.deepEqual(answer.items[0].files, [{ label: 'Old', original: null, focus: null, cover: 'c/', removed: true }]);
  }
  assert.equal(calls.length, 0);
});

Deno.test('a clip without a focus file has focus null and is not removed', async () => {
  const { calls, sign } = spy();
  const answer = await buildAnswer(paid, [{ label: 'A', clips: [clip('1', 'A', 'o/1', null)] }], now, sign);
  assert.equal(answer.state, 'paid');
  if (answer.state === 'paid') {
    const file = answer.items[0].files[0];
    assert.equal(file.focus, null);
    assert.equal(file.removed, false);
    assert.equal(file.original, 'signed:o/1:copa-x-a.mp4');
  }
  assert.deepEqual(calls, ['o/1']);
});

Deno.test('after download_until the order has ended', async () => {
  const { calls, sign } = spy();
  const late = new Date('2026-12-14T12:00:01Z');
  assert.deepEqual(await buildAnswer(paid, [{ label: 'x', clips: [clip('1', 'x')] }], late, sign), {
    state: 'ended',
    event,
    downloadUntil: until,
    email: 'ana@example.com',
  });
  assert.equal(calls.length, 0);
});

Deno.test('fileName', () => {
  assert.equal(fileName('copa-x', 'Final · Clipe 3', true), 'copa-x-final-clipe-3-foco.mp4');
  assert.equal(fileName('copa-x', 'Semifinal Último · Clipe 2', false), 'copa-x-semifinal-ultimo-clipe-2.mp4');
  assert.equal(fileName('copa-x', '---', false), 'copa-x.mp4');
  assert.equal(fileName('copa-x', 'a'.repeat(100), false), `copa-x-${'a'.repeat(80)}.mp4`);
});

Deno.test('sortItems puts games first, then by label', () => {
  const sorted = sortItems([
    { kind: 'clip', label: 'B', clips: [] },
    { kind: 'game', label: 'Z', clips: [] },
    { kind: 'clip', label: 'A', clips: [] },
    { kind: 'game', label: 'M', clips: [] },
  ]);
  assert.deepEqual(sorted.map((i) => i.label), ['M', 'Z', 'A', 'B']);
});

Deno.test('two games\' clip 1 get different file names with their game names', async () => {
  const { sign } = spy();
  const game = (name: string): { label: string; clips: OrderClip[] } => ({
    label: `Jogo: ${name}`,
    clips: [{ ...clip(name, 'Clipe 1'), fileLabel: `${name} · Clipe 1` }],
  });
  const answer = await buildAnswer(paid, [game('Final'), game('Semifinal')], now, sign);
  assert.equal(answer.state, 'paid');
  if (answer.state === 'paid') {
    assert.deepEqual(answer.items.map((i) => i.files[0].label), ['Clipe 1', 'Clipe 1']);
    assert.equal(answer.items[0].files[0].original, 'signed:o/Final:copa-x-final-clipe-1.mp4');
    assert.equal(answer.items[1].files[0].focus, 'signed:f/Semifinal:copa-x-semifinal-clipe-1-foco.mp4');
  }
});

Deno.test('paid answer carries the e-mail and each file\'s cover key', async () => {
  const a = await buildAnswer(paid, [{ label: 'Clipe 1', clips: [clip('1', 'Clipe 1')] }], now, spy().sign);
  assert.equal(a.state, 'paid');
  if (a.state !== 'paid') return;
  assert.equal(a.email, 'ana@example.com');
  assert.equal(a.items[0].files[0].cover, 'c/1');
});
Deno.test('a removed file keeps its cover; a clip without one answers null', async () => {
  const removed = { ...clip('2', 'X', null), coverKey: 'c/2' };
  const bare = { ...clip('3', 'Y'), coverKey: null };
  const a = await buildAnswer(paid, [{ label: 'J', clips: [removed, bare] }], now, spy().sign);
  if (a.state !== 'paid') throw new Error(a.state);
  assert.deepEqual(a.items[0].files.map((f) => f.cover), ['c/2', null]);
});
Deno.test('ended answer carries the e-mail', async () => {
  const a = await buildAnswer(paid, [], new Date('2026-12-20T00:00:00Z'), spy().sign);
  assert.deepEqual(a, { state: 'ended', event, downloadUntil: until, email: 'ana@example.com' });
});
