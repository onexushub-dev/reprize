// Keeping an event recording's shared link alive for the Reprize app (docs/superpowers/specs/2026-12-10-event-app-links-
// and-install-link-design.md §3 and §4). Pure rules; the studio function applies them.

const DAY = 864e5;

/**
 * Until when the row's link must stay alive, or null when it must go back to a normal link: the switch is off, the row
 * is unpublished, has no code, or the event's files are gone. Alive means the event's file deletion date (sales end + 7
 * days; an event not on sale: 37 days after the code was saved).
 */
export function appLinkUntil(
  event: { app_links: boolean; sales_end_at: string | null; files_deleted_at: string | null },
  game: { published: boolean; app_code: string | null; app_code_at: string | null },
): string | null {
  if (!event.app_links || !game.published || !game.app_code || event.files_deleted_at) return null;
  const from = event.sales_end_at ? Date.parse(event.sales_end_at) + 7 * DAY : Date.parse(game.app_code_at ?? '') + 37 * DAY;
  return Number.isNaN(from) ? null : new Date(from).toISOString();
}

/**
 * Why a code cannot be saved on a row, or null. `sourceShareId` is the row's own recording; `groupHoldsSource` says the
 * share, when it is a group, holds that recording; `reported` that it (or a camera in it) has an open or removed report.
 */
export function appCodeProblem(
  share: { id: string; kind: string; state: string; expires_at: string; joined: boolean } | null,
  sourceShareId: string | null,
  groupHoldsSource: boolean,
  reported: boolean,
  now: number,
): string | null {
  if (share === null) return 'not_found';
  if (share.kind === 'group' && !share.joined) return 'group_link';
  if (share.state === 'off') return 'share_off';
  if (share.state === 'expired' || Date.parse(share.expires_at) <= now) return 'share_expired';
  if (reported) return 'share_removed';
  const own = sourceShareId !== null && share.id === sourceShareId;
  if (own || (share.kind === 'group' && share.joined && groupHoldsSource)) return null;
  return 'not_this_recording';
}

/**
 * One expiry per code: rows that hold the same code must not undo each other. The latest wanted date wins; a code is
 * released (until null) only when no row holding it wants it kept.
 */
export function appLinkPlan(rows: { code: string; until: string | null }[]): { code: string; until: string | null }[] {
  const by = new Map<string, string | null>();
  for (const { code, until } of rows) {
    const had = by.get(code) ?? null;
    by.set(code, until !== null && (had === null || Date.parse(until) > Date.parse(had)) ? until : had);
  }
  return [...by].map(([code, until]) => ({ code, until }));
}
