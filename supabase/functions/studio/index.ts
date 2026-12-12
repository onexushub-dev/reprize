// The Reprize Studio CMS (the Mac app) writes the web gallery through this function: championships, games, clips,
// athletes, tags, uploads and publishing. Plan: "Reprize Studio: galeria e venda de clipes" (Claude Doc) and the
// migration 20261203200000_events.sql.
//
// Who may call: the team, with the key the Studio keeps in the Mac's Keychain (header x-studio-key = STUDIO_KEY). A
// staff login replaces the key later.
//
// Body: { action: string, ...arguments }. Answers JSON; errors are { error: code } with a 4xx or 5xx status.
//
// Files: covers and watermarked previews go to the public bucket (R2_EVENTS_PUBLIC_BUCKET, served by its own domain,
// cached), originals to the private one (R2_BUCKET, only through signed URLs after payment). Without a public bucket
// configured, everything goes to R2_BUCKET.
//
// Secrets: STUDIO_KEY, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, optional
// R2_EVENTS_PUBLIC_BUCKET. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY come with every Edge Function.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { appCodeProblem, appLinkPlan, appLinkUntil } from './appLinks.ts';
import { deleteKey, env, json, listKeys, objectSize, presignIn } from '../_shared/r2.ts';

const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
const privateBucket = env('R2_BUCKET');
const publicBucket = Deno.env.get('R2_EVENTS_PUBLIC_BUCKET') || privateBucket;

/** Days a championship sells after it is published, and the most the Studio may extend it to. */
const SALES_DAYS = 30;
const MAX_SALES_DAYS = 365;

/** Where the sales window starts: when the event is published, or the day after it ends if it was published early
 * (an upcoming event shows "Em breve" on the site, and its sales days only start counting once it is over). */
/** "Disponível por X dias" (2026-12-06): the event is on the site from its first publication for that many days. */
function salesEnd(publishedAt: string, days: number): string {
  return new Date(Date.parse(publishedAt) + days * 864e5).toISOString();
}
function availableDays(v: unknown): number {
  if (v === undefined || v === null) return SALES_DAYS;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_SALES_DAYS) throw new Bad('bad_available_days');
  return v;
}
const UPLOAD_SECONDS = 3600;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** Compares the keys' digests, so the time taken says nothing about the key. */
async function teamCalls(req: Request): Promise<boolean> {
  const given = await sha256(req.headers.get('x-studio-key') || '');
  const want = await sha256(env('STUDIO_KEY'));
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= given[i] ^ want[i];
  return diff === 0;
}

class Bad extends Error {
  constructor(public code: string, public status = 400) {
    super(code);
  }
}

const str = (v: unknown, max: number, name: string, required = false): string | null => {
  if (v === undefined || v === null || v === '') {
    if (required) throw new Bad(`missing_${name}`);
    return null;
  }
  if (typeof v !== 'string' || v.length > max) throw new Bad(`bad_${name}`);
  return v.trim();
};
const id = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !uuid.test(v)) throw new Bad(`bad_${name}`);
  return v;
};
const cents = (v: unknown, name: string): number | null => {
  if (v === undefined || v === null) return null;
  if (!Number.isInteger(v) || (v as number) <= 0 || (v as number) > 10_000_000) throw new Bad(`bad_${name}`);
  return v as number;
};
const check = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) {
    // A unique slug or name already taken is the Studio's to fix; the rest is ours.
    if (/duplicate key/.test(r.error.message)) throw new Bad('taken', 409);
    // The gallery tables are not in this project yet (migration not pushed): say so instead of a bare 500.
    if (/schema cache|relation .* does not exist/.test(r.error.message)) throw new Bad('gallery_off', 503);
    console.error('studio db', r.error.message);
    throw new Bad('server', 500);
  }
  return r.data;
};

// App links -----------------------------------------------------------------------------------------------------------

/** A game row as the Studio gets it: the app code stays here (only whether there is one goes out). */
function gameOut<T extends Record<string, unknown>>(row: T): Omit<T, 'app_code' | 'app_code_at'> & { appLinked: boolean } {
  const { app_code, app_code_at: _at, ...rest } = row;
  return { ...rest, appLinked: typeof app_code === 'string' && app_code !== '' };
}

async function releaseAppLink(code: string): Promise<void> {
  check(await db.rpc('set_app_link_expiry', { p_code: code, p_until: null }));
}

/** Moves the expiry of every app code of the event to what its switch, publication and dates say (appLinkUntil). */
async function syncAppLinks(eventId: string): Promise<void> {
  const event = check(await db.from('events').select('app_links, sales_end_at, files_deleted_at').eq('id', eventId).maybeSingle());
  if (event === null) return;
  const games = check(
    await db.from('event_games').select('published, app_code, app_code_at').eq('event_id', eventId).not('app_code', 'is', null),
  ) as { published: boolean; app_code: string; app_code_at: string | null }[];
  for (const { code, until } of appLinkPlan(games.map((g) => ({ code: g.app_code, until: appLinkUntil(event, g) })))) {
    check(await db.rpc('set_app_link_expiry', { p_code: code, p_until: until }));
  }
}

// Championships ------------------------------------------------------------------------------------------------------

async function eventsList() {
  const events = check(
    await db
      .from('events')
      .select('id, slug, name, sport, starts_on, ends_on, state, published_at, sales_end_at, available_days, updated_at')
      .order('created_at', { ascending: false }),
  );
  return { events };
}

/** Everything of one championship, for the Studio to show and sync. */
async function eventGet(a: Record<string, unknown>) {
  const eventId = id(a.id, 'id');
  const event = check(await db.from('events').select('*').eq('id', eventId).maybeSingle());
  if (event === null) throw new Bad('not_found', 404);
  const games = (check(await db.from('event_games').select('*').eq('event_id', eventId).order('position')) as Record<string, unknown>[])
    .map(gameOut);
  const clips = check(await db.from('event_clips').select('*').eq('event_id', eventId).order('position'));
  const athletes = check(await db.from('event_athletes').select('*').eq('event_id', eventId).order('name'));
  const athleteIds = (athletes as { id: string }[]).map((x) => x.id);
  const tags = athleteIds.length === 0 ? [] : check(await db.from('clip_tags').select('*').in('athlete_id', athleteIds));
  return { event, games, clips, athletes, tags };
}

function tiers(v: unknown): { min: number; pct: number }[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 6) throw new Bad('bad_discount_tiers');
  const out = v.map((t) => {
    const min = (t as { min?: unknown }).min, pct = (t as { pct?: unknown }).pct;
    if (!Number.isInteger(min) || (min as number) < 2 || !Number.isInteger(pct) || (pct as number) < 1 || (pct as number) > 90) {
      throw new Bad('bad_discount_tiers');
    }
    return { min: min as number, pct: pct as number };
  });
  return out.sort((x, y) => x.min - y.min);
}

// The Brazilian states, for the filter on the events home.
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ',
  'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** The athlete pack's discount: a whole percentage from 0 (no pack) to 90. */
function pct(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 90) throw new Bad('bad_athlete_pack');
  return v;
}

const ORGANIZER = ['name', 'instagram', 'whatsapp', 'facebook', 'site', 'tiktok', 'youtube', 'email'];

/** Who runs the event and where to find them: only the known keys, short strings, empty ones left out. */
function organizer(v: unknown): Record<string, string> {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new Bad('bad_organizer');
  const out: Record<string, string> = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    // The logo is set by events.logoConfirm only (an uploaded file); a save keeps the one there (eventSave).
    if (k === 'logo') continue;
    if (!ORGANIZER.includes(k)) throw new Bad('bad_organizer');
    if (typeof raw !== 'string') throw new Bad('bad_organizer');
    const t = raw.trim();
    if (t.length > 200) throw new Bad('bad_organizer');
    if (t) out[k] = t;
  }
  return out;
}

async function eventSave(a: Record<string, unknown>) {
  const e = (a.event ?? {}) as Record<string, unknown>;
  const row: Record<string, unknown> = {
    slug: str(e.slug, 80, 'slug', true),
    name: str(e.name, 120, 'name', true),
    sport: str(e.sport, 20, 'sport', true),
    starts_on: str(e.startsOn, 10, 'starts_on'),
    ends_on: str(e.endsOn, 10, 'ends_on'),
    venue: str(e.venue, 120, 'venue'),
    city: str(e.city, 80, 'city'),
    currency: str(e.currency, 3, 'currency') ?? 'brl',
    price_clip_cents: cents(e.priceClipCents, 'price_clip'),
    price_game_cents: cents(e.priceGameCents, 'price_game'),
    discount_tiers: tiers(e.discountTiers),
    indexable: e.indexable === true,
    description: str(e.description, 2000, 'description'),
    organizer: organizer(e.organizer),
    uf: str(e.uf, 2, 'uf'),
    athlete_pack_pct: e.athletePackPct === undefined || e.athletePackPct === null ? 20 : pct(e.athletePackPct),
    available_days: availableDays(e.availableDays),
  };
  if (e.appLinks !== undefined) {
    if (typeof e.appLinks !== 'boolean') throw new Bad('bad_app_links');
    row.app_links = e.appLinks;
  }
  if (row.uf !== null && !UFS.includes(row.uf as string)) throw new Bad('bad_uf');
  if (!slug.test(row.slug as string)) throw new Bad('bad_slug');
  if (!['basquete', 'beachTennis', 'tenis'].includes(row.sport as string)) throw new Bad('bad_sport');
  if (e.id !== undefined) {
    const eventId = id(e.id, 'id');
    // A published event's end moves with its days (counted from the first publication), until its files are gone.
    const current = check(await db.from('events').select('published_at, files_deleted_at').eq('id', eventId).maybeSingle());
    if (current === null) throw new Bad('not_found', 404);
    if (current.published_at && !current.files_deleted_at) {
      row.sales_end_at = salesEnd(current.published_at, row.available_days as number);
    }
    // The organizer's logo is not in the form: kept as it is.
    const had = check(await db.from('events').select('organizer').eq('id', eventId).maybeSingle());
    const logo = (had?.organizer as Record<string, unknown> | null)?.logo;
    if (typeof logo === 'string') row.organizer = { ...(row.organizer as Record<string, string>), logo };
    const saved = check(await db.from('events').update(row).eq('id', eventId).select('*').maybeSingle());
    if (saved === null) throw new Bad('not_found', 404);
    await syncAppLinks(eventId);
    return { event: saved };
  }
  return { event: check(await db.from('events').insert(row).select('*').single()) };
}

/** Publishing puts the event on the site for its available_days (counted from the first publish); unpublishing hides
 * it again. */
async function eventPublish(a: Record<string, unknown>) {
  const eventId = id(a.id, 'id');
  const current = check(
    await db.from('events').select('state, published_at, available_days').eq('id', eventId).maybeSingle(),
  );
  if (current === null) throw new Bad('not_found', 404);
  if (current.state === 'closed') throw new Bad('closed', 409);
  let event;
  if (a.publish === false) {
    event = check(await db.from('events').update({ state: 'draft' }).eq('id', eventId).select('*').single());
  } else {
    const publishedAt = current.published_at ?? new Date().toISOString();
    event = check(
      await db
        .from('events')
        .update({ state: 'published', published_at: publishedAt,
                  sales_end_at: salesEnd(publishedAt, current.available_days ?? SALES_DAYS) })
        .eq('id', eventId)
        .select('*')
        .single(),
    );
  }
  await syncAppLinks(eventId);
  return { event };
}

// Games and clips ------------------------------------------------------------------------------------------------------

async function gameSave(a: Record<string, unknown>) {
  const g = (a.game ?? {}) as Record<string, unknown>;
  const teams = g.teams === undefined ? [] : g.teams;
  if (!Array.isArray(teams) || teams.length > 4 || teams.some((t) => typeof t !== 'string' || t.length > 80)) {
    throw new Bad('bad_teams');
  }
  const row: Record<string, unknown> = {
    event_id: id(g.eventId, 'event_id'),
    slug: str(g.slug, 80, 'slug', true),
    name: str(g.name, 120, 'name', true),
    round: str(g.round, 60, 'round'),
    court: str(g.court, 60, 'court'),
    starts_at: str(g.startsAt, 40, 'starts_at'),
    teams,
    price_game_cents: cents(g.priceGameCents, 'price_game'),
    source_share_id: g.sourceShareId === undefined || g.sourceShareId === null ? null : id(g.sourceShareId, 'source_share_id'),
    position: Number.isInteger(g.position) ? g.position : 0,
    published: g.published === true,
  };
  if (!slug.test(row.slug as string)) throw new Bad('bad_slug');
  // Which files the site offers (absent leaves it as it is; a new game takes the database's default, both).
  if (g.formats !== undefined) {
    if (g.formats !== 'both' && g.formats !== 'original' && g.formats !== 'focus') throw new Bad('bad_formats');
    row.formats = g.formats;
  }
  // Another camera of a game (docs/superpowers/specs/2026-12-05-join-camera-recordings-design.md): shown in that game.
  // Absent leaves it as it is.
  if (g.joinedTo !== undefined) {
    row.joined_to = g.joinedTo === null ? null : id(g.joinedTo, 'joined_to');
    if (row.joined_to !== null) {
      if (g.id !== undefined && row.joined_to === g.id) throw new Bad('bad_joined_to');
      const main = check(
        await db.from('event_games').select('event_id, joined_to, formats').eq('id', row.joined_to as string).maybeSingle(),
      );
      if (main === null || main.event_id !== row.event_id || main.joined_to !== null) throw new Bad('bad_joined_to');
      row.formats = main.formats;
    }
  }
  // The row's link in the Reprize app (spec 2026-12-10-event-app-links-and-install-link-design.md §4). Absent leaves it;
  // null clears it; a code that cannot be used is not an error: the row saves as it is and the answer says why.
  const gameId = g.id === undefined ? null : id(g.id, 'id');
  const old = gameId === null
    ? null
    : check(await db.from('event_games').select('app_code').eq('id', gameId).maybeSingle())?.app_code as string | null | undefined ?? null;
  let appCodeError: string | undefined;
  if (g.appCode === null) {
    row.app_code = null;
    row.app_code_at = null;
  } else if (g.appCode !== undefined) {
    if (typeof g.appCode !== 'string' || !SHARE_CODE.test(g.appCode)) throw new Bad('bad_app_code');
    if (g.appCode === old) {
      // the same code again: nothing changes, not even the day it was saved
    } else {
      appCodeError = await appCodeCheck(g.appCode, row.source_share_id as string | null);
      if (appCodeError === undefined) {
        row.app_code = g.appCode;
        row.app_code_at = new Date().toISOString();
      }
    }
  }
  let saved;
  if (gameId !== null) {
    saved = check(await db.from('event_games').update(row).eq('id', gameId).select('*').maybeSingle());
    if (saved === null) throw new Bad('not_found', 404);
  } else {
    saved = check(await db.from('event_games').insert(row).select('*').single());
  }
  // A changed or cleared code lets the old link go before the new one is held.
  if (old && saved.app_code !== old) await releaseAppLink(old);
  await syncAppLinks(row.event_id as string);
  return { game: gameOut(saved), ...(appCodeError ? { appCodeError } : {}) };
}

/** Why `code` cannot be the app link of a row whose own recording is `sourceShareId` (appCodeProblem), or undefined. */
async function appCodeCheck(code: string, sourceShareId: string | null): Promise<string | undefined> {
  const share = check(
    await db.from('shares').select('id, kind, state, expires_at, joined').eq('token_hash', `\\x${await hex(code)}`).maybeSingle(),
  );
  let holds = false;
  let reported = false;
  if (share !== null) {
    const ids = [share.id as string];
    if (share.kind === 'group') {
      const kids = check(await db.from('shares').select('id').eq('group_id', share.id)) as { id: string }[];
      ids.push(...kids.map((k) => k.id));
      holds = sourceShareId !== null && kids.some((k) => k.id === sourceShareId);
    }
    const r = await db.from('reports').select('id', { count: 'exact', head: true }).in('share_id', ids).in('state', ['open', 'removed']);
    if (r.error) throw new Bad('server', 500);
    reported = (r.count ?? 0) > 0;
  }
  return appCodeProblem(share, sourceShareId, holds, reported, Date.now()) ?? undefined;
}

/**
 * { gameId, formats: 'both' | 'original' | 'focus' } chooses which files the site offers for the game's clips: the
 * original and the Modo Foco version, only the original, or only the Modo Foco one. The game's other cameras follow. Takes effect at once (the files
 * stay as they are; the site and the orders read the choice).
 */
async function gameFormats(a: Record<string, unknown>) {
  const gameId = id(a.gameId, 'game_id');
  if (a.formats !== 'both' && a.formats !== 'original' && a.formats !== 'focus') throw new Bad('bad_formats');
  const saved = check(
    await db.from('event_games').update({ formats: a.formats }).or(`id.eq.${gameId},joined_to.eq.${gameId}`).select('*'),
  ) as ({ id: string } & Record<string, unknown>)[];
  const game = saved.find((g) => g.id === gameId);
  if (!game) throw new Bad('not_found', 404);
  return { game: gameOut(game) };
}

/**
 * { clipId, formats: 'both' | 'original' | 'focus' | null } sets what one clip is sold as, over its game's choice
 * (null: as the game). Takes effect at once on the site and in new orders.
 */
async function clipFormats(a: Record<string, unknown>) {
  const clipId = id(a.clipId, 'clip_id');
  const f = a.formats;
  if (f !== null && f !== 'both' && f !== 'original' && f !== 'focus') throw new Bad('bad_formats');
  const clip = check(await db.from('event_clips').update({ formats: f }).eq('id', clipId).select('*').maybeSingle());
  if (clip === null) throw new Bad('not_found', 404);
  return { clip };
}

/** A clip by its game and position: made the first time, changed after (the Studio sends it again on every edit). */
async function clipSave(a: Record<string, unknown>) {
  const c = (a.clip ?? {}) as Record<string, unknown>;
  const gameId = id(c.gameId, 'game_id');
  const game = check(await db.from('event_games').select('event_id').eq('id', gameId).maybeSingle());
  if (game === null) throw new Bad('not_found', 404);
  if (!Number.isInteger(c.position) || (c.position as number) < 1 || (c.position as number) > 999) {
    throw new Bad('bad_position');
  }
  const row: Record<string, unknown> = {
    game_id: gameId,
    event_id: game.event_id,
    position: c.position,
    name: str(c.name, 120, 'name'),
    duration_ms: Number.isInteger(c.durationMs) && (c.durationMs as number) > 0 ? c.durationMs : null,
    mode: str(c.mode, 10, 'mode', true),
    format: str(c.format, 12, 'format', true),
  };
  if (c.published !== undefined) row.published = c.published === true;
  // When the play happened (the phone's clip time, ms since 1970): a game's cameras are shown in this order.
  if (c.takenAtMs !== undefined && c.takenAtMs !== null) {
    const t = Number(c.takenAtMs);
    if (!Number.isInteger(t) || t < Date.UTC(2020, 0, 1) || t > Date.now() + 864e5) throw new Bad('bad_taken_at');
    row.taken_at = new Date(t).toISOString();
  }
  if (!['ball', 'players', 'original'].includes(row.mode as string)) throw new Bad('bad_mode');
  if (!['vertical', 'horizontal'].includes(row.format as string)) throw new Bad('bad_format');
  return {
    clip: check(
      await db.from('event_clips').upsert(row, { onConflict: 'game_id,position' }).select('*').single(),
    ),
  };
}

async function remove(table: 'event_games' | 'event_clips' | 'event_athletes', a: Record<string, unknown>) {
  const ids = Array.isArray(a.ids) ? a.ids.map((x) => id(x, 'ids')) : [id(a.id, 'id')];
  if (ids.length > 500) throw new Bad('too_many');
  // The clips' files go with them (a game's clips: through its clips).
  if (table !== 'event_athletes') {
    const clips = check(
      await db
        .from('event_clips')
        .select('event_id, id, original_key')
        .in(table === 'event_games' ? 'game_id' : 'id', ids),
    ) as { event_id: string; id: string; original_key: string | null }[];
    for (const clip of clips) await deleteClipFiles(clip.event_id, clip.id, clip.original_key);
  }
  // A deleted recording's link goes back to normal, unless a sibling row holds the same code (the sync below keeps it).
  const coded = table === 'event_games'
    ? check(await db.from('event_games').select('event_id, app_code').in('id', ids).not('app_code', 'is', null)) as {
      event_id: string;
      app_code: string;
    }[]
    : [];
  check(await db.from(table).delete().in('id', ids));
  for (const code of new Set(coded.map((c) => c.app_code))) await releaseAppLink(code);
  for (const eventId of new Set(coded.map((c) => c.event_id))) await syncAppLinks(eventId);
  return { deleted: ids.length };
}

async function deleteClipFiles(eventId: string, clipId: string, originalKey: string | null) {
  for (const key of await listKeys(`events/${eventId}/${clipId}/`, publicBucket)) await deleteKey(key, publicBucket);
  // The original and the Modo Foco: Bola file live in the clip's private folder.
  const kept = await listKeys(`events-private/${eventId}/${clipId}/`, privateBucket);
  for (const key of kept) await deleteKey(key, privateBucket);
  if (originalKey && !kept.includes(originalKey)) await deleteKey(originalKey, privateBucket);
}

/** Publishes or hides clips (and the games they are in, when asked). */
async function clipsPublish(a: Record<string, unknown>) {
  const ids = Array.isArray(a.ids) ? a.ids.map((x) => id(x, 'ids')) : [];
  if (ids.length === 0 || ids.length > 500) throw new Bad('bad_ids');
  const publish = a.publish !== false;
  if (publish) {
    // Only clips whose files arrived can be published: the cover, and the preview and the file of each version its
    // game offers (event_games.formats: both, only the original, or only the Modo Foco: Bola one).
    const clips = check(
      await db
        .from('event_clips')
        .select('id, formats, cover_key, preview_key, preview_original_key, original_key, focus_key, event_games(formats)')
        .in('id', ids),
    ) as {
      id: string;
      formats: string | null;
      cover_key: string | null;
      preview_key: string | null;
      preview_original_key: string | null;
      original_key: string | null;
      focus_key: string | null;
      event_games: { formats: string } | { formats: string }[] | null;
    }[];
    // The clip's own choice, or its game's.
    const formatsOf = (c: (typeof clips)[number]) =>
      c.formats ?? (Array.isArray(c.event_games) ? c.event_games[0]?.formats : c.event_games?.formats) ?? 'both';
    const missing = clips.filter((c) => {
      const f = formatsOf(c);
      // 'both' keeps the old rule (clips sent before the original's preview existed have only preview + original).
      if (f === 'original') return !c.cover_key || !c.preview_original_key || !c.original_key;
      if (f === 'focus') return !c.cover_key || !c.preview_key || !c.focus_key;
      return !c.cover_key || !c.preview_key || !c.original_key;
    }).map((c) => c.id);
    if (missing.length > 0) return json({ error: 'files_missing', missing }, 409);
  }
  check(await db.from('event_clips').update({ published: publish }).in('id', ids));
  return { published: publish ? ids.length : 0 };
}

// Uploads --------------------------------------------------------------------------------------------------------------

// A clip's files: its cover and 2 watermarked previews (public: the Modo Foco: Bola one and the original framing one),
// and the 2 files a buyer gets (private): the original and the Modo Foco: Bola version (vertical 9:16, the camera
// follows the ball), all made by the Studio.
type Part = 'cover' | 'preview' | 'preview_original' | 'original' | 'focus';
const PARTS: Part[] = ['cover', 'preview', 'preview_original', 'original', 'focus'];
const isPrivate = (part: Part) => part === 'original' || part === 'focus';
const partKey = (eventId: string, clipId: string, part: Part, nonce: string) =>
  part === 'original'
    ? `events-private/${eventId}/${clipId}/${nonce}.mp4`
    : part === 'focus'
      ? `events-private/${eventId}/${clipId}/focus-${nonce}.mp4`
      : `events/${eventId}/${clipId}/${
          part === 'cover' ? `cover-${nonce}.jpg` : part === 'preview_original' ? `preview-original-${nonce}.mp4` : `preview-${nonce}.mp4`
        }`;

/** Upload addresses for a clip's files. Every upload gets new names, so a cached old preview is never served. */
async function uploadsSign(a: Record<string, unknown>) {
  const clipId = id(a.clipId, 'clip_id');
  const parts = (Array.isArray(a.parts) ? a.parts : ['cover', 'preview', 'original']) as Part[];
  if (parts.length === 0 || parts.some((p) => !PARTS.includes(p))) throw new Bad('bad_parts');
  const clip = check(await db.from('event_clips').select('event_id').eq('id', clipId).maybeSingle());
  if (clip === null) throw new Bad('not_found', 404);
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const uploads: Record<string, { key: string; url: string }> = {};
  for (const part of parts) {
    const key = partKey(clip.event_id, clipId, part, nonce);
    uploads[part] = { key, url: await presignIn(isPrivate(part) ? privateBucket : publicBucket, key, 'PUT', UPLOAD_SECONDS) };
  }
  return { uploads };
}

/** After the uploads: checks each file is there and points the clip at it; the files it replaces are deleted. */
async function uploadsConfirm(a: Record<string, unknown>) {
  const clipId = id(a.clipId, 'clip_id');
  const keys = (a.keys ?? {}) as Partial<Record<Part, string>>;
  const clip = check(
    await db
      .from('event_clips')
      .select('event_id, cover_key, preview_key, preview_original_key, original_key, focus_key')
      .eq('id', clipId)
      .maybeSingle(),
  );
  if (clip === null) throw new Bad('not_found', 404);
  const update: Record<string, unknown> = {};
  const replaced: { bucket: string; key: string }[] = [];
  for (const part of PARTS) {
    const key = keys[part];
    if (key === undefined) continue;
    const prefix = isPrivate(part) ? `events-private/${clip.event_id}/${clipId}/` : `events/${clip.event_id}/${clipId}/`;
    if (typeof key !== 'string' || !key.startsWith(prefix) || key.includes('..')) throw new Bad(`bad_${part}_key`);
    const bucket = isPrivate(part) ? privateBucket : publicBucket;
    const size = await objectSize(key, bucket);
    if (size === null || size === 0) return json({ error: 'not_uploaded', part }, 409);
    const column = `${part}_key` as const;
    const old = clip[column] as string | null;
    if (old && old !== key) replaced.push({ bucket, key: old });
    update[column] = key;
    if (part === 'original') update.original_bytes = size;
    if (part === 'focus') update.focus_bytes = size;
  }
  const saved = check(await db.from('event_clips').update(update).eq('id', clipId).select('*').single());
  for (const r of replaced) {
    try {
      await deleteKey(r.key, r.bucket);
    } catch (e) {
      console.error('studio: old file kept', r.key, String(e));
    }
  }
  return { clip: saved };
}

/** The cover of a championship (public bucket). */
/**
 * Deletes a championship with everything in it (games, clips, athletes, tags) and its files in both buckets. Only
 * while it has no order at all: once someone has bought, the championship is closed instead (orders keep it).
 */
async function eventDelete(a: Record<string, unknown>) {
  const eventId = id(a.id, 'id');
  const { count, error } = await db.from('orders').select('id', { count: 'exact', head: true }).eq('event_id', eventId);
  if (error) throw error;
  if ((count ?? 0) > 0) throw new Bad('has_orders', 409);
  const clips = check(await db.from('event_clips').select('original_key').eq('event_id', eventId)) as {
    original_key: string | null;
  }[];
  // The recordings' links go back to a normal 24 hours (nothing holds them once the event is gone).
  const coded = check(await db.from('event_games').select('app_code').eq('event_id', eventId).not('app_code', 'is', null)) as {
    app_code: string;
  }[];
  for (const g of coded) await releaseAppLink(g.app_code);
  const kept = await listKeys(`events-private/${eventId}/`, privateBucket);
  for (const key of kept) await deleteKey(key, privateBucket);
  for (const c of clips) if (c.original_key && !kept.includes(c.original_key)) await deleteKey(c.original_key, privateBucket);
  for (const key of await listKeys(`events/${eventId}/`, publicBucket)) await deleteKey(key, publicBucket);
  check(await db.from('events').delete().eq('id', eventId));
  return { deleted: 1 };
}

async function coverSign(a: Record<string, unknown>) {
  const eventId = id(a.eventId, 'event_id');
  const key = `events/${eventId}/cover-${crypto.randomUUID().replaceAll('-', '')}.jpg`;
  return { key, url: await presignIn(publicBucket, key, 'PUT', UPLOAD_SECONDS) };
}

async function coverConfirm(a: Record<string, unknown>) {
  const eventId = id(a.eventId, 'event_id');
  const key = str(a.key, 200, 'key', true) as string;
  if (!key.startsWith(`events/${eventId}/cover-`)) throw new Bad('bad_key');
  if (!(await objectSize(key, publicBucket))) return json({ error: 'not_uploaded' }, 409);
  return { event: check(await db.from('events').update({ cover_key: key }).eq('id', eventId).select('*').single()) };
}

/** The organizer's logo (public bucket, square JPEG made by the Studio): signed, then confirmed into organizer.logo. */
async function logoSign(a: Record<string, unknown>) {
  const eventId = id(a.eventId, 'event_id');
  const key = `events/${eventId}/logo-${crypto.randomUUID().replaceAll('-', '')}.jpg`;
  return { key, url: await presignIn(publicBucket, key, 'PUT', UPLOAD_SECONDS) };
}

/** { eventId, key } puts the uploaded logo on the event; { eventId, key: null } takes it off. The old file is deleted. */
async function logoConfirm(a: Record<string, unknown>) {
  const eventId = id(a.eventId, 'event_id');
  const key = a.key === null ? null : (str(a.key, 200, 'key', true) as string);
  if (key !== null) {
    if (!key.startsWith(`events/${eventId}/logo-`)) throw new Bad('bad_key');
    if (!(await objectSize(key, publicBucket))) return json({ error: 'not_uploaded' }, 409);
  }
  const current = check(await db.from('events').select('organizer').eq('id', eventId).maybeSingle());
  if (current === null) throw new Bad('not_found', 404);
  const organizer = { ...((current.organizer ?? {}) as Record<string, string>) };
  const old = organizer.logo;
  if (key === null) delete organizer.logo;
  else organizer.logo = key;
  const event = check(await db.from('events').update({ organizer }).eq('id', eventId).select('*').single());
  if (old && old !== key) {
    try {
      await deleteKey(old, publicBucket);
    } catch (e) {
      console.error('studio: old logo kept', old, String(e));
    }
  }
  return { event };
}

// Athletes and tags ----------------------------------------------------------------------------------------------------

/** Adds or changes athletes of a championship (by id, or by name when new). */
async function athletesSave(a: Record<string, unknown>) {
  const eventId = id(a.eventId, 'event_id');
  const list = Array.isArray(a.athletes) ? a.athletes : [];
  if (list.length === 0 || list.length > 500) throw new Bad('bad_athletes');
  const saved = [];
  for (const raw of list as Record<string, unknown>[]) {
    let instagram = str(raw.instagram, 31, 'instagram');
    if (instagram) instagram = instagram.replace(/^@/, '');
    if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) throw new Bad('bad_instagram');
    const row = { event_id: eventId, name: str(raw.name, 80, 'name', true), team: str(raw.team, 80, 'team'), instagram };
    saved.push(
      raw.id === undefined
        ? check(await db.from('event_athletes').insert(row).select('*').single())
        : check(await db.from('event_athletes').update(row).eq('id', id(raw.id, 'id')).select('*').single()),
    );
  }
  return { athletes: saved };
}

/** Sets who appears in a clip or a whole game (replaces what was there). */
async function tagsSet(a: Record<string, unknown>) {
  const clipId = a.clipId === undefined ? null : id(a.clipId, 'clip_id');
  const gameId = a.gameId === undefined ? null : id(a.gameId, 'game_id');
  if ((clipId === null) === (gameId === null)) throw new Bad('clip_or_game');
  const athletes = Array.isArray(a.athleteIds) ? a.athleteIds.map((x) => id(x, 'athlete_ids')) : [];
  if (athletes.length > 50) throw new Bad('too_many');
  const column = clipId ? 'clip_id' : 'game_id';
  const target = (clipId ?? gameId) as string;
  check(await db.from('clip_tags').delete().eq(column, target));
  if (athletes.length > 0) {
    check(await db.from('clip_tags').insert(athletes.map((athlete_id) => ({ athlete_id, [column]: target }))));
  }
  return { tagged: athletes.length };
}

// Shared links -------------------------------------------------------------------------------------------------------
// The Studio edits a recording someone shared (cut, Modo Foco, names) and puts those edits on the link, so whoever opens
// it afterwards gets the clips as the Studio left them, as if the sender had edited them on the phone (2026-12-04).
// Only what a phone's own share carries changes: each clip's edit data (cut, name, framing mode, the framings' ranges)
// and its framing files (focus.json, ball.json, the phone's format, made by the same code). The video stays as sent.

const SHARE_CODE = /^[0-9A-Za-z]{22}$/;
const FRAMING_MAX = 2_000_000;

async function hex(text: string): Promise<string> {
  return Array.from(await sha256(text), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A range of ms inside the clip, whole numbers. */
function msRange(v: unknown, durationMs: number, name: string): { startMs: number; endMs: number } {
  const r = v as Record<string, unknown> | null;
  const a = r && typeof r.startMs === 'number' ? Math.round(r.startMs) : NaN;
  const b = r && typeof r.endMs === 'number' ? Math.round(r.endMs) : NaN;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a) throw new Bad(`bad_${name}`);
  // framings may reach a little past the clip's end (the analysis' margin), the cut may not
  if (name === 'trim' && (b > durationMs + 50 || b - a < 300)) throw new Bad('bad_trim');
  return { startMs: a, endMs: b };
}

/** A framing file as the phone writes it: `{ v: 1, startMs, stepMs, ... }`, sent as text. */
function framingText(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > FRAMING_MAX) throw new Bad(`bad_${name}`);
  let f: Record<string, unknown>;
  try {
    f = JSON.parse(v);
  } catch {
    throw new Bad(`bad_${name}`);
  }
  if (f === null || typeof f !== 'object' || f.v !== 1 || typeof f.startMs !== 'number' || typeof f.stepMs !== 'number') {
    throw new Bad(`bad_${name}`);
  }
  return v;
}

async function putShareFile(key: string, text: string): Promise<void> {
  const url = await presignIn(privateBucket, key, 'PUT', 300);
  const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
  if (!res.ok) {
    console.error('studio share put', key, res.status, await res.text());
    throw new Bad('upload', 502);
  }
}

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** A new link code: 22 base62 characters without modulo bias (as create-share makes them). */
function newCode(): string {
  let code = '';
  while (code.length < 22) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < 248 && code.length < 22) code += BASE62[b % 62];
    }
  }
  return code;
}

/**
 * { codes: [code, …] } → { code } (2 to 10 codes)
 * Joins the links of phones that filmed the same game (one camera each) into one link: a group the app opens as 2
 * recordings, and the Studio as paired cameras of one game (docs/superpowers/specs/2026-12-05-join-camera-recordings-
 * design.md). Each code must be a recording's own link, active and not reported. The old links stop opening.
 */
async function sharesJoin(a: Record<string, unknown>) {
  const codes = Array.isArray(a.codes) ? (a.codes as unknown[]) : [];
  if (codes.length < 2 || codes.length > 10 || codes.some((c) => typeof c !== 'string' || !SHARE_CODE.test(c))) {
    throw new Bad('bad_codes');
  }
  if (new Set(codes).size !== codes.length) throw new Bad('same_code');
  const ids: string[] = [];
  for (const code of codes as string[]) {
    const link = check(
      await db.from('shares').select('id, kind, state, expires_at').eq('token_hash', `\\x${await hex(code)}`).maybeSingle(),
    );
    if (link === null) throw new Bad('not_found', 404);
    if (link.kind === 'group') throw new Bad('group_link', 409);
    if (link.kind !== 'recording') throw new Bad('not_recording', 409);
    if (link.state === 'off') throw new Bad('share_off', 409);
    if (link.state === 'expired' || Date.parse(link.expires_at) <= Date.now()) throw new Bad('share_expired', 409);
    const reported = await db.from('reports').select('id', { count: 'exact', head: true }).eq('share_id', link.id).in('state', ['open', 'removed']);
    if (reported.error) throw new Bad('server', 500);
    if ((reported.count ?? 0) > 0) throw new Bad('share_removed', 409);
    ids.push(link.id as string);
  }
  const code = newCode();
  const joined = await db.rpc('join_shares', { p_ids: ids, p_token_hash: `\\x${await hex(code)}` });
  if (joined.error) {
    console.error('studio join', joined.error.message);
    throw new Bad(joined.error.message.includes('not_joinable') ? 'not_joinable' : 'server', joined.error.message.includes('not_joinable') ? 409 : 500);
  }
  return { code, groupId: joined.data };
}

/**
 * { code } → { state: 'off' | 'expired' }. Turns off a link the Studio joined (shares.join): it stops opening at once,
 * for every camera, and the files leave R2 on the next cleanup. Only joined links: any other link is its sender's.
 */
async function sharesOff(a: Record<string, unknown>) {
  const code = typeof a.code === 'string' ? a.code : '';
  if (!SHARE_CODE.test(code)) throw new Bad('bad_code');
  const link = check(
    await db.from('shares').select('id, kind, state, joined').eq('token_hash', `\\x${await hex(code)}`).maybeSingle(),
  );
  if (link === null) throw new Bad('not_found', 404);
  if (link.kind !== 'group' || link.joined !== true) throw new Bad('not_joined', 409);
  if (link.state !== 'active') return { state: link.state };
  check(await db.from('shares').update({ state: 'off' }).or(`id.eq.${link.id},group_id.eq.${link.id}`).eq('state', 'active'));
  return { state: 'off' };
}

/**
 * { code, shareId?, clips: [{ position, trim: {startMs, endMs}, name?: string | null, framing: 'ball' | 'focus' | 'none',
 *   focus?: { startMs, endMs, file }, ball?: { startMs, endMs, sport, rules, file } }] } → { updated, skipped }
 * `code` is the link's; `shareId` names the recording when the link is a group. A clip not uploaded yet is skipped.
 * `name` null takes the clip's name off; absent leaves it.
 */
async function sharesEdit(a: Record<string, unknown>) {
  const code = typeof a.code === 'string' ? a.code : '';
  if (!SHARE_CODE.test(code)) throw new Bad('bad_code');
  const link = check(await db.from('shares').select('id, kind, state, expires_at').eq('token_hash', `\\x${await hex(code)}`).maybeSingle());
  if (link === null) throw new Bad('not_found', 404);
  if (link.state === 'off') throw new Bad('share_off', 409);
  if (link.state === 'expired' || Date.parse(link.expires_at) <= Date.now()) throw new Bad('share_expired', 409);
  const reported = await db.from('reports').select('id', { count: 'exact', head: true }).eq('share_id', link.id).in('state', ['open', 'removed']);
  if (reported.error) throw new Bad('server', 500);
  if ((reported.count ?? 0) > 0) throw new Bad('share_removed', 409);

  let shareId = link.id as string;
  if (link.kind === 'group') {
    const child = id(a.shareId, 'shareId');
    const row = check(await db.from('shares').select('id').eq('id', child).eq('group_id', link.id).maybeSingle());
    if (row === null) throw new Bad('not_found', 404);
    shareId = child;
  } else if (a.shareId !== undefined && a.shareId !== link.id) {
    throw new Bad('not_found', 404);
  }

  const clips = Array.isArray(a.clips) ? (a.clips as Record<string, unknown>[]) : [];
  // Clips deleted in the Studio: hidden from whoever opens the link (the video stays in R2 until the link expires).
  const removed = Array.isArray(a.removed) ? (a.removed as unknown[]).map(Number) : [];
  if (removed.length > 600 || removed.some((p) => !Number.isInteger(p) || p < 1 || p > 600)) throw new Bad('bad_removed');
  if (clips.length > 20 || (clips.length === 0 && removed.length === 0)) throw new Bad('bad_clips');
  const rows = check(
    await db.from('share_clips').select('position, duration_ms, edit, has_focus, has_ball, upload_state').eq('share_id', shareId)
      .in('position', clips.map((c) => Number(c.position))),
  ) as { position: number; duration_ms: number; edit: Record<string, unknown> | null; has_focus: boolean; has_ball: boolean; upload_state: string }[];

  let updated = 0;
  const skipped: number[] = [];
  for (const c of clips) {
    const row = rows.find((r) => r.position === Number(c.position));
    if (row === undefined || row.upload_state !== 'done') {
      skipped.push(Number(c.position));
      continue;
    }
    const duration = Number(row.duration_ms);
    const trim = msRange(c.trim, duration, 'trim');
    const framing = c.framing;
    if (framing !== 'ball' && framing !== 'focus' && framing !== 'none') throw new Bad('bad_framing');
    const meta: Record<string, unknown> = { ...(row.edit ?? {}) };
    const inner: Record<string, unknown> = { muted: false, ...((meta.edit as Record<string, unknown> | undefined) ?? {}) };
    inner.framing = framing;
    meta.edit = inner;
    meta.trim = trim;
    if (meta.bounds === undefined) meta.bounds = { startMs: 0, endMs: duration };
    if (c.name === null) delete meta.name;
    else if (c.name !== undefined) {
      const name = str(c.name, 60, 'name');
      if (name) meta.name = name;
      else delete meta.name;
    }
    const prefix = `shares/${shareId}/clips/${row.position}`;
    let hasFocus = row.has_focus;
    let hasBall = row.has_ball;
    if (c.focus !== undefined && c.focus !== null) {
      const f = c.focus as Record<string, unknown>;
      await putShareFile(`${prefix}/focus.json`, framingText(f.file, 'focus'));
      meta.focus = msRange(f, duration, 'focus');
      hasFocus = true;
    }
    if (c.ball !== undefined && c.ball !== null) {
      const b = c.ball as Record<string, unknown>;
      await putShareFile(`${prefix}/ball.json`, framingText(b.file, 'ball'));
      const sport = str(b.sport, 20, 'sport');
      const rules = str(b.rules, 40, 'rules');
      meta.ball = { ...msRange(b, duration, 'ball'), ...(sport ? { sport } : {}), ...(rules ? { rules } : {}) };
      hasBall = true;
    }
    delete meta.studioRemoved;
    meta.studioAt = new Date().toISOString();
    check(
      await db.from('share_clips').update({ edit: meta, has_focus: hasFocus, has_ball: hasBall })
        .eq('share_id', shareId).eq('position', row.position),
    );
    updated++;
  }

  let hidden = 0;
  if (removed.length > 0) {
    const gone = check(
      await db.from('share_clips').select('position, edit').eq('share_id', shareId).in('position', removed),
    ) as { position: number; edit: Record<string, unknown> | null }[];
    for (const row of gone) {
      if (row.edit?.studioRemoved === true) continue;
      const meta = { ...(row.edit ?? {}), studioRemoved: true, studioAt: new Date().toISOString() };
      check(await db.from('share_clips').update({ edit: meta }).eq('share_id', shareId).eq('position', row.position));
      hidden++;
    }
  }
  if (hidden > 0 || clips.length > 0) await recount(shareId, link.kind === 'group' ? (link.id as string) : null);
  return { updated, skipped, removed: hidden };
}

/** A link's clip count without the clips taken out in the Studio (the app waits for that many; the page shows it). */
async function recount(shareId: string, groupId: string | null) {
  const all = check(await db.from('share_clips').select('edit').eq('share_id', shareId)) as { edit: Record<string, unknown> | null }[];
  const count = all.filter((c) => c.edit?.studioRemoved !== true).length;
  check(await db.from('shares').update({ clip_count: count }).eq('id', shareId));
  if (groupId === null) return;
  const children = check(await db.from('shares').select('clip_count').eq('group_id', groupId)) as { clip_count: number }[];
  const sum = children.reduce((n, c) => n + Number(c.clip_count), 0);
  check(await db.from('shares').update({ clip_count: sum }).eq('id', groupId));
}

// -----------------------------------------------------------------------------------------------------------------------

const actions: Record<string, (a: Record<string, unknown>) => Promise<unknown>> = {
  'events.list': eventsList,
  'events.get': eventGet,
  'events.save': eventSave,
  'events.publish': eventPublish,
  'events.delete': eventDelete,
  'events.coverSign': coverSign,
  'events.coverConfirm': coverConfirm,
  'events.logoSign': logoSign,
  'events.logoConfirm': logoConfirm,
  'games.save': gameSave,
  'games.formats': gameFormats,
  'games.delete': (a) => remove('event_games', a),
  'clips.save': clipSave,
  'clips.formats': clipFormats,
  'clips.delete': (a) => remove('event_clips', a),
  'clips.publish': clipsPublish,
  'uploads.sign': uploadsSign,
  'uploads.confirm': uploadsConfirm,
  'athletes.save': athletesSave,
  'athletes.delete': (a) => remove('event_athletes', a),
  'tags.set': tagsSet,
  'shares.edit': sharesEdit,
  'shares.join': sharesJoin,
  'shares.off': sharesOff,
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (!(await teamCalls(req))) return json({ error: 'forbidden' }, 403);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'body' }, 400);
  }
  const run = actions[String(body.action)];
  if (run === undefined) return json({ error: 'action' }, 400);
  try {
    const out = await run(body);
    return out instanceof Response ? out : json(out);
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.code }, e.status);
    console.error('studio', String(e));
    return json({ error: 'server' }, 500);
  }
});
