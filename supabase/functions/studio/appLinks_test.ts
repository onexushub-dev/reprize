import { assertEquals } from 'jsr:@std/assert@1';

import { appCodeProblem, appLinkPlan, appLinkUntil } from './appLinks.ts';

const event = { app_links: true, sales_end_at: '2026-12-20T12:00:00.000Z', files_deleted_at: null };
const game = { published: true, app_code: 'A'.repeat(22), app_code_at: '2026-12-01T09:00:00.000Z' };

Deno.test('on sale: sales end + 7 days', () => {
  assertEquals(appLinkUntil(event, game), '2026-12-27T12:00:00.000Z');
});

Deno.test('not on sale: the day the code was saved + 37 days', () => {
  assertEquals(appLinkUntil({ ...event, sales_end_at: null }, game), '2027-01-07T09:00:00.000Z');
});

Deno.test('switch off, unpublished, no code or files deleted: no link', () => {
  assertEquals(appLinkUntil({ ...event, app_links: false }, game), null);
  assertEquals(appLinkUntil(event, { ...game, published: false }), null);
  assertEquals(appLinkUntil(event, { ...game, app_code: null }), null);
  assertEquals(appLinkUntil({ ...event, files_deleted_at: '2026-12-05T00:00:00.000Z' }, game), null);
});

const now = Date.parse('2026-12-10T00:00:00.000Z');
const live = { id: 's1', kind: 'recording', state: 'active', expires_at: '2026-12-11T00:00:00.000Z', joined: false };
const group = { ...live, id: 'g1', kind: 'group', joined: true };

Deno.test('own recording is accepted', () => {
  assertEquals(appCodeProblem(live, 's1', false, false, now), null);
});

Deno.test('a joined group that holds the recording is accepted', () => {
  assertEquals(appCodeProblem(group, 's1', true, false, now), null);
});

Deno.test('a plain group link is refused', () => {
  assertEquals(appCodeProblem({ ...group, joined: false }, 's1', true, false, now), 'group_link');
});

Deno.test('another recording, or a joined group without it, is refused', () => {
  assertEquals(appCodeProblem(live, 's2', false, false, now), 'not_this_recording');
  assertEquals(appCodeProblem(live, null, false, false, now), 'not_this_recording');
  assertEquals(appCodeProblem(group, 's1', false, false, now), 'not_this_recording');
});

Deno.test('off, expired, reported and missing links', () => {
  assertEquals(appCodeProblem({ ...live, state: 'off' }, 's1', false, false, now), 'share_off');
  assertEquals(appCodeProblem({ ...live, state: 'expired', expires_at: '2026-12-09T00:00:00.000Z' }, 's1', false, false, now), 'share_expired');
  assertEquals(appCodeProblem({ ...live, expires_at: '2026-12-09T00:00:00.000Z' }, 's1', false, false, now), 'share_expired');
  assertEquals(appCodeProblem(live, 's1', false, true, now), 'share_removed');
  assertEquals(appCodeProblem(null, 's1', false, false, now), 'not_found');
});

Deno.test('appLinkPlan: one entry per code, the latest date wins, null only when nobody wants it', () => {
  const a = '2026-12-27T12:00:00.000Z', b = '2027-01-07T09:00:00.000Z';
  assertEquals(appLinkPlan([{ code: 'X', until: null }, { code: 'X', until: a }]), [{ code: 'X', until: a }]);
  assertEquals(appLinkPlan([{ code: 'X', until: a }, { code: 'X', until: null }]), [{ code: 'X', until: a }]);
  assertEquals(appLinkPlan([{ code: 'X', until: a }, { code: 'X', until: b }]), [{ code: 'X', until: b }]);
  assertEquals(appLinkPlan([{ code: 'X', until: b }, { code: 'X', until: a }]), [{ code: 'X', until: b }]);
  assertEquals(appLinkPlan([{ code: 'X', until: null }, { code: 'X', until: null }]), [{ code: 'X', until: null }]);
  assertEquals(appLinkPlan([{ code: 'X', until: a }, { code: 'Y', until: null }]), [{ code: 'X', until: a }, { code: 'Y', until: null }]);
});
