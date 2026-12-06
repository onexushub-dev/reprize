// Answers an order by its code: its state and, when paid and inside the download window, 15-minute signed download
// URLs for both files of each clip. Called by the site's order page. Spec:
// docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md §1.3 and §2.3.
//
// POST { code } → OrderAnswer (view.ts). `not_found` answers 404, every other state 200. A malformed code or body is
// `not_found` too, so nothing more is revealed. The code is never logged.
import { db } from '../_shared/auth.ts';
import { sha256Hex } from '../_shared/codes.ts';
import { env, json, presignIn } from '../_shared/r2.ts';
import { buildAnswer, type OrderClip, sortItems, validCode } from './view.ts';

const check = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`db: ${r.error.message}`);
  return r.data;
};

type ClipRow = {
  id: string;
  position: number;
  name: string | null;
  original_key: string | null;
  focus_key: string | null;
  cover_key: string | null;
  formats?: string | null;
};

// formats: what the clip's game offers (event_games.formats): both files, only the original or only the Modo Foco one.
const toClip = (c: ClipRow, label: string, fileLabel?: string, formats = 'both'): OrderClip => ({
  id: c.id,
  label,
  fileLabel,
  originalKey: formats === 'focus' ? null : c.original_key,
  focusKey: formats === 'original' ? null : c.focus_key,
  coverKey: c.cover_key,
});
const gone = (label: string): OrderClip => ({ id: '', label, originalKey: null, focusKey: null, coverKey: null });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  let code: unknown;
  try {
    code = ((await req.json()) as { code?: unknown } | null)?.code;
  } catch {
    return json({ state: 'not_found' }, 404);
  }
  if (!validCode(code)) return json({ state: 'not_found' }, 404);

  try {
    const row = check(
      await db
        .from('orders')
        .select('id, state, download_until, email, events(name, slug)')
        .eq('code_hash', `\\x${await sha256Hex(code)}`)
        .maybeSingle(),
    );
    const ev = row === null ? null : (Array.isArray(row.events) ? row.events[0] : row.events);
    const order = row === null || !ev
      ? null
      : { state: row.state, downloadUntil: row.download_until, email: row.email, event: { name: ev.name, slug: ev.slug } };

    const items: { kind: 'clip' | 'game' | 'athlete'; label: string; clips: OrderClip[] }[] = [];
    if (order !== null && order.state === 'paid') {
      const rows = check(
        await db.from('order_items').select('kind, clip_id, game_id, label').eq('order_id', row!.id),
      ) ?? [];
      const clipIds = rows.flatMap((r) => (r.kind === 'clip' && r.clip_id ? [r.clip_id as string] : []));
      const gameIds = rows.flatMap((r) => (r.kind === 'game' && r.game_id ? [r.game_id as string] : []));
      const columns = 'id, game_id, position, name, original_key, focus_key, cover_key, formats';
      // What was paid stays the buyer's: published or not.
      const single = clipIds.length === 0
        ? []
        : check(await db.from('event_clips').select(columns).in('id', clipIds)) ?? [];
      const ofGames = gameIds.length === 0
        ? []
        : check(await db.from('event_clips').select(columns).in('game_id', gameIds).order('position')) ?? [];
      const games = gameIds.length === 0
        ? []
        : check(await db.from('event_games').select('id, name').in('id', gameIds)) ?? [];
      // What each clip's game offers (both files, only the original, or only the Modo Foco one).
      const clipGames = [...new Set([...single, ...ofGames].map((c) => c.game_id as string))];
      const formats = new Map(
        clipGames.length === 0
          ? []
          : (check(await db.from('event_games').select('id, formats').in('id', clipGames)) ?? [])
            .map((g) => [g.id as string, g.formats as string]),
      );
      for (const r of rows) {
        if (r.kind === 'clip') {
          const c = single.find((x) => x.id === r.clip_id);
          items.push({ kind: 'clip', label: r.label, clips: [c ? toClip(c, r.label, undefined, c.formats ?? formats.get(c.game_id as string)) : gone(r.label)] });
        } else if (r.kind === 'game') {
          const gameName = games.find((g) => g.id === r.game_id)?.name ?? r.label;
          const clips = ofGames.filter((x) => x.game_id === r.game_id).sort((a, b) => a.position - b.position);
          items.push({
            kind: 'game',
            label: r.label,
            clips: clips.length === 0
              ? [gone(r.label)]
              : clips.map((c) => {
                const label = c.name || `Clipe ${c.position}`;
                return toClip(c, label, `${gameName} · ${label}`, c.formats ?? formats.get(c.game_id as string));
              }),
          });
        }
      }
    }

    const answer = await buildAnswer(
      order,
      sortItems(items),
      new Date(),
      (key, name) =>
        presignIn(env('R2_BUCKET'), key, 'GET', 900, {
          // No space and no quotes: a space travels as '+' in the signed query, which the bucket may not accept.
          // The names are [a-z0-9.-] only, so a bare token is valid.
          'response-content-disposition': `attachment;filename=${name}`,
        }),
    );
    return json(answer, answer.state === 'not_found' ? 404 : 200);
  } catch (e) {
    console.error('order', e instanceof Error ? e.message : String(e));
    return json({ error: 'server' }, 500);
  }
});
