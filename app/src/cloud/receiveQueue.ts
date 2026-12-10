import type { DownloadEntry, DownloadItem } from '../../modules/replay-camera/src/ReplayCamera.types';
import type { Clip, ReceivedEnd, Session, SessionReceived } from '../data/schema';
import { thumbnailPath } from '../data/thumbnailPath';
import { type OpenedClip, receivedClip } from './receivedClip';

/** What `open-share` answers. */
export type OpenResult =
  | {
      state: 'active';
      shareId: string;
      kind: 'recording' | 'clip';
      title: string | null;
      sport: string | null;
      from: string | null;
      expiresAt: string;
      total: number;
      /** How long the recording ran on the sender's phone (ms); null for shares made before it was sent. */
      recordedMs?: number | null;
      clips: OpenedClip[];
    }
  | {
      /** A group link (multi-recording share design §4.3): its recordings only, each opened on its own afterwards. */
      state: 'active';
      kind: 'group';
      shareId: string;
      from: string | null;
      expiresAt: string;
      total: number;
      recordings: GroupRecording[];
    }
  /** `update`: a group link opened by an app too old for it (this app says it reads groups: never expected). */
  | { state: 'own' | 'expired' | 'off' | 'removed' | 'not_found' | 'update' | 'error' };

/** One recording of a group link as `open-share` lists it. */
export type GroupRecording = {
  shareId: string;
  title: string | null;
  sport: string | null;
  total: number;
  bytes: number;
  recordedMs: number | null;
};

export type ReceiveDeps = {
  repo: {
    /** Several writes, one notice to the screens. */
    batch<T>(fn: () => T): T;
    receivedSessions(): Session[];
    getSession(id: string): Session | undefined;
    /** Every clip of the recording, the ones still in the cloud (`remote`) included. */
    listClips(sessionId: string): Clip[];
    getClip(id: string): Clip | undefined;
    addReceivedClip(input: Omit<Clip, 'id'>): Clip;
    /** `remote: undefined` makes the clip one of the phone's (its video arrived). */
    updateClip(id: string, patch: { remote?: Clip['remote'] }): void;
    setReceivedEnded(id: string, ended: ReceivedEnd): void;
    /** The link's clip count changed (clips taken out of it after it was shared). */
    setReceivedTotal(id: string, total: number): void;
    deleteClip(id: string): void;
    /** Returns the files of its clips, for `removeFile`. */
    deleteSession(id: string): string[];
  };
  /** `shareId`: a recording of a group link, opened with the group's code. */
  open(code: string, shareId?: string): Promise<OpenResult>;
  /** The system's background downloads (iOS): they go on with the screen locked. */
  native: {
    available(): boolean;
    start(items: DownloadItem[], paused: boolean): void;
    state(): DownloadEntry[];
    pause(): void;
    resume(): void;
    remove(ids: string[]): void;
  };
  /**
   * The clips' edit data as `open-share` gave it, kept on the phone: a clip whose framing files arrived while the app
   * was closed joins the recording at the next launch, even without a network.
   */
  meta: { get(shareId: string): OpenedClip[] | undefined; set(shareId: string, clips: OpenedClip[]): void; forget?(shareId: string): void };
  /** Where a received clip and its framing files live on the phone (its still: `thumbnailPath` of the video). */
  paths(shareId: string, position: number): { video: string; focus: string; ball: string };
  /** Whether a file is on the phone (a clip's still already downloaded). */
  exists?: (path: string) => boolean;
  /** Deletes a file of a clip taken off the phone. */
  removeFile?: (path: string) => void;
  /** Deletes everything kept on the phone for a received recording (its folder: stills, framing files). */
  removeShareFiles?: (shareId: string) => void;
  now(): number;
  /** Runs `fn` again after `ms` (a share whose sender is still uploading). Returns a cancel. */
  later(fn: () => void, ms: number): () => void;
  log(text: string): void;
  /** A clip's video arrived on the phone after Salvar or Enviar (once per clip). */
  saved?: (session: Session, clip: Clip) => void;
};

/**
 * Where a received recording is (2026-12-01, received clips watched online): every clip the sender's upload
 * confirmed is a clip of the recording at once, played from the cloud (`remote`); only the clips the person saves or
 * sends come down to the phone. `paused`: a recording is on (or the phone is critically hot), and a clip being saved
 * waits until it ends (decision 16).
 */
export type ReceiveProgress = {
  /** Clips of the share listed in the recording (watchable). */
  done: number;
  total: number;
  /** Clips whose video is on the phone (saved or sent). */
  saved: number;
  paused: boolean;
  /**
   * Every clip of the share in the sender's order, with the number it has there (2026-11-21): the grid keeps one place
   * per clip, so a clip the sender is still uploading fills its own place when it arrives. Empty until the share's
   * clip list is known.
   */
  slots: { position: number; number: number }[];
  /** Positions whose video is coming down right now (being saved). */
  running: number[];
  state: 'active' | 'expired' | 'off' | 'removed' | 'error';
  /** The still of each clip not listed yet, by position, once downloaded (a file uri). */
  thumbs: Record<number, string>;
};

/**
 * While the sender is still uploading, the share is asked again this often (with the app in front). 5 s since
 * 2026-11-21: at 10 s a clip the sender had just finished waited up to 20 s to show.
 */
export const RECHECK_MS = 5_000;

/**
 * Opening a recording whose clips are in the cloud asks the server about its link at most this often per link (a
 * group's recordings opened one after the other cost one call), and asks again this often while it stays open, so the
 * app learns a link was turned off (2026-12-01, Victor: clips not saved must stop playing once the sender ends it).
 */
export const LOOK_MS = 30_000;

/** A clip that would not play from the cloud asks about its link at most this often (it may have been turned off). */
export const CHECK_MS = 5_000;

/** `copy`: a clip's video brought down only to analyse Modo Foco on this phone (it stays a clip in the cloud). */
type Kind = 'video' | 'focus' | 'ball' | 'thumb' | 'copy';

/** The downloader's id of one file of a received clip. */
export function downloadId(shareId: string, position: number, kind: Kind): string {
  return `recv/${shareId}/${position}/${kind}`;
}

const ID = /^recv\/([^/]+)\/(\d+)\/(video|focus|ball|thumb|copy)$/;

function parseId(id: string): { shareId: string; position: number; kind: Kind } | undefined {
  const match = ID.exec(id);
  return match === null ? undefined : { shareId: match[1], position: Number(match[2]), kind: match[3] as Kind };
}

/**
 * Received recordings, watched online (2026-12-01, Victor: "como um vídeo compartilhado por Drive"). Opening a link
 * brings down only what is small: each clip's still and its framing files. A clip joins the recording as soon as its
 * upload is confirmed and its framing files have arrived or failed (best effort), with its video's address in the
 * cloud (`remote`), so the player streams it with the sender's cut, sound, speed and framing. Salvar or Enviar brings
 * that one video down (`save`); it then stays on the phone after the link is over. When the link ends, the clips still
 * in the cloud leave the recording, and a recording left with nothing leaves the phone. Nothing comes down while held
 * (a recording is on, decision 16): the transfers pause and start again when it ends.
 */
export function createReceiveQueue(deps: ReceiveDeps) {
  const exists = (path: string) => (deps.exists === undefined ? false : deps.exists(path));
  /** The stills on the phone, by share and position (a file uri): read from disk once per run, kept as they arrive. */
  const stills = new Map<string, Map<number, string>>();
  const stillsOf = (shareId: string) => {
    let known = stills.get(shareId);
    if (known === undefined) {
      known = new Map();
      stills.set(shareId, known);
    }
    return known;
  };
  const stillPath = (shareId: string, position: number) => thumbnailPath(deps.paths(shareId, position).video);

  /** Finds the stills already downloaded of a recording's clips. */
  function scanStills(shareId: string, clips: { position: number }[]): void {
    const known = stillsOf(shareId);
    for (const clip of clips) {
      if (known.has(clip.position)) continue;
      const path = stillPath(shareId, clip.position);
      if (exists(path)) known.set(clip.position, `file://${path}`);
    }
  }
  /** The video address of each clip from the last answer of the server, by share and position (not kept on disk). */
  const urls = new Map<string, Map<number, string>>();
  /** Salvar or Enviar waiting for a clip's video, by share and position. */
  const waiters = new Map<string, ((ok: boolean) => void)[]>();
  /** Clips saved while their video was coming down for Modo Foco: that copy becomes the saved video, by place. */
  const promote = new Set<string>();
  const running = new Set<string>();
  const again = new Set<string>();
  const timers = new Map<string, () => void>();
  /**
   * Recordings open on screen (the recording, or one of its clips), counted: the recording itself stays until the last
   * one closes, though its clips in the cloud leave as soon as the link is over.
   */
  const onScreen = new Map<string, number>();
  /** The next look of each recording open on screen. */
  const lookTimers = new Map<string, () => void>();
  /** When the app last asked about each link on an opening (`look`), by group or share. */
  const looked = new Map<string, number>();
  const states = new Map<string, ReceiveProgress['state']>();
  /** Links over whose stills of places never listed were already taken off the phone (once per run). */
  const cleared = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  let foreground = true;
  let held = false;

  const notify = () => {
    version += 1;
    listeners.forEach((fn) => fn());
  };

  const placeOf = (shareId: string, position: number) => `${shareId}/${position}`;

  const listed = (sessionId: string) =>
    new Set(deps.repo.listClips(sessionId).map((c) => (c.sharePosition === undefined ? -1 : c.sharePosition)));

  /** Every clip of the share is in the recording (in the cloud or on the phone): nothing to ask the server for. */
  function complete(session: Session): boolean {
    return session.received !== undefined && listed(session.id).size >= session.received.total;
  }

  function over(session: Session): boolean {
    const received = session.received;
    return received !== undefined && (received.ended !== undefined || received.expiresAt <= deps.now());
  }

  function entries(): Map<string, DownloadEntry> {
    return new Map(deps.native.state().map((e) => [e.id, e]));
  }

  function sessionOfShare(shareId: string): Session | undefined {
    return deps.repo.receivedSessions().find((s) => s.received !== undefined && s.received.shareId === shareId);
  }

  function settle(shareId: string, position: number, ok: boolean): void {
    const key = placeOf(shareId, position);
    const waiting = waiters.get(key);
    if (waiting === undefined) return;
    waiters.delete(key);
    waiting.forEach((resolve) => resolve(ok));
  }

  /**
   * Lists every clip whose upload is confirmed and whose framing files have settled, with its address in the cloud;
   * makes a clip whose video came down one of the phone's. Needs no network for what already arrived.
   */
  function integrate(session: Session): void {
    const received = session.received;
    if (received === undefined) return;
    const known = entries();
    let changed = false;
    // Videos that came down only for Modo Foco: on the phone now, still clips in the cloud (unless saved meanwhile).
    for (const clip of deps.repo.listClips(session.id)) {
      if (clip.remote === undefined || clip.sharePosition === undefined || clip.remote.here) continue;
      const id = downloadId(received.shareId, clip.sharePosition, 'copy');
      const entry = known.get(id);
      if (entry === undefined || entry.status !== 'done') continue;
      deps.native.remove([id]);
      deps.repo.updateClip(clip.id, { remote: { ...clip.remote, here: true } });
      deps.log(`recebidas: clipe ${clip.sharePosition} no celular para o Modo Foco`);
      changed = true;
    }
    // Videos that came down (Salvar, Enviar; or while the app was closed), and copies for Modo Foco saved meanwhile.
    for (const clip of deps.repo.listClips(session.id)) {
      if (clip.remote === undefined || clip.sharePosition === undefined) continue;
      const id = downloadId(received.shareId, clip.sharePosition, 'video');
      const entry = known.get(id);
      const kept = clip.remote.here === true && promote.has(placeOf(received.shareId, clip.sharePosition));
      if (!kept && (entry === undefined || entry.status !== 'done')) continue;
      promote.delete(placeOf(received.shareId, clip.sharePosition));
      deps.repo.updateClip(clip.id, { remote: undefined });
      if (entry !== undefined) deps.native.remove([id]);
      deps.log(`recebidas: clipe ${clip.sharePosition} salvo no celular`);
      const now = deps.repo.getClip(clip.id);
      if (now !== undefined && deps.saved) deps.saved(session, now);
      settle(received.shareId, clip.sharePosition, true);
      changed = true;
    }
    const clips = deps.meta.get(received.shareId);
    const addresses = urls.get(received.shareId);
    if (clips !== undefined && addresses !== undefined) {
      const present = listed(session.id);
      for (const clip of clips) {
        if (present.has(clip.position) || !clip.ready) continue;
        const url = addresses.get(clip.position);
        if (url === undefined) continue;
        const extra = (kind: Kind): { settled: boolean; path?: string } => {
          const entry = known.get(downloadId(received.shareId, clip.position, kind));
          if (entry === undefined) return { settled: true };
          if (entry.status === 'done') return { settled: true, path: entry.path };
          return { settled: entry.status === 'failed' };
        };
        const focus = extra('focus');
        const ball = extra('ball');
        // A framing file or the still coming down: the clip waits for it (it would show without its framing otherwise,
        // and its card dark: 2026-12-01, the card's still is read once, when it is first drawn).
        if (!focus.settled || !ball.settled || !extra('thumb').settled) continue;
        const target = deps.paths(received.shareId, clip.position);
        deps.repo.addReceivedClip({
          ...receivedClip(session.id, clip, { video: target.video, focus: focus.path, ball: ball.path }, deps.now()),
          remote: { url, bytes: clip.bytes },
        });
        deps.native.remove((['focus', 'ball'] as Kind[]).map((k) => downloadId(received.shareId, clip.position, k)));
        deps.log(`recebidas: clipe ${clip.position} pronto para assistir (jogadores ${focus.path ? 'sim' : 'nao'}, bola ${ball.path ? 'sim' : 'nao'})`);
        changed = true;
      }
    }
    if (changed) notify();
  }

  /** Asks the downloader for each clip's still and framing files not on the phone nor on their way. */
  function request(shareId: string, opened: OpenedClip[], present: Set<number>): void {
    const known = entries();
    const items: DownloadItem[] = [];
    const sorted = [...opened].sort((a, b) => a.position - b.position);
    scanStills(shareId, sorted);
    const stillsHere = stillsOf(shareId);
    for (const clip of sorted) {
      const target = deps.paths(shareId, clip.position);
      const files: [Kind, string | undefined, string][] = [
        // The stills first: they show at once in the grid.
        ['thumb', stillsHere.has(clip.position) ? undefined : clip.thumb, stillPath(shareId, clip.position)],
        ['focus', present.has(clip.position) || !clip.ready ? undefined : clip.focus, target.focus],
        ['ball', present.has(clip.position) || !clip.ready ? undefined : clip.ball, target.ball],
      ];
      for (const [kind, url, path] of files) {
        if (url === undefined) continue;
        const id = downloadId(shareId, clip.position, kind);
        const entry = known.get(id);
        // Running, paused or done: already on its way. A failed one goes again with the fresh URL.
        if (entry !== undefined && entry.status !== 'failed') continue;
        items.push({ id, url, path });
      }
    }
    if (items.length === 0) return;
    deps.native.start(items, held);
    deps.log(`recebidas: ${items.length} arquivos pequenos na fila${held ? ' (pausados: gravando)' : ''}`);
  }

  /** The server said the link is over: kept on every recording of the link (a group's others learn it from one call). */
  function ended(session: Session, state: ReceivedEnd): void {
    const received = session.received;
    if (received === undefined) return;
    const link = deps.repo
      .receivedSessions()
      .filter((s) =>
        s.received !== undefined &&
        (received.groupId === undefined ? s.id === session.id : s.received.groupId === received.groupId),
      );
    for (const s of link) {
      deps.repo.setReceivedEnded(s.id, state);
      states.set(s.id, state);
    }
    tidy();
  }

  /** Takes a clip still in the cloud out of the recording, with its still and framing files. */
  function drop(shareId: string, clip: Clip, keepStill = false): void {
    deps.repo.deleteClip(clip.id);
    if (clip.sharePosition !== undefined) {
      settle(shareId, clip.sharePosition, false);
      if (!keepStill) stillsOf(shareId).delete(clip.sharePosition);
    }
    if (clip.sharePosition !== undefined) promote.delete(placeOf(shareId, clip.sharePosition));
    if (deps.removeFile === undefined) return;
    const remove = deps.removeFile;
    // A video brought down for Modo Foco, and what its analysis wrote next to it, leave too.
    const here = clip.remote !== undefined && clip.remote.here === true;
    const base = clip.path.replace(/\.[^./]+$/, '');
    [
      keepStill ? undefined : thumbnailPath(clip.path),
      clip.focus ? clip.focus.file : undefined,
      clip.ball ? clip.ball.file : undefined,
      here ? clip.path : undefined,
      here ? `${base}.people.json` : undefined,
    ].forEach((path) => {
      if (path !== undefined) remove(path);
    });
  }

  /**
   * Recordings whose link is over (local work only, no network): the clips still in the cloud leave them at once, even
   * on screen (they must not play any more), and a recording left with nothing leaves the phone with its files once it
   * is closed. The screens hear once, however many clips leave.
   */
  const tidy = (): void => deps.repo.batch(tidyNow);

  function tidyNow(): void {
    for (const session of deps.repo.receivedSessions()) {
      const received = session.received;
      if (received === undefined || !over(session)) continue;
      const prefix = `recv/${received.shareId}/`;
      const ids = deps.native
        .state()
        .map((e) => e.id)
        .filter((id) => id.startsWith(prefix));
      if (ids.length > 0) deps.native.remove(ids);
      const remote = deps.repo.listClips(session.id).filter((c) => c.remote !== undefined);
      remote.forEach((clip) => drop(received.shareId, clip));
      if (remote.length > 0) deps.log(`recebidas: ${remote.length} clipes nao salvos sairam com o link`);
      // The stills of the places never listed (still uploading when the link ended) leave too (2026-12-02).
      if (!cleared.has(received.shareId)) {
        cleared.add(received.shareId);
        const here = listed(session.id);
        const known = deps.meta.get(received.shareId) || [];
        for (const c of known) {
          if (here.has(c.position)) continue;
          stillsOf(received.shareId).delete(c.position);
          if (deps.removeFile !== undefined) deps.removeFile(stillPath(received.shareId, c.position));
        }
      }
      if (onScreen.has(session.id) || deps.repo.listClips(session.id).length > 0) continue;
      const files = deps.repo.deleteSession(session.id);
      if (deps.removeFile !== undefined) files.forEach(deps.removeFile);
      if (deps.removeShareFiles !== undefined) deps.removeShareFiles(received.shareId);
      if (deps.meta.forget !== undefined) deps.meta.forget(received.shareId);
      stills.delete(received.shareId);
      urls.delete(received.shareId);
      states.delete(session.id);
      deps.log('recebidas: gravacao sem clipes salvos de link encerrado removida');
    }
    notify();
  }

  /** The link a recording came by: its group's, or its own. */
  const linkOf = (received: SessionReceived) => (received.groupId === undefined ? received.shareId : received.groupId);

  /**
   * Whether the server should be asked about this recording's link now: not over (known here), with clips in the cloud
   * or still to come, and not asked less than `gap` ago.
   */
  function due(session: Session, gap: number): boolean {
    const received = session.received;
    if (received === undefined || over(session)) return false;
    const inCloud = deps.repo.listClips(session.id).some((c) => c.remote !== undefined);
    if (!inCloud && complete(session)) return false;
    const last = looked.get(linkOf(received));
    return last === undefined || deps.now() - last >= gap;
  }

  /** The received recordings due an ask about their link (LOOK_MS apart), by link. */
  function dueByLink(): Map<string, string[]> {
    const byLink = new Map<string, string[]>();
    for (const session of deps.repo.receivedSessions()) {
      if (session.received === undefined || !due(session, LOOK_MS)) continue;
      const link = linkOf(session.received);
      byLink.set(link, [...(byLink.get(link) || []), session.id]);
    }
    return byLink;
  }

  /** Asks the server about a recording's link (`run` with `look`) unless it was asked less than `gap` ago. */
  function look(sessionId: string, gap: number): Promise<void> {
    const session = deps.repo.getSession(sessionId);
    if (session === undefined || session.received === undefined || !due(session, gap)) return Promise.resolve();
    looked.set(linkOf(session.received), deps.now());
    return run(sessionId, true);
  }

  /** While a recording is open on screen with the app in front, its link is asked about again every LOOK_MS. */
  function watch(sessionId: string): void {
    if (!onScreen.has(sessionId) || !foreground || lookTimers.has(sessionId)) return;
    lookTimers.set(
      sessionId,
      deps.later(() => {
        lookTimers.delete(sessionId);
        look(sessionId, LOOK_MS);
        watch(sessionId);
      }, LOOK_MS),
    );
  }

  /**
   * The link changed after this phone listed its clips (2026-12-04: the Reprize Studio edits a shared recording): a clip
   * no longer offered leaves, and a clip whose edit changed leaves to be listed again with the new cut, name and
   * framing (its framing files come down again; its still stays). Only clips still in the cloud: a clip saved on the
   * phone is the person's and is never touched.
   */
  function follow(session: Session, before: OpenedClip[] | undefined, now: OpenedClip[], total: number): void {
    const received = session.received;
    if (received === undefined) return;
    const offered = new Map(now.map((c) => [c.position, c]));
    const was = new Map((before || []).map((c) => [c.position, c]));
    let gone = 0;
    let edited = 0;
    for (const clip of deps.repo.listClips(session.id)) {
      if (clip.remote === undefined || clip.sharePosition === undefined) continue;
      const next = offered.get(clip.sharePosition);
      if (next === undefined) {
        drop(received.shareId, clip);
        gone++;
        continue;
      }
      const prev = was.get(clip.sharePosition);
      if (prev !== undefined && JSON.stringify(prev.edit) !== JSON.stringify(next.edit)) {
        drop(received.shareId, clip, true);
        edited++;
      }
    }
    if (total !== received.total) deps.repo.setReceivedTotal(session.id, total);
    if (gone > 0 || edited > 0) deps.log(`recebidas: link mudou (${gone} clipes sairam, ${edited} com edicao nova)`);
  }

  async function run(sessionId: string, look = false): Promise<void> {
    if (running.has(sessionId)) {
      again.add(sessionId);
      return;
    }
    const session = deps.repo.getSession(sessionId);
    const received = session ? session.received : undefined;
    if (session === undefined || received === undefined) return;
    integrate(session);
    if (!deps.native.available()) {
      states.set(sessionId, 'error');
      deps.log('recebidas: download em segundo plano indisponivel neste build');
      notify();
      return;
    }
    if (received.expiresAt <= deps.now()) {
      states.set(sessionId, 'expired');
      tidy();
      return;
    }
    // Known over: never asked again.
    if (received.ended !== undefined) {
      states.set(sessionId, received.ended);
      tidy();
      return;
    }
    // Every clip listed, with its address: nothing to ask the server unless the person opened the recording (`look`).
    if (complete(deps.repo.getSession(sessionId) || session) && !look) {
      const known = deps.meta.get(received.shareId);
      if (known !== undefined) scanStills(received.shareId, known);
      notify();
      return;
    }
    running.add(sessionId);
    notify();
    try {
      const opened = await deps.open(received.code, received.groupId === undefined ? undefined : received.shareId);
      if (opened.state !== 'active' || opened.kind === 'group') {
        const state = opened.state === 'active' ? 'error' : opened.state;
        states.set(sessionId, state === 'own' || state === 'not_found' || state === 'update' ? 'error' : state);
        deps.log(`recebidas: link ${opened.state === 'active' ? 'grupo no lugar de gravacao' : opened.state}`);
        if (state === 'off' || state === 'expired' || state === 'removed') ended(session, state);
        return;
      }
      states.set(sessionId, 'active');
      // One notice for the whole answer: the screens redraw once, not once per clip (2026-12-10).
      deps.repo.batch(() => {
        follow(session, deps.meta.get(opened.shareId), opened.clips, opened.total);
        deps.meta.set(opened.shareId, opened.clips.map(({ video: _v, focus: _f, ball: _b, thumb: _t, ...rest }) => rest));
        const addresses = new Map<number, string>();
        for (const clip of opened.clips) if (clip.ready && clip.video !== undefined) addresses.set(clip.position, clip.video);
        urls.set(opened.shareId, addresses);
        // A fresh address for the clips already listed (the server signs them again on every answer).
        for (const clip of deps.repo.listClips(sessionId)) {
          if (clip.remote === undefined || clip.sharePosition === undefined) continue;
          const url = addresses.get(clip.sharePosition);
          // Clips listed before their size was kept (2026-12-02) take it now.
          const bytes = clip.remote.bytes !== undefined ? clip.remote.bytes : opened.clips.find((c) => c.position === clip.sharePosition)?.bytes;
          if (url !== undefined && (url !== clip.remote.url || bytes !== clip.remote.bytes))
            deps.repo.updateClip(clip.id, { remote: { ...clip.remote, url, bytes } });
        }
        request(opened.shareId, opened.clips, listed(sessionId));
        integrate(deps.repo.getSession(sessionId) || session);
      });
      // The sender's phone is still uploading: ask again a little later.
      const pending = opened.clips.some((c) => !c.ready);
      if (pending && foreground && !timers.has(sessionId)) {
        timers.set(
          sessionId,
          deps.later(() => {
            timers.delete(sessionId);
            void run(sessionId);
          }, RECHECK_MS),
        );
      }
    } catch (e) {
      states.set(sessionId, 'error');
      deps.log(`recebidas: FALHOU (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      running.delete(sessionId);
      notify();
      if (again.delete(sessionId)) void run(sessionId);
    }
  }

  return {
    /** Lists what arrived and asks for what is missing, for every received recording (at launch, back in front). */
    sync(): void {
      tidy();
      const sessions = deps.repo.receivedSessions();
      // Files of a recording deleted on this phone: nothing will take them any more.
      const shares = new Set(sessions.map((s) => (s.received === undefined ? '' : s.received.shareId)));
      const orphans = deps.native
        .state()
        .map((e) => e.id)
        .filter((id) => {
          const parsed = parseId(id);
          return parsed !== undefined && !shares.has(parsed.shareId);
        });
      if (orphans.length > 0) deps.native.remove(orphans);
      for (const session of sessions) void run(session.id);
    },

    /**
     * Gravações opened (2026-12-02, Victor): the recordings whose link is over leave at once (their clips not saved,
     * and the recording when nothing was saved), with no network for an expired one; every other one with clips in the
     * cloud asks about its link, one call per link (a group's recordings share it), at most once per LOOK_MS. Returns
     * the recordings being asked about, for their cards to wait, and when every answer is in.
     */
    refresh(): { checking: string[]; done: Promise<void> } {
      tidy();
      const byLink = dueByLink();
      const asks = [...byLink.values()].map((ids) => look(ids[0], LOOK_MS));
      return { checking: [...byLink.values()].flat(), done: Promise.all(asks).then(() => undefined) };
    },

    /** The recordings `refresh` would ask about now, without asking (nothing changes): for a screen's first frame. */
    pending(): string[] {
      return [...dueByLink().values()].flat();
    },

    /** Lists this received recording's clips now (it was just opened). */
    run: (sessionId: string) => run(sessionId),

    /**
     * The recording's screen, or one of its clips still in the cloud, opened: a recording with clips in the cloud asks
     * about its link (at most once per LOOK_MS per link) and again every LOOK_MS while it stays open, so a link turned
     * off is learnt while the person looks at it, and its clips not saved leave at once. The recording itself stays
     * until its last screen closes. Returns the closing.
     */
    opened(sessionId: string): () => void {
      onScreen.set(sessionId, (onScreen.get(sessionId) || 0) + 1);
      look(sessionId, LOOK_MS);
      watch(sessionId);
      let closed = false;
      return () => {
        if (closed) return;
        closed = true;
        const left = (onScreen.get(sessionId) || 1) - 1;
        if (left > 0) {
          onScreen.set(sessionId, left);
          return;
        }
        onScreen.delete(sessionId);
        const cancel = lookTimers.get(sessionId);
        if (cancel !== undefined) cancel();
        lookTimers.delete(sessionId);
        tidy();
      };
    },

    /**
     * A clip in the cloud would not play: its link may be over (turned off, files gone). Asks the server now (at most
     * once per CHECK_MS per link).
     */
    check(sessionId: string): void {
      look(sessionId, CHECK_MS);
    },

    /**
     * Salvar or Enviar on a clip still in the cloud: its video comes down to its place on the phone. Resolves true once
     * it is there (at once for a clip already on the phone), false when it could not come down (the link is over, the
     * download failed). A recording on holds it until the recording ends.
     */
    save(clipId: string): Promise<boolean> {
      const clip = deps.repo.getClip(clipId);
      if (clip === undefined) return Promise.resolve(false);
      if (clip.remote === undefined) return Promise.resolve(true);
      const session = deps.repo.getSession(clip.sessionId);
      const received = session ? session.received : undefined;
      if (session === undefined || received === undefined || clip.sharePosition === undefined || over(session)) {
        return Promise.resolve(false);
      }
      const position = clip.sharePosition;
      const key = placeOf(received.shareId, position);
      const promise = new Promise<boolean>((resolve) => {
        waiters.set(key, [...(waiters.get(key) || []), resolve]);
      });
      const id = downloadId(received.shareId, position, 'video');
      const known = entries();
      const entry = known.get(id);
      const copy = known.get(downloadId(received.shareId, position, 'copy'));
      // Its video is already here (Modo Foco), or on its way for it: that copy is the saved video.
      if (clip.remote.here === true || (copy !== undefined && copy.status !== 'failed')) {
        promote.add(key);
        integrate(session);
        notify();
        return promise;
      }
      if (entry !== undefined && entry.status === 'done') {
        integrate(session);
        return promise;
      }
      if (entry === undefined || entry.status === 'failed') {
        if (entry !== undefined) deps.native.remove([id]);
        deps.native.start([{ id, url: clip.remote.url, path: deps.paths(received.shareId, position).video }], held);
        deps.log(`recebidas: salvando clipe ${position}${held ? ' (pausado: gravando)' : ''}`);
      }
      notify();
      return promise;
    },

    /**
     * Modo Foco on a clip still in the cloud (2026-12-01): the analysis reads the video on the phone, so it comes down
     * first, without saving the clip (it still leaves with the link unless saved). Nothing for a clip already here or
     * on its way.
     */
    study(clipId: string): void {
      const clip = deps.repo.getClip(clipId);
      if (clip === undefined || clip.remote === undefined || clip.remote.here || clip.sharePosition === undefined) return;
      const session = deps.repo.getSession(clip.sessionId);
      const received = session ? session.received : undefined;
      if (session === undefined || received === undefined || over(session)) return;
      const position = clip.sharePosition;
      const known = entries();
      const saving = known.get(downloadId(received.shareId, position, 'video'));
      if (saving !== undefined && saving.status !== 'failed') return;
      const id = downloadId(received.shareId, position, 'copy');
      const entry = known.get(id);
      if (entry !== undefined && entry.status !== 'failed') return;
      if (entry !== undefined) deps.native.remove([id]);
      deps.native.start([{ id, url: clip.remote.url, path: deps.paths(received.shareId, position).video }], held);
      deps.log(`recebidas: clipe ${position} descendo para o Modo Foco${held ? ' (pausado: gravando)' : ''}`);
      notify();
    },

    /**
     * How far a clip's video has come down for Modo Foco (or for Salvar), 0–99, while it comes down; undefined when it
     * is not coming down. Read by polling: the downloader's progress sends no event.
     */
    copyPercent(clipId: string): number | undefined {
      const clip = deps.repo.getClip(clipId);
      if (clip === undefined || clip.remote === undefined || clip.remote.here || clip.sharePosition === undefined) return undefined;
      const session = deps.repo.getSession(clip.sessionId);
      const received = session ? session.received : undefined;
      if (received === undefined) return undefined;
      const known = entries();
      const entry =
        known.get(downloadId(received.shareId, clip.sharePosition, 'copy')) ||
        known.get(downloadId(received.shareId, clip.sharePosition, 'video'));
      if (entry === undefined || entry.status === 'failed') return undefined;
      return entry.bytes > 0 ? Math.min(99, Math.floor((entry.received / entry.bytes) * 100)) : 0;
    },

    /** A file of the downloader finished (the system's event). */
    handleDone(e: { id: string; ok: boolean; error?: string }): void {
      const parsed = parseId(e.id);
      if (parsed === undefined) return;
      if (parsed.kind === 'thumb') {
        // The still is in its place (`thumbnailPath` of the video): the downloader can forget it. A failed one (not
        // uploaded yet) is asked for again at the next opening.
        if (e.ok) {
          stillsOf(parsed.shareId).set(parsed.position, `file://${stillPath(parsed.shareId, parsed.position)}`);
          deps.native.remove([e.id]);
        }
        // A clip waiting only for its still joins the recording now.
        const owner = sessionOfShare(parsed.shareId);
        if (owner !== undefined) integrate(owner);
        notify();
        return;
      }
      if (!e.ok) {
        deps.log(`recebidas: clipe ${parsed.position} (${parsed.kind}) FALHOU (${e.error || 'erro'})`);
        const place = placeOf(parsed.shareId, parsed.position);
        if (parsed.kind === 'video' || (parsed.kind === 'copy' && promote.delete(place))) {
          settle(parsed.shareId, parsed.position, false);
        }
      }
      const session = sessionOfShare(parsed.shareId);
      if (session !== undefined) integrate(session);
      notify();
    },

    /**
     * A recording started or ended (or the phone got critically hot): the downloads pause and start again, as uploads
     * do (decision 16).
     */
    setHold(next: boolean): void {
      if (next === held) return;
      held = next;
      if (held) {
        deps.native.pause();
        deps.log('recebidas: download pausado (gravando)');
      } else {
        deps.native.resume();
        deps.log('recebidas: download retomado');
      }
      notify();
    },

    /** Re-checks stop in the background (iOS would suspend them anyway) and start again in front. */
    setForeground(next: boolean): void {
      foreground = next;
      if (!next) {
        timers.forEach((cancel) => cancel());
        timers.clear();
        lookTimers.forEach((cancel) => cancel());
        lookTimers.clear();
        return;
      }
      // Back in front: what is open on screen asks about its link again (it may have been turned off meanwhile).
      onScreen.forEach((_count, sessionId) => {
        look(sessionId, LOOK_MS);
        watch(sessionId);
      });
    },

    progress(sessionId: string): ReceiveProgress {
      const session = deps.repo.getSession(sessionId);
      const received = session ? session.received : undefined;
      const clips = deps.repo.listClips(sessionId);
      const present = new Set(clips.map((c) => (c.sharePosition === undefined ? -1 : c.sharePosition)));
      // A link over (2026-12-02): only the clips saved keep their place; nothing else is on its way.
      const gone = session !== undefined && over(session);
      const total = received ? received.total : 0;
      const done = Math.min(total, present.size);
      const saved = clips.filter((c) => c.remote === undefined).length;
      const expired = received !== undefined && received.expiresAt <= deps.now();
      const end = received === undefined ? undefined : received.ended;
      const state = states.get(sessionId) || end || (expired ? 'expired' : 'active');
      const prefix = received ? `recv/${received.shareId}/` : undefined;
      const videos = (prefix === undefined ? [] : deps.native.state().filter((e) => e.id.startsWith(prefix)))
        .map((e) => ({ entry: e, parsed: parseId(e.id) }))
        .filter((v) => v.parsed !== undefined && v.parsed.kind === 'video');
      const known = received ? deps.meta.get(received.shareId) : undefined;
      const thumbs: Record<number, string> = {};
      const here = received === undefined ? undefined : stills.get(received.shareId);
      if (here !== undefined) here.forEach((uri, position) => {
        if (!present.has(position)) thumbs[position] = uri;
      });
      if (gone) Object.keys(thumbs).forEach((k) => delete thumbs[Number(k)]);
      const slots = (known || [])
        .filter((c) => !gone || present.has(c.position))
        .map((c) => ({ position: c.position, number: typeof c.edit.number === 'number' ? c.edit.number : c.position }))
        .sort((a, b) => a.position - b.position);
      const waiting = videos.some((v) => v.entry.status === 'running' || v.entry.status === 'paused');
      return {
        done,
        total,
        saved,
        paused: held && waiting,
        state,
        slots,
        running: held
          ? []
          : videos.filter((v) => v.entry.status === 'running').map((v) => (v.parsed as { position: number }).position),
        thumbs,
      };
    },

    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },

    version(): number {
      return version;
    },
  };
}

export type ReceiveQueue = ReturnType<typeof createReceiveQueue>;
