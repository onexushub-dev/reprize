// What the order page needs: the order's state and, when paid and inside the download window, signed download URLs
// for both files of each clip. Pure (no secrets at load): index.ts loads the rows and passes the signer.
// Spec: docs/superpowers/specs/2026-12-04-event-clip-checkout-design.md §1.3 and §2.3.
import { CODE } from '../_shared/codes.ts';

// `fileLabel` is what the download file name is built from when it differs from the shown label (a game's clip adds
// the game's name, so two games' "Clipe 1" do not collide).
export type OrderClip = {
  id: string;
  label: string;
  fileLabel?: string;
  originalKey: string | null;
  focusKey: string | null;
  coverKey: string | null;
};
// `cover` is the clip's cover key in the public bucket, not a URL.
export type OrderFile = {
  label: string;
  original: string | null;
  focus: string | null;
  cover: string | null;
  removed: boolean;
};
export type OrderAnswer =
  | { state: 'not_found' | 'pending' | 'expired' | 'refunded' }
  | { state: 'ended'; event: { name: string; slug: string }; downloadUntil: string; email: string }
  | {
    state: 'paid';
    event: { name: string; slug: string };
    downloadUntil: string;
    email: string;
    items: { label: string; files: OrderFile[] }[];
  };

type Order = {
  state: 'pending' | 'paid' | 'refunded' | 'expired';
  downloadUntil: string | null;
  event: { name: string; slug: string };
  email: string;
};

export function validCode(code: unknown): code is string {
  return typeof code === 'string' && CODE.test(code);
}

/** `<event-slug>-<label slug>[-foco].mp4`: accents folded, only [a-z0-9-], the label part capped at 80 characters. */
export function fileName(eventSlug: string, label: string, focus: boolean): string {
  const slug = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `${eventSlug}${slug === '' ? '' : `-${slug}`}${focus ? '-foco' : ''}.mp4`;
}

/** Game items first, then clip items, each group by label. */
export function sortItems<T extends { kind: 'clip' | 'game' | 'athlete'; label: string }>(items: T[]): T[] {
  const rank = (kind: string) => (kind === 'game' ? 0 : 1);
  return [...items].sort((a, b) => rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label));
}

export async function buildAnswer(
  order: Order | null,
  items: { label: string; clips: OrderClip[] }[],
  now: Date,
  sign: (key: string, fileName: string) => Promise<string>,
): Promise<OrderAnswer> {
  if (order === null) return { state: 'not_found' };
  if (order.state !== 'paid') return { state: order.state };
  const until = order.downloadUntil;
  // A paid order always has a window; without one nothing is signed.
  if (until === null || now.getTime() > new Date(until).getTime()) {
    return { state: 'ended', event: order.event, downloadUntil: until ?? '', email: order.email };
  }
  const slug = order.event.slug;
  const result: { label: string; files: OrderFile[] }[] = [];
  for (const item of items) {
    const files: OrderFile[] = [];
    for (const clip of item.clips) {
      if (clip.originalKey === null) {
        files.push({ label: clip.label, original: null, focus: null, cover: clip.coverKey, removed: true });
        continue;
      }
      const base = clip.fileLabel ?? clip.label;
      const [original, focus] = await Promise.all([
        sign(clip.originalKey, fileName(slug, base, false)),
        clip.focusKey === null ? Promise.resolve(null) : sign(clip.focusKey, fileName(slug, base, true)),
      ]);
      files.push({ label: clip.label, original, focus, cover: clip.coverKey, removed: false });
    }
    result.push({ label: item.label, files });
  }
  return { state: 'paid', event: order.event, downloadUntil: until, email: order.email, items: result };
}
