// A joined link's clips as one recording (open-share; docs/superpowers/specs/2026-12-05-join-camera-recordings-design.md).

/** Positions count seconds from this day (×10, plus the camera): about 300 million in 2026, far below 2^31. */
export const JOINED_EPOCH = Date.UTC(2026, 0, 1);

type Clip = { position: number; edit: Record<string, unknown> | null };

/**
 * Every camera's clips together, ordered by when the phone saved each one (`edit.createdAt`). A clip's position is made
 * of its time and camera, so it never changes while the phones are still sending (the app keeps its files by
 * position); one without a time goes after the timed ones, by camera and its own position. `edit.number` counts them
 * 1, 2, 3 in that order.
 */
export function joinClips<T extends Clip>(cameras: T[][]): T[] {
  const taken = new Set<number>();
  const all: T[] = [];
  cameras.forEach((clips, camera) => {
    for (const clip of clips) {
      const at = Number(clip.edit?.createdAt);
      let position = Number.isFinite(at) && at > JOINED_EPOCH
        ? Math.floor((at - JOINED_EPOCH) / 1000) * 10 + Math.min(camera, 9)
        : 2_000_000_000 + Math.min(camera, 9) * 10_000 + clip.position;
      while (taken.has(position)) position += 1;
      taken.add(position);
      all.push({ ...clip, position });
    }
  });
  all.sort((a, b) => a.position - b.position);
  return all.map((clip, i) => ({ ...clip, edit: { ...(clip.edit ?? {}), number: i + 1 } }));
}
