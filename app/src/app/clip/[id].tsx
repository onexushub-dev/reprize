import { File } from 'expo-file-system';
import { diag } from '../../diag/diagLog'; // TEMP(diag-remote): export timings
import { diagExport, diagFramingShown, diagShapeKnown } from '../../diag/clipTimings'; // TEMP(diag-remote)
import { Asset } from 'expo-media-library';
import { router, useLocalSearchParams } from 'expo-router';
import { shareAsync } from 'expo-sharing';
import { useVideoPlayer } from 'expo-video';
import { type ComponentRef, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  BackHandler,
  Easing,
  Image,
  Keyboard,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { createThumbnail, exportClip, findContentStart, isFocusSupported, videoShape } from '../../../modules/replay-camera';
import { ClipEdit } from '../../clip/ClipEdit';
import { ClipStrip } from '../../clip/ClipStrip';
import { ClipWatch } from '../../clip/ClipWatch';
import { beginEdit, type EditSnapshot, hasChanges, lastTool, rememberTool, restorePatch, type ToolId } from '../../clip/editSession';
import { IconButton, SCRIM } from '../../clip/IconButton';
import { allowedEdit, NO_LOCKS, receivedBallOf, receivedFramingHere } from '../../clip/receivedFraming';
import { receiveQueue, saveReceivedClip } from '../../cloud/receive';
import { thumbnailPath } from '../../data/thumbnailPath';
import { NeighbourStage } from '../../clip/NeighbourStage';
import { BallChip, type BallChipState } from '../../clip/BallChip';
import { BallIntroSheet } from '../../clip/BallIntroSheet';
import { ballContent, previewBox } from '../../clip/stage';
import { type Rect as TileRect, takeOpening, tileRect, willOpenFromTile } from '../../clip/tileFrames';
import { soundOf, soundTap } from '../../clip/soundToggle';
import { ToolBar } from '../../clip/ToolBar';
import { type BallUi, EDIT_TOOLS, type EditTool, type FocusUi, type ToolContext } from '../../clip/tools';
import { WatchProgress } from '../../clip/WatchProgress';
import { ExportProgress, type ExportJob } from '../../components/ExportProgress';
import { clipNumber, seconds, timeOfDay } from '../../components/format';
import { BackIcon, PauseIcon, PlayIcon } from '../../components/icons';
import { Playhead } from '../../components/Playhead';
import { useExportQualityGate } from '../../components/useExportQualityGate';
import { useCourtesyGate } from '../../components/useCourtesyGate';
import { useFreeExportGate } from '../../components/useFreeExportGate';
import { TrimBar } from '../../components/TrimBar';
import { knownShape, rememberShape } from '../../components/clipShape';
import { useClipThumbnail } from '../../components/useClipThumbnail';
import { useReduceMotion } from '../../components/useReduceMotion';
import { VolumeHud } from '../../components/VolumeHud';
import { reportError, sessionSummary, track as trackEvent } from '../../analytics';
import { exportPlanOf } from '../../analytics/plans';
import { askPhotos } from '../../share/askPhotos';
import { ballForCut, ballRulesCurrent, readyBallFile, tennisPlayers } from '../../data/ballFile';
import type { RecordingSportId } from '../../data/schema';
import { readFocusFile } from '../../data/focusFile';
import { removeFile, repo } from '../../data/mmkv';
import { ballAvailable, ballQueue, checkSportOnce, probeBallOnce } from '../../focus/appBallQueue';
import { ballEstimate } from '../../focus/ballQueue';
import { ballSportIdOf, hasBallModel, recordingSportOf, sportAskShows } from '../../focus/sportCheck';
import { focusEveryMs, focusProgress, focusQueue } from '../../focus/appFocusQueue';
import { focusHold } from '../../focus/focusQueue';
import { useFocusFraming } from '../../focus/useFocusFraming';
import type { MessageKey } from '../../i18n';
import { useT } from '../../i18n/useT';
import { effectiveSettings } from '../../modes/registry';
import { captureOverlay } from '../../share/captureOverlay';
import { applyEdit, contentFloor, NO_ZOOM, nextRotation, outputMs, raiseToFloor, readEdit, storedEdit, turnedSize } from '../../share/editing';
import { useZoomGesture } from '../../share/useZoomGesture';
import { clipWindow } from '../../share/trim';
import { unlockRecording } from '../../payments/unlock';
import { accessPlan } from '../../payments/rules';
import { clipExportJob } from '../../share/clipExport';
import { exportTierOf, useReceivedAccess, useViewPlan } from '../../share/entitlement';
import { cachedExport, rememberExport } from '../../share/exportCache';
import { createExportTracker, type ExportTracker, isCancelled } from '../../share/exportTracker';
import { exportChoices, type ShortSide } from '../../share/exportSize';
import { labelledPaths } from '../../share/labelledFile';
import { frameLayout } from '../../share/layout';
import { CaptureGuard } from '../../share/CaptureGuard';
import { ShareOverlay } from '../../share/ShareOverlay';
import { ZoomableVideo } from '../../share/ZoomableVideo';
import { colors, fonts } from '../../theme/tokens';

const SLIDE_MS = 220;
/** Dragged down a whole screen, the picture is this small (Photos-like), and the ground behind it gone after DOWN_FADE. */
const DOWN_MIN_SCALE = 0.55;
const DOWN_FADE = 300;
/** Growing out of the tile and back into it. */
const HERO_MS = 240;
const HERO_SPRING = { useNativeDriver: true, damping: 24, stiffness: 260, mass: 0.9 } as const;
/** Past the last clip the picture only gives a little, like Photos. */
const RUBBER = 0.3;
/** If the first frame is never reported, the still gives way after this long anyway. */
const POSTER_MAX_MS = 1500;
/** Which side the next clip comes in from; set just before navigating, read by the screen that mounts. */
let enterFrom: 1 | -1 | 0 = 0;
/** Watch mode's controls hidden by a tap stay hidden on the next clip, as in Photos. */
let chromeShown = true;

/** Loop back this much before the end of the cut: the last time update can land just short of it. */
const LOOP_EARLY_S = 0.15;
const SAVED_VISIBLE_MS = 3500;
// The share sheet is up long before `shareAsync` returns (it waits for the sheet to close), so the card leaves early.
const SHARE_HANDOFF_MS = 1200;
/** How long the capture message stays away after the share sheet closed: its slide-out draws a copy of the screen too. */
const SHEET_SETTLE_MS = 700;
const FOCUS_INTRO_MS = 3000;
/** How long the framing takes to grow out of the whole video: the first time ever, and when it gets ready on screen. */
const FOCUS_INTRO_EASE_MS = 700;
const FOCUS_READY_EASE_MS = 400;
/** Seguir a Bola: under this share of frames with the ball, a note says the camera follows the players when it loses it. */
const BALL_SPARSE_SHARE = 0.35;
const BALL_SPARSE_MS = 6000;
/** How long "✓ Bola encontrada" / "✓ Jogadores encontrados" stays on the clip (spec 2026-11-11, P1). */
const FOUND_MS = 2500;

type Player = ReturnType<typeof useVideoPlayer>;

/** Player settings live outside the component: the React Compiler forbids mutating a hook's return value. */
/** How long the notice after a tap on the Som switch stays over the video. */
const SOUND_NOTICE_MS = 1600;

function applyPlayback(player: Player, speed: number, muted: boolean) {
  player.playbackRate = speed;
  player.muted = muted || speed !== 1;
}

function seek(player: Player, ms: number) {
  player.currentTime = ms / 1000;
}

function setPlaying(player: Player, playing: boolean) {
  if (playing) player.play();
  else player.pause();
}

function removeQuietly(path: string) {
  try {
    new File(`file://${path}`).delete();
  } catch {
    // already gone
  }
}


/**
 * One clip: watch it clean (Salvar, Enviar, hold for 2x) or edit it (tool bar over the cut; Cancelar undoes). The preview
 * is the exact frame that gets exported (with the app mark).
 */
export default function ClipScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // After a swipe the clip left behind stays on top, looking exactly like the new one's first frame, until the new one
  // (made underneath) shows that frame: the switch is never seen, and the controls never leave the screen.
  const [held, setHeld] = useState<string>();
  const layers = held !== undefined && held !== id ? [id, held] : [id];
  return (
    <View style={styles.layers}>
      {layers.map((clipId) => {
        const leaving = clipId !== id;
        return (
          // Keyed by clip: each clip starts from its own state; the one leaving keeps its place in the list, so it is not made again.
          <View key={clipId} pointerEvents={leaving ? 'none' : 'auto'} style={StyleSheet.absoluteFill}>
            <ClipEditor
              id={clipId}
              leaving={leaving}
              onSwitch={() => setHeld(clipId)}
              onShown={() => setHeld(undefined)}
            />
          </View>
        );
      })}
    </View>
  );
}

/** The stage around the preview in watch mode: the same tap, swipe and hold as the picture, never a zoom. */
function StageGestures(p: {
  width: number;
  height: number;
  onTap: () => void;
  onSwipe: (step: 1 | -1) => void;
  onDrag: (dx: number) => void;
  onDragCancel: () => void;
  onDown: (dx: number, dy: number) => void;
  onDownEnd: (close: boolean) => void;
  onHold: (down: boolean) => void;
}) {
  const handlers = useZoomGesture({
    zoom: NO_ZOOM,
    pinch: false,
    box: { left: 0, top: 0, width: p.width, height: p.height },
    onChange: () => {},
    onCommit: () => {},
    onTap: p.onTap,
    onSwipe: p.onSwipe,
    onDrag: p.onDrag,
    onDragCancel: p.onDragCancel,
    onDown: p.onDown,
    onDownEnd: p.onDownEnd,
    onHold: p.onHold,
  });
  return <View testID="stage-gestures" style={StyleSheet.absoluteFill} {...handlers} />;
}

type EditorProps = {
  id: string;
  /** Swiped away: kept on top, still, until the next clip is on screen under it. */
  leaving: boolean;
  /** Right before moving to another clip by swiping: keep this one on top meanwhile. */
  onSwitch: () => void;
  /** The video's first frame is on screen (or took too long): whatever was kept on top can go. */
  onShown: () => void;
};

function ClipEditor({ id, leaving, onSwitch, onShown }: EditorProps) {
  const { t, locale } = useT();
  const version = useSyncExternalStore(repo.subscribe, repo.version);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the change signal
  const clip = useMemo(() => repo.getClip(id), [id, version]);
  const number = useMemo(
    () => (clip ? repo.listClips(clip.sessionId).findIndex((c) => c.id === id) + 1 : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the change signal
    [clip, id, version],
  );
  // `number` is the place in the swipe list ("2 de 3"); the clip's own number is the one it was saved with.
  const ownNumber = clip ? clipNumber(clip, number - 1) : 0;
  const siblings = useMemo(
    () => (clip ? repo.listClips(clip.sessionId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the change signal
    [clip, version],
  );
  const session = clip ? repo.getSession(clip.sessionId) : undefined;
  const received = session !== undefined && session.received !== undefined;
  // A received clip still in the cloud (2026-12-01): played from there; nothing reads its file until it is saved.
  const inCloud = clip !== undefined && clip.remote !== undefined;
  // Its video is not on the phone: Modo Foco's analysis (it reads the file) waits for it to come down (2026-12-01).
  const noVideo = inCloud && clip.remote !== undefined && clip.remote.here !== true;
  // Once in the cloud: if it leaves (the link ended before it was saved), the screen says so (2026-12-01).
  const [wasInCloud, setWasInCloud] = useState(inCloud);
  if (inCloud && !wasInCloud) setWasInCloud(true);
  // A received clip (2026-11-22): the sound of a clip sent without it cannot come back; everything else is the
  // recipient's to change, as on a clip of their own. Bola starts from the sender's framing when it came with the clip.
  const locks = clip && clip.locked ? clip.locked : NO_LOCKS;
  // Only where this phone can show Bola: elsewhere a clip sent on Bola opens on Jogadores, which every iPhone can do
  // (2026-11-22, iPhone XR); the sender keeps sending it on Bola.
  const receivedBall = received && clip && ballAvailable() ? receivedBallOf(clip) : undefined;
  // Received clips: the capture message under the video goes away while a system sheet or the screen's exit draws a copy
  // of the screen without the video (it would flash otherwise). See `CaptureGuard`'s `quiet`.
  const [quiet, setQuiet] = useState(false);
  const quietTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (quietTimer.current !== null) clearTimeout(quietTimer.current);
    },
    [],
  );
  const maxMs = session ? effectiveSettings(session.sport, repo.getPrefs()).bufferSeconds * 1000 : undefined;
  const plan = useViewPlan(clip?.sessionId);
  // A received recording (sharing §2.8–10): Pro as one's own, else the courtesy look and the courtesy gate on export.
  const access = useReceivedAccess(clip?.sessionId);
  // Every plan's exports carry the app mark (2026-11-25).
  const tier = exportTierOf(plan, access);
  const freeGate = useFreeExportGate();
  const courtesyGate = useCourtesyGate();
  // A 4K clip leaves the app as 4K, 2K or Full HD (asked at each Salvar/Enviar); every other clip as Full HD.
  const qualityGate = useExportQualityGate();
  const [exportSide, setExportSide] = useState<ShortSide>(1080);

  const [trim, setTrim] = useState(() => (clip ? clip.trim : { startMs: 0, endMs: 0 }));
  // Speed, sound and Modo Foco work in the app for every plan; a free export drops them (see the notice in `run`).
  const edit = readEdit(clip?.edit);
  // Nothing is analysed by itself when a clip opens (Victor, 2026-11-12): a framing kept from an earlier visit whose
  // analysis is not done (never finished, reset, made with other rules or another frame rate) shows the Original until
  // the player picks Jogadores or Bola again. A finished analysis is just shown: nothing runs for it.
  const [staleAtOpen] = useState(() => {
    const c = repo.getClip(id);
    if (!c) return { focus: false, ball: false, toPlayers: false, framing: undefined };
    const e = readEdit(c.edit);
    const f = c.focus;
    const focusDone =
      f !== undefined &&
      (f.status === 'ready' || f.status === 'none') &&
      // a result from before the 5 fps change (no `every`) is kept: only a deliberate switch analyses again
      (f.every === undefined || f.every === focusEveryMs());
    // A clip received on Bola where this phone cannot show Bola: opens on Jogadores instead (it is analysed if it did not
    // come with the clip).
    const here = receivedFramingHere(e.framing, { received, ball: ballAvailable(), players: isFocusSupported() });
    if (here !== undefined) return { focus: false, ball: false, toPlayers: true, framing: here };
    const sport = ballSportIdOf(repo.getSession(c.sessionId));
    const b = c.ball;
    // tennis: Jogadores is framed from the ball too; Bola also needs the far band searched again
    const tennisP = !received && tennisPlayers(e.framing, sport) && ballAvailable();
    const ballDone =
      (received && receivedBallOf(c) !== undefined) ||
      (b !== undefined &&
        sport !== undefined &&
        ballForCut(b, c.trim, sport) &&
        ballRulesCurrent(b) &&
        (b.status === 'ready' || b.status === 'unsuitable') &&
        !(sport === 'tenis' && e.framing === 'ball' && b.farBand === false));
    return {
      focus: e.framing === 'focus' && !tennisP && !focusDone,
      ball: (e.framing === 'ball' || tennisP) && !ballDone,
      toPlayers: false,
      framing: undefined as 'focus' | 'none' | undefined,
    };
  });
  /** Cleared by the player's own pick (pickFraming): from then on the queues may run for this clip. */
  const blockedAuto = useRef(staleAtOpen);
  useEffect(() => {
    if (staleAtOpen.framing !== undefined) setEdit({ framing: staleAtOpen.framing });
    else if (staleAtOpen.focus || staleAtOpen.ball) setEdit({ framing: 'none' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the clip opens
  }, []);
  const soundOff = edit.muted;
  const floor = clip?.contentStartMs ?? 0;
  // The track covers only what the clip was first saved with, so the cut can be shortened but never reach moments
  // that already belong to the previous clip.
  const win = clip ? clipWindow(clip, floor) : { startMs: 0, endMs: 0 };
  // Bumped to start the zoomed video over from the saved zoom (reset, turn, Modo Foco back on, mode switch).
  const [zoomKey, setZoomKey] = useState(0);
  // Watch (clean, Salvar/Enviar) or edit (tool bar, Cancelar/Concluir); edit keeps what Cancelar puts back.
  const [mode, setMode] = useState<'watch' | 'edit'>('watch');

  const snapshot = useRef<EditSnapshot | undefined>(undefined);
  // One report per tool per clip: flipping between tabs is browsing, not using.
  const reportedTools = useRef(new Set<string>());
  const [openTool, setOpenTool] = useState<ToolId>(lastTool);
  // What a tap on the Som switch did, over the video for a moment: its icon has no words (2026-11-26).
  const [soundNotice, setSoundNotice] = useState<{ key: MessageKey; n: number } | undefined>(undefined);
  useEffect(() => {
    if (soundNotice === undefined) return;
    const hide = setTimeout(() => setSoundNotice(undefined), SOUND_NOTICE_MS);
    return () => clearTimeout(hide);
  }, [soundNotice]);
  // A finger held on the video in watch mode: 2x while it stays down.
  const [fast, setFast] = useState(false);
  // The clip plays with the sound its edit gives it: watching has no mute of its own (2026-11-26).
  const silent = soundOff;
  // Watch mode: a tap on the video hides the controls, the next brings them back (2026-11-20, like Photos).
  const [chrome, setChromeState] = useState(() => chromeShown);
  const window = useWindowDimensions();
  const [name, setName] = useState(() => clip?.name ?? '');
  // A name typed and left without Enter (back, swipe, next clip) is kept as well: saved when the screen goes.
  const typedName = useRef(name);
  useEffect(() => {
    typedName.current = name;
  }, [name]);
  useEffect(
    () => () => {
      const saved = repo.getClip(id);
      if (saved && typedName.current.trim() !== (saved.name ?? '')) repo.renameClip(id, typedName.current);
    },
    [id],
  );
  const [playing, setPlayingState] = useState(true);
  const scrubbing = useRef(false);
  const wantsPlay = useRef(true);
  const [scrubMs, setScrubMs] = useState<number>();

  // Known already when this clip was next door to the one just swiped from: it opens at its own shape.
  const [videoSize, setVideoSize] = useState(() => (clip ? knownShape(clip.path) : undefined) || { width: 1920, height: 1080 });
  // Exports wait for the real shape: a portrait clip exported with the landscape default gets wrong bands.
  const [sizeKnown, setSizeKnown] = useState(() => clip !== undefined && knownShape(clip.path) !== undefined);
  const [busy, setBusy] = useState(false);
  // What is being made right now, so the screen can say what for and for how long.
  const [job, setJob] = useState<ExportJob>();
  // Like the Photos app: the video leaves to one side while the next one comes in from the other; the controls stay.
  const [slide] = useState(() => new Animated.Value(enterFrom * window.width));
  useEffect(() => {
    if (enterFrom === 0) return;
    enterFrom = 0;
    Animated.timing(slide, {
      toValue: 0,
      duration: SLIDE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [slide]);
  // This clip's still over the video until the first frame is drawn: the same still that just slid in as the neighbour.
  const [posterAt] = useState(() => (clip ? clip.trim.startMs : 0));
  const poster = useClipThumbnail(clip ? clip.path : '', posterAt, clip !== undefined && clip.remote !== undefined);
  const [framed, setFramed] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first frame is up
  useEffect(() => (framed ? onShown() : undefined), [framed]);
  useEffect(() => {
    const timer = setTimeout(() => setFramed(true), POSTER_MAX_MS);
    return () => clearTimeout(timer);
  }, []);
  // A key, not a text: it is shown in whatever language is current.
  const [notice, setNotice] = useState<MessageKey>();
  // The "saved" confirmation stays long enough to be read.
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), SAVED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [saved]);
  const exporting = useRef(false);
  // Salvar/Enviar's export (2026-11-23): its progress fills the card's ring, and Cancelar stops it at once.
  const tracker = useRef<ExportTracker | undefined>(undefined);
  const cancelled = useRef(false);
  useEffect(() => {
    const made = createExportTracker();
    tracker.current = made;
    const off = made.subscribe(() => {
      // An export that just ended drops out of the sum: the card moves on to "Salvando…" instead of going back to 0%.
      if (!made.known() || made.running() === 0) return;
      const progress = made.runningProgress();
      setJob((j) => (j !== undefined && j.stage === 'preparing' ? { ...j, progress } : j));
    });
    return () => {
      off();
      // Leaving mid-export: the phone stops making a video nobody will get.
      made.cancelAll();
      made.dispose();
      tracker.current = undefined;
    };
  }, []);
  const captureRefView = useRef<ComponentRef<typeof View>>(null);

  // The shape after the player's own turn; the clip's own rotation is already in the thumbnail's shape.
  const shape = turnedSize(videoSize, edit.rotation);
  // A landscape clip is exported (and previewed) in a landscape frame; a vertical one in a vertical frame.
  const landscape = shape.width > shape.height;

  // Modo Foco: the framing of the clip's shape, once its analysis is ready and the shape is known.
  const focusSupported = isFocusSupported();
  const focusState = clip && clip.focus ? clip.focus : undefined;
  // Jogadores' percent while it analyses (Android only; iOS keeps the spinner).
  const focusPercent = useSyncExternalStore(focusProgress.subscribe, () => focusProgress.percent(clip ? clip.path : undefined));
  const focusFile = focusState && focusState.status === 'ready' ? focusState.file : undefined;
  const focusAspect = landscape ? 'landscape' : 'portrait';
  const track = useMemo(
    () => (focusFile && sizeKnown ? readFocusFile(focusFile, focusAspect) : undefined),
    [focusFile, focusAspect, sizeKnown],
  );
  const handZoom = edit.zoom !== undefined && edit.zoom.scale > 1;
  // Modo Foco works in the app for every plan, to be tried and wanted; a free export leaves without it (see the notice in `run`).
  // (tennis' Jogadores is framed from the ball: `tennisP` below)
  const focusOn = track !== undefined && edit.focus && edit.rotation === 0 && !handZoom;

  // Seguir a Bola (spec 2026-11-09): the 9:16 framing of the current cut, once its analysis is ready. Until then the
  // preview keeps Modo Foco's framing (A3: the video keeps playing the current picture) and the chip shows the progress.
  // Spec 2026-11-11: the recording's sport (undefined = not known: nothing marked) and the one Seguir a Bola analyses it
  // as (its model and rules; undefined = no Bola card).
  const [, setSportTick] = useState(0);
  const recSport = recordingSportOf(session);
  // A received recording carries the sender's sport (2026-11-22); a link from before it, the sport of the Bola that came.
  const sessionBallSport = ballSportIdOf(session);
  const ballSport =
    sessionBallSport !== undefined ? sessionBallSport : receivedBall !== undefined ? receivedBall.sport || 'basquete' : undefined;
  // The framing before Bola was tapped: where the clip goes back to when Bola is cancelled or finds no ball.
  const beforeBall = useRef<'none' | 'focus'>('none');
  // Recorded upright (the video's own shape, not the player's turn): it already fills Bola's 9:16 frame, so Bola is not
  // offered (design-bola-vertical, 2026-11-27). Only once the shape is known: until then the default is landscape.
  const vertical = sizeKnown && videoSize.height > videoSize.width;
  // Bola only for a sport with a ball model: a clip stored on Bola whose recording's sport is not known (or has no model)
  // shows as the Original it is, nothing queued, until the player says the sport (spec 2026-11-11 decision 5). The same
  // for a clip recorded upright, received ones too.
  // Tennis (2026-11-30): Jogadores is the câmera de tênis, framed from the ball by the same analysis as Bola, 9:16 like
  // it; where Bola cannot run (a slow phone, a clip recorded upright, a received clip) Jogadores is today's.
  const tennisP =
    tennisPlayers(edit.framing, ballSport) && !vertical && receivedBall === undefined && ballAvailable();
  const ballChosen = (edit.framing === 'ball' || tennisP) && ballSport !== undefined && !vertical;
  // The sender's Bola while the cut stays inside it, else this phone's own analysis of the cut (tennis' Jogadores: its
  // own file from that analysis).
  const ballFile =
    receivedBall !== undefined && !tennisP
      ? receivedBall.file
      : clip && ballSport !== undefined && (edit.framing === 'ball' || tennisP)
        ? readyBallFile(clip)
        : undefined;
  const ballTrack = useMemo(
    () => (ballFile && sizeKnown ? readFocusFile(ballFile, 'portrait') : undefined),
    [ballFile, sizeKnown],
  );
  const ballOn = ballChosen && ballTrack !== undefined && edit.rotation === 0 && !handZoom;
  const focusActive = focusOn && !tennisP;
  const focusPreview =
    track !== undefined && edit.rotation === 0 && !handZoom && ((edit.focus && !tennisP) || (ballChosen && !ballOn));
  const ballProgress = useSyncExternalStore(ballQueue.subscribe, () => ballQueue.progress(id));
  const cutKey = clip ? `${clip.trim.startMs}:${clip.trim.endMs}` : '';
  // On, with the cut or the sport changed or never analysed: the queue analyses it (the frames already found are reused).
  useEffect(() => {
    // Not before the shape is known: a clip recorded upright never analyses Bola.
    // A received clip still in the cloud is analysed once its video is on the phone: the analysis reads the file.
    if (!ballChosen || !sizeKnown || leaving || blockedAuto.current.ball || receivedBall !== undefined || noVideo) return;
    ballQueue.request(id);
    // the framing too: tennis' Bola and Jogadores are both made by this analysis (Bola with the far band)
  }, [ballChosen, sizeKnown, cutKey, ballSport, id, leaving, receivedBall, edit.framing, noVideo]);
  // Test 47a: no ball in play on this cut and sport: back to the framing before the tap (spec 2026-11-11 decision 6),
  // the chip says so for a few seconds and the Bola card is dimmed.
  const unsuitable =
    clip && clip.ball && clip.ball.status === 'unsuitable' && ballSport && ballForCut(clip.ball, clip.trim, ballSport)
      ? clip.ball.reason || 'still'
      : undefined;
  const unsuitableKey = unsuitable !== undefined ? `${cutKey}:${ballSport || ''}` : undefined;
  // the cut and sport this screen just turned back to Modo Foco (the chip says so then, not on every visit)
  const turnedBack = useRef<string | undefined>(undefined);
  const [unsuitableSeen, setUnsuitableSeen] = useState<string>();
  useEffect(() => {
    if (!ballChosen || unsuitableKey === undefined) return;
    turnedBack.current = unsuitableKey;
    setEdit({ framing: beforeBall.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ballChosen, unsuitableKey]);
  useEffect(() => {
    if (unsuitableKey === undefined) return;
    const timer = setTimeout(() => setUnsuitableSeen(unsuitableKey), BALL_SPARSE_MS);
    return () => clearTimeout(timer);
  }, [unsuitableKey]);
  const unsuitableNote =
    unsuitableKey !== undefined && turnedBack.current === unsuitableKey && unsuitableSeen !== unsuitableKey;
  // "Bola pouco visível": once per cut, for a few seconds under the chip.
  const sparseKey =
    ballOn && clip && clip.ball && clip.ball.share !== undefined && clip.ball.share < BALL_SPARSE_SHARE ? cutKey : undefined;
  const [sparseDone, setSparseDone] = useState<string>();
  useEffect(() => {
    if (sparseKey === undefined) return;
    const timer = setTimeout(() => setSparseDone(sparseKey), BALL_SPARSE_MS);
    return () => clearTimeout(timer);
  }, [sparseKey]);
  const [ballIntro, setBallIntro] = useState(false);
  let ballChip: BallChipState | undefined;
  if (clip && ballChosen && edit.rotation === 0 && !handZoom) {
    if (ballOn) ballChip = { kind: 'ready', sparse: sparseKey !== undefined && sparseDone !== sparseKey };
    else if (clip.ball && clip.ball.status === 'failed' && ballForCut(clip.ball, clip.trim)) {
      ballChip = { kind: 'failed', hot: clip.ball.hot === true };
    } else ballChip = { kind: 'working', progress: ballProgress };
  }
  if (!ballChip && unsuitableNote && edit.rotation === 0 && !handZoom) {
    ballChip = { kind: 'unsuitable' };
  }
  // Spec 2026-11-11 (P1): "✓ Bola encontrada" for a moment when the ball was being tracked on screen and got ready.
  const lastBallKind = useRef<string | undefined>(undefined);
  const [ballFoundKey, setBallFoundKey] = useState<string>();
  const ballKind = ballChip ? ballChip.kind : undefined;
  useEffect(() => {
    const before = lastBallKind.current;
    lastBallKind.current = ballKind;
    if (before !== 'working' || ballKind !== 'ready') return;
    setBallFoundKey(cutKey);
    const timer = setTimeout(() => setBallFoundKey(undefined), FOUND_MS);
    return () => clearTimeout(timer);
  }, [ballKind, cutKey]);
  if (ballChip && ballChip.kind === 'ready' && ballFoundKey === cutKey && !tennisP) ballChip = { kind: 'found' };
  let focusChip: 'preparing' | 'on' | 'off' | undefined;
  if (edit.rotation === 0 && !tennisP) {
    if (track) focusChip = focusActive ? 'on' : 'off';
    else if (focusSupported && (!focusState || focusState.status === 'pending')) focusChip = 'preparing';
  }
  // Tennis' Jogadores comes from the ball analysis but reads as Jogadores: "Rastreando os jogadores", then
  // "Modo Foco: Jogadores" (only a failed analysis keeps the ball's chip, to try again).
  const tennisTracking = tennisP && ballChip !== undefined && ballChip.kind === 'working';
  if (tennisP && ballChip && ballChip.kind !== 'failed') {
    focusChip = ballChip.kind === 'working' ? 'preparing' : 'on';
    ballChip = undefined;
  }
  // "✓ Jogadores encontrados" for a moment when Jogadores was being tracked on screen and got ready.
  const lastFocusChip = useRef<string | undefined>(undefined);
  const [playersFound, setPlayersFound] = useState(false);
  const focusShown = edit.framing === 'focus' ? focusChip : undefined;
  useEffect(() => {
    const before = lastFocusChip.current;
    lastFocusChip.current = focusShown;
    if (before !== 'preparing' || focusShown !== 'on') return;
    setPlayersFound(true);
    const timer = setTimeout(() => setPlayersFound(false), FOUND_MS);
    return () => clearTimeout(timer);
  }, [focusShown]);
  // The analysis starts once the clip's shape is known: it takes the processor, and the thumbnail that measures the
  // video must not wait behind it (the frame would stay in its default landscape shape meanwhile).
  // TEMP(diag-remote): where the wait for the framing goes (screen open → shape known → framing on screen).
  const openedAt = useRef(Date.now());
  useEffect(() => {
    if (sizeKnown) diagShapeKnown(Date.now() - openedAt.current);
  }, [sizeKnown]);
  useEffect(() => {
    if (track) diagFramingShown(Date.now() - openedAt.current);
  }, [track]);
  // Only once the player picked Jogadores (2026-11-11): opening a clip analyses nothing by itself. A cut that leaves the
  // analysed part (the cut ± 2 s, lab test 56) asks again: only the new seconds are analysed.
  const playersChosen = edit.framing === 'focus';
  useEffect(() => {
    // tennis: the ball analysis frames Jogadores (and finds the people in the same pass)
    if (!sizeKnown || !playersChosen || tennisP || blockedAuto.current.focus || noVideo) return;
    const current = repo.getClip(id);
    if (current && focusSupported) focusQueue.ensure(current);
    // the recording's sport too: on Android a beach tennis clip is framed without the next court's people
  }, [id, focusSupported, sizeKnown, playersChosen, cutKey, recSport?.sport, tennisP, noVideo]);
  // Jogadores or Bola picked on a clip still in the cloud with no framing of the sender's for it: its video comes down
  // (not saved) so this phone can analyse it; the analysis starts once it is here (2026-12-01, Victor: Modo Foco stayed
  // "processando" forever on received clips).
  const wantsAnalysis = (playersChosen && !tennisP && focusSupported && track === undefined) || (ballChosen && receivedBall === undefined && ballTrack === undefined);
  useEffect(() => {
    if (!noVideo || !sizeKnown || leaving || !wantsAnalysis) return;
    receiveQueue.study(id);
  }, [noVideo, sizeKnown, leaving, wantsAnalysis, id]);
  // How far that video came down, shown where the analysis' progress goes (2026-12-01 diagnostic 44: 20 to 50 s of
  // "Rastreando…" with nothing moving looked stuck).
  const [copied, setCopied] = useState<number>();
  useEffect(() => {
    if (!noVideo || !wantsAnalysis) return;
    const timer = setInterval(() => setCopied(receiveQueue.copyPercent(id)), 500);
    return () => clearInterval(timer);
  }, [noVideo, wantsAnalysis, id]);
  const downloading = noVideo && wantsAnalysis ? (copied === undefined ? 0 : copied) : undefined;
  if (ballChip && ballChip.kind === 'working' && downloading !== undefined) ballChip = { ...ballChip, download: downloading };
  // TEMP(diag-sharing): what a received clip has to frame with, once its shape is known (2026-11-22: a clip sent on Bola
  // opened on Jogadores).
  useEffect(() => {
    if (!received || !clip || !sizeKnown) return;
    const ballNote = ballFile ? (ballTrack ? 'ok' : 'ilegivel') : clip.ball ? `nao cobre o corte (${clip.ball.status})` : 'nao veio';
    diag(`clipe recebido: modo ${edit.framing}, jogadores ${focusFile ? (track ? 'ok' : 'ilegivel') : 'nao veio'}, bola ${ballNote}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per clip, when its shape is known
  }, [id, received, sizeKnown]);
  // The introduction, once ever: the framing grows out of the whole video with a caption.
  const reduceMotion = useReduceMotion();
  const [introDue] = useState(() => !repo.getPrefs().focusIntroSeen);
  const [introOver, setIntroOver] = useState(false);
  const showIntro = introDue && !introOver && focusActive;
  useEffect(() => {
    if (!showIntro) return;
    repo.setPrefs({ focusIntroSeen: true });
    const timer = setTimeout(() => setIntroOver(true), FOCUS_INTRO_MS);
    return () => clearTimeout(timer);
  }, [showIntro]);
  const [readyAtOpen] = useState(() => {
    const opened = repo.getClip(id);
    return opened !== undefined && opened.focus !== undefined && opened.focus.status === 'ready';
  });
  const focusEnterMs = reduceMotion ? 0 : showIntro ? FOCUS_INTRO_EASE_MS : readyAtOpen ? 0 : FOCUS_READY_EASE_MS;

  // The export of this clip as it looks now: the same job the recording screen's batch makes, so they cannot differ.
  // The size picked for the last export, if this clip offers it (a swipe to a Full HD clip falls back to Full HD).
  const side: ShortSide = exportChoices(clip ? clip.shortSide : undefined).includes(exportSide) ? exportSide : 1080;
  const look = clip
    ? clipExportJob(clip, tier, videoSize, undefined, track !== undefined, side, ballTrack !== undefined)
    : undefined;
  // The export reads the job of the size just picked: it waits for the screen to redraw the overlay at that size.
  const lookRef = useRef(look);
  const sideWait = useRef<{ side: ShortSide; done: () => void } | null>(null);
  useEffect(() => {
    lookRef.current = look;
    const wait = sideWait.current;
    if (wait && wait.side === side) {
      sideWait.current = null;
      requestAnimationFrame(() => wait.done()); // the off-screen overlay is laid out at the new size first
    }
  });
  const options = look ? look.options : undefined;
  const frame = look ? look.frame : landscape ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
  const layout = look ? look.layout : frameLayout(shape, frame);
  // What the screen shows: the export's frame, or Seguir a Bola's vertical one (also on a free plan).
  const shown = look ? look.preview : { frame, layout };

  // Like the Photos app (2026-11-21): the clip grows out of its tile in the grid, and a drag down shrinks it back into
  // it. The grid stays under this screen (a transparent modal); `backdrop` is this screen's own dark ground.
  const [opensFromTile] = useState(() => willOpenFromTile(id));
  const [heroX] = useState(() => new Animated.Value(0));
  const [heroY] = useState(() => new Animated.Value(0));
  const [heroScale] = useState(() => new Animated.Value(1));
  const [downX] = useState(() => new Animated.Value(0));
  const [downY] = useState(() => new Animated.Value(0));
  const [backdrop] = useState(() => new Animated.Value(opensFromTile ? 0 : 1));
  const [stageAlpha] = useState(() => new Animated.Value(opensFromTile ? 0 : 1));
  // Growing, shrinking or dragged down: no neighbours beside the picture and no controls over it.
  const [flying, setFlying] = useState(opensFromTile);
  const lastDown = useRef({ dx: 0, dy: 0 });
  const motion = useMemo(
    () => ({
      translateX: Animated.add(Animated.add(slide, heroX), downX),
      translateY: Animated.add(heroY, downY),
      scale: Animated.multiply(
        heroScale,
        downY.interpolate({ inputRange: [0, window.height], outputRange: [1, DOWN_MIN_SCALE], extrapolate: 'clamp' }),
      ),
      backdrop: Animated.multiply(
        backdrop,
        // The grid shows at once, dimmed, and lights up as the finger goes down (like Photos).
        downY.interpolate({ inputRange: [0, 24, DOWN_FADE], outputRange: [1, 0.7, 0], extrapolate: 'clamp' }),
      ),
    }),
    [slide, heroX, heroY, heroScale, downX, downY, backdrop, window.height],
  );
  /** How to move and scale the stage so the video lies over `rect` (the tile), or undefined before the first layout. */
  const heroFor = (rect: TileRect) => {
    const box = previewBox(shown.frame, shown.layout, window);
    const v = box.video;
    if (v.width <= 0 || v.height <= 0) return undefined;
    const scale = Math.min(rect.width / v.width, rect.height / v.height);
    const cx = v.left + v.width / 2 - box.width / 2;
    const cy = v.top + v.height / 2 - box.height / 2;
    return {
      x: rect.x + rect.width / 2 - (window.width / 2 + scale * cx),
      y: rect.y + rect.height / 2 - (window.height / 2 + scale * cy),
      scale,
    };
  };
  const heroForRef = useRef(heroFor);
  useLayoutEffect(() => {
    heroForRef.current = heroFor;
  });
  useEffect(() => {
    if (!opensFromTile) return;
    takeOpening(id);
    let alive = true;
    void tileRect(id).then((rect) => {
      if (!alive) return;
      const target = rect ? heroForRef.current(rect) : undefined;
      heroX.setValue(target ? target.x : 0);
      heroY.setValue(target ? target.y : 0);
      heroScale.setValue(target ? target.scale : 0.92);
      stageAlpha.setValue(1);
      Animated.parallel([
        Animated.spring(heroX, { toValue: 0, ...HERO_SPRING }),
        Animated.spring(heroY, { toValue: 0, ...HERO_SPRING }),
        Animated.spring(heroScale, { toValue: 1, ...HERO_SPRING }),
        Animated.timing(backdrop, { toValue: 1, duration: HERO_MS, useNativeDriver: true }),
      ]).start();
      // The controls come in as the picture lands, not once the spring has fully settled (2026-11-21: they came late).
      setTimeout(() => {
        if (alive) setFlying(false);
      }, HERO_MS * 0.6);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the clip opens
  }, []);
  // The real aspect ratio (rotation applied) comes from the clip's thumbnail.
  const clipPath = clip?.path;
  const startMs = clip?.trim.startMs ?? 0;
  // A received clip still in the cloud has no file here yet: its shape is its still's (the sender's frame), on the phone.
  useEffect(() => {
    if (!clipPath) return;
    if (inCloud) {
      Image.getSize(`file://${thumbnailPath(clipPath)}`)
        .then(({ width, height }) => setVideoSize({ width, height }))
        .catch(() => {}) // keep the default shape
        .finally(() => setSizeKnown(true));
      return;
    }
    // Android reads the shape from the metadata at once: the thumbnail's decoder can wait behind a Modo Foco analysis.
    const quick = videoShape(clipPath);
    if (quick) {
      rememberShape(clipPath, quick);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the shape is read from the file once per clip (Android)
      setVideoSize(quick);
      setSizeKnown(true);
      return;
    }
    createThumbnail(clipPath, startMs)
      .then((path) => Image.getSize(`file://${path}`))
      .then(({ width, height }) => {
        rememberShape(clipPath, { width, height });
        setVideoSize({ width, height });
      })
      .catch(() => {}) // keep the default shape
      .finally(() => setSizeKnown(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the shape does not change with the cut
  }, [clipPath]);

  // Exports are temporary: Photos and Instagram keep their own copies.
  const mounted = useRef(true);
  useEffect(() => {
    // Exports stay for the whole app session (the recording screen's batch and this screen reuse them); the folder
    // is cleared when the app starts.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A received clip still in the cloud plays from there (2026-12-01), cached so a second look does not load it again.
  // Fixed when the screen opens: a clip saved while it plays keeps playing from where it is.
  const [source] = useState(() =>
    clip === undefined ? null : clip.remote !== undefined ? { uri: clip.remote.url, useCaching: true } : { uri: `file://${clip.path}` },
  );
  const streamed = useRef(clip !== undefined && clip.remote !== undefined ? Date.now() : undefined);
  const player = useVideoPlayer(source, (p) => {
    p.timeUpdateEventInterval = 0.1;
    p.currentTime = trim.startMs / 1000;
    p.play();
  });
  // Leaving the app stops the clip (iOS pauses the video anyway): it comes back paused, as it shows, so one tap on play
  // plays it (2026-11-21: it came back showing "playing" and took two taps).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'background' || !wantsPlay.current) return;
      wantsPlay.current = false;
      setPlayingState(false);
      setPlaying(player, false);
    });
    return () => sub.remove();
  }, [player]);
  // Swiped away: stand still (and quiet) on top until the next clip is on screen underneath.
  useEffect(() => {
    if (!leaving) return;
    wantsPlay.current = false;
    setPlaying(player, false);
  }, [leaving, player]);
  const focusFollow = useFocusFraming(player, track, focusPreview);
  const ballFollow = useFocusFraming(player, ballTrack, ballOn, 'height');
  const follow = ballOn ? ballFollow : focusFollow;
  // The one-time speed check of Seguir a Bola, when the editor first opens on this phone; and once per recording, whether
  // it looks like basketball (test 43).
  const sessionId = clip ? clip.sessionId : undefined;
  // A clip in the cloud keeps asking about its link while it is open: a link turned off takes it away at once
  // (2026-12-01, Victor: not saved, it must not play once the sender ends the sharing).
  useEffect(() => (inCloud && sessionId !== undefined ? receiveQueue.opened(sessionId) : undefined), [inCloud, sessionId]);
  // Playing from the cloud (2026-12-01): "Carregando" over the clip until its first frame and while it buffers, so a
  // slow connection does not look like a frozen video.
  const fromCloud = source !== null && source.uri.startsWith('http');
  const [buffering, setBuffering] = useState(fromCloud);
  const [streamFailed, setStreamFailed] = useState(false);
  useEffect(() => {
    if (!fromCloud) return;
    const sub = player.addListener('statusChange', ({ status }) => {
      setBuffering(status === 'loading');
      setStreamFailed(status === 'error');
      // It may not play because the link is over: ask now.
      if (status === 'error' && sessionId !== undefined) receiveQueue.check(sessionId);
    });
    return () => sub.remove();
  }, [player, fromCloud, sessionId]);
  /** Tapped after it failed: tries the clip's latest address again. */
  function retryStream() {
    const current = repo.getClip(id);
    if (current === undefined || current.remote === undefined) return;
    setStreamFailed(false);
    setBuffering(true);
    player.replace({ uri: current.remote.url, useCaching: true });
    player.play();
  }
  useEffect(() => {
    if (mode !== 'edit') return;
    probeBallOnce();
    const c = repo.getClip(id);
    if (sessionId && c && ballAvailable()) checkSportOnce(sessionId, c);
  }, [mode, id, sessionId]);

  // The first time a clip opens, find where its picture starts: a black start is not part of the video.
  const hasFloor = clip?.contentStartMs !== undefined;
  useEffect(() => {
    if (!clipPath || hasFloor || noVideo) return;
    let alive = true;
    findContentStart(clipPath)
      .catch(() => 0)
      .then((contentMs) => {
        if (!alive) return;
        const current = repo.getClip(id);
        if (!current) return;
        const floor = contentFloor(contentMs, current.durationMs);
        const own = clipWindow(current, floor);
        const raised = raiseToFloor(current.trim, own.startMs, own.endMs);
        if (raised === current.trim) return void repo.updateClip(id, { contentStartMs: floor });
        repo.updateClip(id, { contentStartMs: floor, trim: raised });
        setTrim(raised);
        seek(player, raised.startMs);
      });
    return () => {
      alive = false;
    };
  }, [clipPath, hasFloor, id, player, noVideo]);

  // Loop the cut; follow speed and sound live. Time updates come every 0.1 s, so the last one before the end of the file
  // can miss it: the player then stops at the end by itself, and its own "reached the end" restarts the cut.
  useEffect(() => {
    applyPlayback(player, edit.speed, silent);
    const sub = player.addListener('timeUpdate', ({ currentTime }) => {
      if (scrubbing.current) return;
      if (currentTime >= trim.endMs / 1000 - LOOP_EARLY_S || currentTime < trim.startMs / 1000 - 0.5) seek(player, trim.startMs);
    });
    const end = player.addListener('playToEnd', () => {
      seek(player, trim.startMs);
      setPlaying(player, wantsPlay.current);
    });
    return () => {
      sub.remove();
      end.remove();
    };
  }, [player, trim, edit.speed, silent]);

  // Android back while editing works as Cancelar, asking first when something changed (iOS has no back gesture here).
  useEffect(() => {
    if (mode !== 'edit') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      askCancelEdit();
      return true;
    });
    return () => sub.remove();
  });

  if (!clip || !session || !options) {
    return (
      <SafeAreaView style={styles.missingRoot}>
        <IconButton label={t('common.back')} onPress={leave}>
          <BackIcon />
        </IconButton>
        <Text style={styles.missing}>{t(wasInCloud ? 'clip.unavailable' : 'clip.missing')}</Text>
      </SafeAreaView>
    );
  }

  const at = siblings.findIndex((c) => c.id === id);
  const previous = at > 0 ? siblings[at - 1] : undefined;
  const next = at >= 0 ? siblings[at + 1] : undefined;

  /** Like Photos: the clip follows the finger; with nothing on that side it gives only a little. The first clip's right side is the way back. */
  function drag(dx: number) {
    const open = dx > 0 ? previous !== undefined || at === 0 : next !== undefined;
    slide.setValue(open ? dx : dx * RUBBER);
  }

  function settleBack() {
    Animated.spring(slide, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: 20 }).start();
  }

  /** The swipe was far or fast enough: left shows the next clip, right the previous one (or, on the first, the recording). */
  function goBy(step: 1 | -1) {
    const target = step === 1 ? next : previous;
    if (!target) {
      if (step === -1 && at === 0) leave();
      else settleBack();
      return;
    }
    Animated.timing(slide, {
      toValue: -step * window.width,
      duration: SLIDE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      // The neighbour's still is already in place: the new clip opens right there, without a second slide.
      enterFrom = 0;
      onSwitch();
      router.setParams({ id: target.id });
    });
  }

  function setEdit(patch: Partial<ReturnType<typeof readEdit>>) {
    repo.updateClip(id, { edit: storedEdit(applyEdit(edit, allowedEdit(patch, locks))) });
  }

  function commitZoom(z: { scale: number; cx: number; cy: number }) {
    // A pinch on the followed picture takes over: the hand zoom stays and Modo Foco turns off.
    if (ballOn) {
      // A pinch turns Seguir a Bola off: back to the whole video, in the clip's own frame.
      setEdit({ framing: 'none', zoom: undefined });
      setZoomKey((k) => k + 1);
      return;
    }
    if (focusActive) setEdit({ zoom: z.scale > 1 ? z : undefined, framing: 'none' });
    else setEdit({ zoom: z.scale > 1 ? z : undefined });
  }

  /**
   * Original, Jogadores or Bola, on the player's tap only (spec 2026-11-11 decision 4). Jogadores or Original stop
   * Seguir a Bola's analysis at once (what it found stays for later); Bola shows its first-use sheet first.
   */
  function pickFraming(framing: 'none' | 'focus' | 'ball') {
    blockedAuto.current = { focus: false, ball: false, toPlayers: false, framing: undefined }; // the player's own pick: analyses may run now
    if (framing === edit.framing) return;
    if (framing === 'ball') {
      if (ballSport === undefined || vertical) return;
      beforeBall.current = edit.framing === 'focus' ? 'focus' : 'none';
      if (!repo.getPrefs().ballIntroSeen) return setBallIntro(true);
      turnBallOn();
      return;
    }
    // (tennis' Bola to Jogadores: the same analysis makes both, it goes on)
    if (ballChosen && !(ballSport === 'tenis' && framing === 'focus')) ballQueue.cancel(id);
    if (framing === 'focus') trackEvent('focus_mode_used');
    setEdit({ framing, zoom: undefined });
    setZoomKey((k) => k + 1);
  }

  function turnBallOn() {
    setEdit({ framing: 'ball', zoom: undefined });
    setZoomKey((k) => k + 1);
  }

  /** The first-use sheet answered: "Não mostrar de novo" is kept; "Usar o tamanho atual" turns it on. */
  function answerBallIntro(go: boolean, hide: boolean) {
    setBallIntro(false);
    if (hide) repo.setPrefs({ ballIntroSeen: true });
    if (go) turnBallOn();
  }

  /** ✕ on the chip: Seguir a Bola off, back to the framing before it; the frames found so far stay for next time. */
  function cancelBall() {
    ballQueue.cancel(id);
    setEdit({ framing: tennisP ? 'none' : beforeBall.current });
    setZoomKey((k) => k + 1);
  }

  /** The player says the recording's sport; Bola goes off when the new sport has no ball model. */
  function chooseSport(sport: RecordingSportId) {
    if (!session) return;
    const before = session.ballSport;
    const base = before ? { ...before } : { v: 1 as const, verdict: 'allow' as const };
    delete base.inherited;
    repo.setBallSport(session.id, { ...base, v: 1, sport });
    if (ballChosen && !hasBallModel(sport)) {
      ballQueue.cancel(id);
      setEdit({ framing: tennisP ? 'focus' : 'none' });
      setZoomKey((k) => k + 1);
    } else if (tennisP && sport !== 'tenis') {
      // tennis' Jogadores becomes today's Jogadores
      ballQueue.cancel(id);
      setZoomKey((k) => k + 1);
    }
    setSportTick((k) => k + 1);
  }

  function enterEdit(tool?: ToolId) {
    const current = repo.getClip(id);
    if (!current) return;
    snapshot.current = beginEdit(current);
    const first = tool ? tool : lastTool();
    // Where Modo Foco cannot run there is no Foco tool to open.
    setOpenTool(first === 'focus' && !focusSupported ? 'speed' : first);
    setMode('edit');
    setZoomKey((k) => k + 1);
  }

  function leaveEdit() {
    snapshot.current = undefined;
    setMode('watch');
    setZoomKey((k) => k + 1);
  }

  /** Cancelar: the clip's cut and choices go back to what they were when edit mode opened. */
  function cancelEdit() {
    const before = snapshot.current;
    if (before) {
      repo.updateClip(id, restorePatch(before));
      setTrim(before.trim);
      seek(player, before.trim.startMs);
    }
    leaveEdit();
  }

  function toggleSound() {
    const tap = soundTap(edit, locks);
    if (tap.muted !== undefined) setEdit({ muted: tap.muted });
    setSoundNotice((prev) => ({ key: tap.notice, n: (prev?.n ?? 0) + 1 }));
    // Selected like a tab, with no panel under it.
    setOpenTool('sound');
    rememberTool('sound');
    if (reportedTools.current.has(`${id}:sound`)) return;
    reportedTools.current.add(`${id}:sound`);
    trackEvent('clip_edit_tool_used', { tool: 'sound' });
  }

  function pickTool(tool: ToolId) {
    setOpenTool(tool);
    rememberTool(tool);
    if (reportedTools.current.has(`${id}:${tool}`)) return;
    reportedTools.current.add(`${id}:${tool}`);
    trackEvent('clip_edit_tool_used', { tool });
  }

  /** The picture follows a finger dragging it down (watch mode), smaller and over less of the dark ground. */
  function dragDown(dx: number, dy: number) {
    if (!flying) setFlying(true);
    lastDown.current = { dx, dy };
    downX.setValue(dx);
    downY.setValue(Math.max(0, dy));
  }

  /** Let go: far or fast enough, the clip goes back into its tile and the screen closes; else it settles back. */
  function endDown(close: boolean) {
    if (!close) {
      Animated.parallel([
        Animated.spring(downX, { toValue: 0, ...HERO_SPRING }),
        Animated.spring(downY, { toValue: 0, ...HERO_SPRING }),
      ]).start();
      setFlying(false);
      return;
    }
    // The drag becomes the starting point of the flight back.
    const { dx, dy } = lastDown.current;
    const scale = 1 - (1 - DOWN_MIN_SCALE) * Math.min(Math.max(dy, 0) / window.height, 1);
    heroX.setValue(dx);
    heroY.setValue(Math.max(0, dy));
    heroScale.setValue(scale);
    backdrop.setValue(1 - Math.min(Math.max(dy, 0) / DOWN_FADE, 1));
    downX.setValue(0);
    downY.setValue(0);
    void tileRect(id).then((rect) => {
      const target = rect ? heroFor(rect) : undefined;
      const flights = target
        ? [
            Animated.timing(heroX, { toValue: target.x, duration: HERO_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
            Animated.timing(heroY, { toValue: target.y, duration: HERO_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
            Animated.timing(heroScale, { toValue: target.scale, duration: HERO_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
          ]
        : [
            // No tile to go to (another clip of the recording, scrolled away): it drops and fades.
            Animated.timing(heroY, { toValue: window.height * 0.6, duration: HERO_MS, useNativeDriver: true }),
            Animated.timing(stageAlpha, { toValue: 0, duration: HERO_MS, useNativeDriver: true }),
          ];
      Animated.parallel([...flights, Animated.timing(backdrop, { toValue: 0, duration: HERO_MS, useNativeDriver: true })]).start(
        () => leave(),
      );
    });
  }

  function toggleChrome() {
    // Typing the clip's name: a tap on the video only puts the keyboard away (2026-11-21: the name kept the focus and
    // the keyboard covered the buttons).
    if (Keyboard.isVisible()) {
      Keyboard.dismiss();
      return;
    }
    chromeShown = !chrome;
    setChromeState(chromeShown);
  }

  /** A tap on another clip in the strip: it opens in place, this one kept on top until its first frame is up. */
  function jumpTo(target: { id: string }) {
    if (target.id === id) return;
    enterFrom = 0;
    onSwitch();
    router.setParams({ id: target.id });
  }

  /** Watch mode, like Reels: 2x (silent) while a finger is held on the video; the clip's own speed after. */
  function holdFast(down: boolean) {
    setFast(down);
    if (down) applyPlayback(player, 2, true);
    else applyPlayback(player, edit.speed, silent);
  }

  function quietFor(ms: number | undefined) {
    if (quietTimer.current !== null) clearTimeout(quietTimer.current);
    quietTimer.current = null;
    setQuiet(true);
    if (ms !== undefined) quietTimer.current = setTimeout(() => setQuiet(false), ms);
  }

  /** Back to the recording. A received clip first takes its capture message away, then leaves on the next frame. */
  function leave() {
    if (!received) {
      router.back();
      return;
    }
    quietFor(undefined);
    requestAnimationFrame(() => router.back());
  }

  /** A screen recording of a received clip: the clip stops (the recording would carry its sound) until it ends. */
  function pauseForCapture(capturing: boolean) {
    if (capturing) {
      wantsPlay.current = false;
      setPlayingState(false);
      setPlaying(player, false);
    }
  }

  function togglePlay() {
    wantsPlay.current = !wantsPlay.current;
    setPlayingState(wantsPlay.current);
    setPlaying(player, wantsPlay.current);
  }

  /** While a handle is dragged the preview shows what that edge will cut; letting go plays the new cut again. */
  function scrub(next: { startMs: number; endMs: number }, moved: 'start' | 'end') {
    setTrim(next);
    scrubTo(moved === 'start' ? next.startMs : Math.max(next.startMs, next.endMs - 500));
  }

  /** The cursor (or a handle) is on `ms`: hold playback there while the finger is down. */
  function scrubTo(ms: number) {
    if (!scrubbing.current) {
      scrubbing.current = true;
      player.pause();
    }
    setScrubMs(ms);
    seek(player, ms);
    if (follow) follow.sync(ms);
  }

  function endScrub() {
    scrubbing.current = false;
    setScrubMs(undefined);
    setPlaying(player, wantsPlay.current);
  }

  function commitTrim(next: { startMs: number; endMs: number }) {
    scrubbing.current = false;
    setScrubMs(undefined);
    repo.updateClip(id, { trim: next });
    seek(player, next.startMs);
    if (follow) follow.sync(next.startMs);
    setPlaying(player, wantsPlay.current);
  }

  const saveName = () => {
    if (clip && name.trim() !== (clip.name ?? '')) repo.renameClip(id, name);
  };

  function confirmDelete() {
    Alert.alert(t('clip.deleteConfirm'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('clip.delete'),
        style: 'destructive',
        onPress: () => {
          const after = next ?? previous;
          removeFile(clip!.path);
          repo.deleteClip(id);
          if (after) {
            enterFrom = next ? 1 : -1;
            router.setParams({ id: after.id });
          }
          else leave();
        },
      },
    ]);
  }

  /** Shows (and lays out) the export at `next` before it is captured; at once when it already is. */
  function showSide(next: ShortSide): Promise<void> {
    if (next === side) return Promise.resolve();
    return new Promise((done) => {
      sideWait.current = { side: next, done };
      setExportSide(next);
    });
  }

  /** One export per look (cut, edits, frame, size), reused by both buttons. */
  async function ensureExport(): Promise<string> {
    const job = lookRef.current;
    const key = job ? job.key : '';
    const cached = cachedExport(key);
    if (cached) return cached;
    const t0 = Date.now();
    const overlayPngPath = await captureOverlay(captureRefView);
    const t1 = Date.now();
    const options = { clipPath: clip!.path, ...job!.options, overlayPngPath, background: colors.ground };
    const running = tracker.current;
    const result = await (running !== undefined ? running.exportClip(options) : exportClip(options));
    const o = job!.options;
    diagExport({ frameMs: t1 - t0, renderMs: Date.now() - t1, lengthMs: o.endMs - o.startMs, width: o.width, height: o.height, side, focus: !!o.focus, speed: o.speed, muted: !!o.muted });
    removeQuietly(overlayPngPath);
    // Kept even when the screen closed meanwhile: the next Salvar/Enviar of this look (here or in a batch) uses it.
    rememberExport(key, result.path);
    if (!mounted.current) throw new Error('closed');
    return result.path;
  }

  async function run(kind: ExportJob['kind'], action: (path: string) => Promise<void>) {
    if (exporting.current || !sizeKnown) return;
    // A received recording without Pro leaves only with a courtesy (spent once, on its first Save or Send).
    if (access === 'locked') {
      const go = await courtesyGate.ask(clip!.sessionId);
      if (!go || exporting.current) return;
    }
    // The free-plan notice says what the video loses: nothing while the field test unlocks it all (accessPlan).
    const free = access === undefined && accessPlan(plan) === 'free';
    if (free) {
      const go = await freeGate.ask(
        clip!.sessionId,
        { focus: focusActive || ballOn, sound: !edit.muted && edit.speed === 1 },
        kind === 'share' ? 'share' : 'save',
        { preview: { path: clip!.path, atMs: posterAt } },
      );
      if (!go || exporting.current) return;
    }
    // Only a paid export picks a size: a free one is always HD, a courtesy always Full HD.
    const choices = exportChoices(clip!.shortSide);
    if (!free && tier !== 'courtesy' && choices.length > 1 && look) {
      const picked = await qualityGate.ask({
        choices,
        landscape: look.frame.width > look.frame.height,
        durationMs: (look.options.endMs - look.options.startMs) / look.options.speed,
        sound: !look.options.muted,
      });
      if (picked === null || exporting.current) return;
      await showSide(picked);
    }
    exporting.current = true;
    cancelled.current = false;
    if (tracker.current !== undefined) tracker.current.reset();
    // The render and the gallery write get the phone to themselves: Modo Foco analyses of other clips (they start again
    // afterwards) made a 30 s save take over a minute and froze the playback (2026-11-10 field log).
    focusQueue.setHold('all');
    saveName(); // a name typed without closing the keyboard still counts
    setBusy(true);
    setNotice(undefined);
    setJob({ kind, stage: 'preparing' });
    try {
      // A received clip still in the cloud comes down first (2026-12-01): it then stays in the recording after the link.
      const current = repo.getClip(id);
      if (current !== undefined && current.remote !== undefined && !(await saveReceivedClip(id))) {
        throw new Error('received clip did not come down');
      }
      if (cancelled.current) return;
      const path = await ensureExport();
      if (cancelled.current) return;
      setJob({ kind, stage: 'delivering' });
      if (kind === 'share') {
        setTimeout(() => setJob((j) => (j && j.kind === 'share' ? undefined : j)), SHARE_HANDOFF_MS);
      }
      await action(path);
    } catch (error) {
      // Cancelar is the player's choice, not a failure: the card just closes.
      if (cancelled.current || isCancelled(error)) return;
      // A screen closed mid-export is the player leaving, not a failure.
      if (!(error instanceof Error && error.message === 'closed')) {
        trackEvent('export_failed', { reason: 'prepare_failed' });
        reportError('export', error);
      }
      setNotice('clip.prepareFailed');
    } finally {
      focusQueue.setHold(focusHold(false));
      exporting.current = false;
      setBusy(false);
      setJob(undefined);
    }
  }

  /** Cancelar on the card: the export stops at once and leaves no file. */
  function cancelExportJob() {
    cancelled.current = true;
    setJob((j) => (j !== undefined && j.stage === 'preparing' ? { ...j, cancelling: true } : j));
    if (tracker.current !== undefined) tracker.current.cancelAll();
  }

  /** The export reached the player (the gallery or the share sheet): one report of its size and where it went. */
  function reportDelivered(destination: 'photos' | 'share_sheet') {
    trackEvent('export_completed', { quality: `${tier === 'courtesy' ? 1080 : side}p`, plan: exportPlanOf(plan, repo.getSession(id)) });
    trackEvent('clip_shared', { destination });
    sessionSummary.note('export');
  }

  const save = () =>
    run('save', async (path) => {
      const granted = await askPhotos();
      if (!granted) return setNotice('clip.noPhotos');
      const g0 = Date.now();
      await Asset.create(`file://${path}`);
      diag(`clipe galeria: gravado em ${Date.now() - g0} ms`);
      reportDelivered('photos');
      repo.updateClip(id, { savedAt: Date.now() });
      setSaved(true);
    });

  const share = () => run('share', async (path) => {
      // Named after the clip's label when it has one ("toco do marcao.mp4").
      const current = repo.getClip(id);
      const [named] = await labelledPaths([{ path, label: current ? current.name : undefined }]);
      if (received) quietFor(undefined);
      try {
        await shareAsync(`file://${named}`, { mimeType: 'video/mp4', UTI: 'public.mpeg-4' });
      } finally {
        if (received) quietFor(SHEET_SETTLE_MS);
      }
      reportDelivered('share_sheet');
      repo.updateClip(id, { sharedAt: Date.now() });
    });

  /** Back while editing: nothing changed leaves at once; changes ask before they are thrown away. */
  function askCancelEdit() {
    const current = repo.getClip(id);
    const before = snapshot.current;
    if (!current || !before || !hasChanges(before, current)) return cancelEdit();
    Alert.alert(t('clip.discardTitle'), undefined, [
      { text: t('clip.keepEditing'), style: 'cancel' },
      { text: t('clip.discard'), style: 'destructive', onPress: cancelEdit },
    ]);
  }

  const pr = PixelRatio.get();
  const busyActions = busy || !sizeKnown;
  const editing = mode === 'edit';

  let focusUi: FocusUi = 'unavailable';
  if (tennisP && edit.rotation === 0 && !handZoom) focusUi = ballOn ? 'on' : 'preparing';
  else if (focusChip === 'on' || focusChip === 'off' || focusChip === 'preparing') focusUi = focusChip;
  // A ready framing is read once the video's shape is known: until then it is still on its way, not impossible.
  else if (focusFile && !sizeKnown && edit.rotation === 0) focusUi = 'preparing';
  // A received clip whose framing came with it shows the Foco tool even where this phone cannot analyse.
  const framingSent = received && (focusFile !== undefined || ballFile !== undefined);
  const tools = focusSupported || framingSent ? EDIT_TOOLS : EDIT_TOOLS.filter((t) => t.id !== 'focus');
  // Spec 2026-11-11 (P1): while Bola is still being tracked, Salvar and Enviar wait (with a note). Jogadores does not
  // hold them: it is ready in seconds, and older clips have it on by default.
  const tracking = (ballChip !== undefined && ballChip.kind === 'working') || tennisTracking;
  let ballUi: BallUi = 'hidden';
  if (receivedBall !== undefined || (ballAvailable() && ballSport !== undefined)) {
    if (vertical) ballUi = 'vertical';
    else if (tennisP) ballUi = 'off';
    else if (ballChosen) ballUi = ballOn ? 'on' : 'analysing';
    else ballUi = unsuitable !== undefined ? 'unsuitable' : 'off';
  }
  // The percent only once frames are being analysed; waiting for the phone to cool down is said as such.
  const ballWorks = ballUi === 'analysing' || (tennisP && !ballOn);
  const ballCooling = ballWorks && ballProgress !== undefined && ballProgress.state === 'cooling';
  const ballPercent =
    ballWorks && ballProgress && ballProgress.state === 'running' && ballProgress.total > 0 && ballProgress.done > 0
      ? ballEstimate(ballProgress, Date.now()).percent
      : undefined;
  const ctx: ToolContext = {
    edit,
    // Watching a received recording is free on every plan, with every tool (sharing §2.7): nothing shows a lock.
    plan: access !== undefined ? 'paid' : plan,
    unlock: () => void (clip && unlockRecording(clip.sessionId, t)),
    setEdit,
    focus: focusUi,
    focusPercent: focusUi === 'preparing' ? (downloading !== undefined ? downloading : tennisP ? ballPercent : focusPercent) : undefined,
    ball: ballUi,
    ballPercent: downloading !== undefined ? downloading : ballPercent,
    ballCooling: downloading === undefined && ballCooling,
    ballReason: unsuitable,
    sport: recSport !== undefined ? recSport.sport : undefined,
    sportHow: recSport !== undefined ? recSport.how : undefined,
    askSport: sportAskShows(session, id),
    sportAsked: () => {
      const now = clip ? repo.getSession(clip.sessionId) : undefined;
      if (!now || !now.ballSport || now.ballSport.askedOn !== undefined) return;
      repo.setBallSport(now.id, { ...now.ballSport, askedOn: id });
    },
    pickFraming,
    stopFraming: () => {
      if (ballChosen) cancelBall();
      else if (edit.framing === 'focus') pickFraming('none');
    },
    locks,
    chooseSport,
    resetZoom: () => {
      setEdit({ zoom: undefined });
      setZoomKey((k) => k + 1);
    },
    turn: () => {
      // A zoom window means something else after a turn, so start from the whole picture again.
      setEdit({ rotation: nextRotation(edit.rotation), zoom: undefined });
      setZoomKey((k) => k + 1);
    },
  };
  // Som is a switch with no panel: selected after a tap, with nothing under it.
  const tool = (tools.find((t) => t.id === openTool) as EditTool | undefined) || tools[0];

  /** The export's frame as large as `area` allows, the video in it, the app mark over it. */
  function renderStage(area: { width: number; height: number }) {
    // The same reckoning as the neighbours' stills, so that a swipe lands on the picture that slid in.
    const { height: previewHeight, scale, video: videoBox } = previewBox(shown.frame, shown.layout, area);
    return (
      <Animated.View
        testID="clip-stage"
        style={[
          styles.stage,
          {
            opacity: stageAlpha,
            transform: [{ translateX: motion.translateX }, { translateY: motion.translateY }, { scale: motion.scale }],
          },
        ]}>
        {/* What a drag uncovers on each side: the neighbouring clips' stills, or the way back on the first clip. */}
        {!editing && !flying ? (
          <>
            <View pointerEvents="none" style={[styles.neighbour, { left: -area.width, width: area.width }]}>
              {previous ? <NeighbourStage clip={previous} tier={tier} area={area} /> : at === 0 ? <Text style={styles.backHint}>{t('clip.backToRecording')}</Text> : null}
            </View>
            <View pointerEvents="none" style={[styles.neighbour, { left: area.width, width: area.width }]}>
              {next ? <NeighbourStage clip={next} tier={tier} area={area} /> : null}
            </View>
          </>
        ) : null}
        {/* Watching, the empty sides of a landscape clip (the black above and below it) swipe, tap and hold like the
            picture (2026-11-21: only the picture itself changed clips). */}
        {!editing ? (
          <StageGestures
            width={area.width}
            height={area.height}
            onTap={toggleChrome}
            onSwipe={goBy}
            onDrag={drag}
            onDragCancel={settleBack}
            onDown={dragDown}
            onDownEnd={endDown}
            onHold={holdFast}
          />
        ) : null}
        <View style={[styles.preview, { width: shown.frame.width * scale, height: previewHeight }]}>
          <CaptureGuard active={received} onCapturing={pauseForCapture} quiet={quiet}>
            <ZoomableVideo
              key={zoomKey}
              player={player}
              area={{ width: shown.frame.width * scale, height: previewHeight }}
              box={videoBox}
              zoom={edit.zoom}
              rotation={edit.rotation}
              onCommit={editing ? commitZoom : () => {}}
              onTap={editing ? togglePlay : toggleChrome}
              onSwipe={editing ? undefined : goBy}
              onDrag={editing ? undefined : drag}
              onDragCancel={editing ? undefined : settleBack}
              onDown={editing ? undefined : dragDown}
              onDownEnd={editing ? undefined : endDown}
              poster={framed ? undefined : poster}
              onFirstFrame={() => {
                setFramed(true);
                setBuffering(false);
                const tapped = streamed.current;
                if (tapped === undefined) return;
                streamed.current = undefined;
                const wait = Date.now() - tapped;
                trackEvent('share_clip_streamed', { wait: wait < 1000 ? '<1s' : wait < 3000 ? '1-3s' : wait <= 6000 ? '3-6s' : '>6s' });
              }}
              follow={follow}
              content={ballOn ? ballContent(shape, videoBox) : undefined}
              enterMs={focusEnterMs}
              pinch={editing}
              onHold={editing ? undefined : holdFast}
            />
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <ShareOverlay frame={shown.frame} layout={shown.layout} scale={scale} watermark={options ? options.watermark : true} />
            </View>
          </CaptureGuard>
          {editing && ballChip && ballChip.kind === 'failed' ? (
            <BallChip state={ballChip} onCancel={cancelBall} onRetry={() => ballQueue.request(id)} />
          ) : null}
          {fromCloud && streamFailed ? (
            <View style={styles.pausedBadge}>
              <Pressable accessibilityRole="button" onPress={retryStream} style={styles.loadingPill}>
                <Text style={styles.loadingText}>{t('clip.streamFailed')}</Text>
              </Pressable>
            </View>
          ) : fromCloud && buffering ? (
            <View pointerEvents="none" style={styles.pausedBadge}>
              <View accessible accessibilityLabel={t('clip.loading')} style={styles.loadingPill}>
                <ActivityIndicator testID="clip-loading" size="small" color={colors.text} />
                <Text style={styles.loadingText}>{t('clip.loading')}</Text>
              </View>
            </View>
          ) : !playing ? (
            // The disc plays again on a tap (2026-11-20); the player's own button is the one VoiceOver reads.
            <View pointerEvents="box-none" style={styles.pausedBadge}>
              <Pressable testID="paused-play" accessible={false} onPress={togglePlay} hitSlop={12} style={styles.pausedDisc}>
                <PlayIcon color={colors.text} size={36} />
              </Pressable>
            </View>
          ) : null}
        </View>
      </Animated.View>
    );
  }

  return (
    <View style={styles.root}>
      {/* This screen's dark ground: it fades while the clip is dragged down, showing the grid underneath. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ground, { opacity: motion.backdrop }]} />
      {editing ? (
        <ClipEdit
          renderStage={renderStage}
          onCancel={cancelEdit}
          onDone={leaveEdit}
          panel={tool.Panel === undefined ? null : <tool.Panel ctx={ctx} />}
          notice={soundNotice === undefined ? undefined : t(soundNotice.key)}
          cut={
            <>
              <View style={styles.trimLabels}>
                <Text style={styles.small}>{`-${seconds(win.endMs - win.startMs)}`}</Text>
                <Text style={styles.cut}>{t('clip.cut', { time: seconds(outputMs(trim, edit.speed)) })}</Text>
                <Text style={styles.small}>{t('clip.trigger')}</Text>
              </View>
              <View style={styles.trimRow}>
                <IconButton label={playing ? 'Pausar' : 'Reproduzir'} onPress={togglePlay}>
                  {playing ? <PauseIcon /> : <PlayIcon />}
                </IconButton>
                <View style={styles.trimBar}>
                  <TrimBar
                    durationMs={win.endMs}
                    floorMs={win.startMs}
                    trim={trim}
                    maxMs={maxMs}
                    onChange={scrub}
                    onCommit={commitTrim}
                    onScrub={scrubTo}
                    onScrubEnd={endScrub}>
                    <Playhead
                      player={player}
                      durationMs={win.endMs}
                      floorMs={win.startMs}
                      trim={trim}
                      speed={edit.speed}
                      scrubMs={scrubMs}
                      onScrub={scrubTo}
                      onScrubEnd={endScrub}
                    />
                  </TrimBar>
                </View>
              </View>
            </>
          }
          toolBar={
            <ToolBar
              open={tool.id}
              focusOn={focusUi === 'on'}
              onOpen={pickTool}
              tools={tools}
              sound={{ on: soundOf(edit, locks), onToggle: toggleSound }}
            />
          }
        />
      ) : (
        <ClipWatch
          renderStage={renderStage}
          name={name}
          placeholder={t('clip.namePlaceholder', { number: ownNumber, time: timeOfDay(clip.createdAt, locale) })}
          onChangeName={setName}
          onSaveName={saveName}
          onBack={leave}
          onDelete={confirmDelete}
          focusTag={edit.framing !== 'focus' ? undefined : focusChip === 'on' ? (playersFound ? 'found' : 'on') : focusChip === 'preparing' ? 'preparing' : undefined}
          focusPercent={focusChip === 'preparing' ? (downloading !== undefined ? downloading : tennisP ? ballPercent : focusPercent) : undefined}
          focusDownloading={downloading !== undefined}
          ballTag={
            ballChip ? (
              <BallChip inline state={ballChip} onCancel={cancelBall} onRetry={() => ballQueue.request(id)} onPress={() => enterEdit('focus')} />
            ) : undefined
          }
          onFocusTag={() => enterEdit('focus')}
          notice={tracking || busy || !notice ? undefined : t(notice)}
          strip={<ClipStrip clips={siblings} currentId={id} onPick={jumpTo} />}
          chrome={chrome && !flying}
          progress={
            <WatchProgress
              player={player}
              trim={trim}
              speed={edit.speed}
              playing={playing}
              onTogglePlay={togglePlay}
              onSeek={scrubTo}
              onSeekEnd={endScrub}
            />
          }
          onEdit={() => enterEdit()}
          onSave={() => void save()}
          onShare={() => void share()}
          actionsDisabled={busyActions || tracking}
          saving={job !== undefined && job.kind === 'save'}
          sharing={job !== undefined && job.kind === 'share'}
          fast={fast}
          caption={showIntro ? t('clip.focusIntro') : undefined}
        />
      )}

      <SafeAreaView edges={['top']} pointerEvents="none" style={styles.volumeLayer}>
        <VolumeHud />
      </SafeAreaView>

      {freeGate.sheet}
      {courtesyGate.sheet}
      <BallIntroSheet
        visible={ballIntro}
        onCut={(hide) => answerBallIntro(false, hide)}
        onGo={(hide) => answerBallIntro(true, hide)}
        onClose={() => setBallIntro(false)}
      />
      {qualityGate.sheet}

      {/* Off-screen copy at exactly the export's pixel size, captured to PNG for the video overlay. */}
      <View pointerEvents="none" style={styles.offscreen}>
        <ShareOverlay ref={captureRefView} frame={frame} layout={layout} scale={1 / pr} watermark={options.watermark} />
      </View>

      {saved && !job ? (
        <Pressable accessibilityRole="alert" onPress={() => setSaved(false)} style={styles.savedWrap}>
          <View style={styles.savedCard}>
            <View style={styles.savedCheck}>
              <Text style={styles.savedCheckMark}>✓</Text>
            </View>
            <Text style={styles.savedText}>{t('clip.savedToPhotos')}</Text>
            <Text style={styles.savedHint}>{t('clip.savedHint')}</Text>
          </View>
        </Pressable>
      ) : null}
      {job ? <ExportProgress job={job} onCancel={job.stage === 'preparing' ? cancelExportJob : undefined} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Transparent: the recording's grid shows under a clip dragged down (the screen's ground is its own `ground` layer).
  layers: { flex: 1 },
  root: { flex: 1 },
  ground: { backgroundColor: colors.ground },
  neighbour: { position: 'absolute', top: 0, bottom: 0, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center' },
  backHint: { color: colors.muted, fontFamily: fonts.bodySemi, fontSize: 15 },
  missingRoot: { flex: 1, backgroundColor: colors.ground, paddingHorizontal: 16, gap: 12 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  preview: { overflow: 'hidden', backgroundColor: colors.ground },
  pausedBadge: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  loadingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: '80%',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: SCRIM,
  },
  loadingText: { flexShrink: 1, fontFamily: fonts.bodySemi, fontSize: 14, color: colors.text, textAlign: 'center' },
  pausedDisc: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: SCRIM,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 4,
  },
  offscreen: { position: 'absolute', left: -10000, top: 0 },
  volumeLayer: { position: 'absolute', top: 0, left: 0, right: 0 },
  savedWrap: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  savedCard: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 28,
    paddingVertical: 22,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.82)',
  },
  savedCheck: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  savedCheckMark: { fontFamily: fonts.bodyBold, fontSize: 24, color: colors.ground },
  savedText: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.text },
  savedHint: { fontFamily: fonts.body, fontSize: 13, color: colors.text, opacity: 0.8 },
  trimLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  trimRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trimBar: { flex: 1 },
  small: { fontFamily: fonts.body, fontSize: 12, color: colors.text, opacity: 0.8 },
  cut: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.text },
  missing: { fontFamily: fonts.body, fontSize: 15, color: colors.soft, textAlign: 'center', marginTop: 40 },
});
