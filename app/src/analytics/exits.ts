import type { AppExit } from '../../modules/replay-camera/src/ReplayCamera.types';
import type { AnalyticsEvents } from './events';

type Frame = { platform: 'java'; module: string; function: string; filename?: string; lineno?: number; in_app: boolean };

const SYSTEM = /^(android|androidx|java|javax|kotlin|kotlinx|dalvik|com\.android)\./;

/** `a.b.C$d.run(C.kt:90)` as a frame. */
function frame(line: string): Frame | undefined {
  const m = /^(?:[^/(]*\/\/?)?([\w$.<>-]+)\.([\w$<>-]+)\(([^:)]*)(?::(\d+))?\)$/.exec(line);
  if (m === null) return undefined;
  const [, module, fn, file, lineno] = m;
  const source = /^[\w$.-]+\.(kt|java)$/.test(file) ? { filename: file } : {};
  return { platform: 'java', module, function: fn, ...source, ...(lineno ? { lineno: Number(lineno) } : {}), in_app: !SYSTEM.test(module) };
}

/** A recorded exit as PostHog's exception list: its error tracking groups it by the stack, outermost frame first. */
export function crashExceptionList(exit: AppExit) {
  return exit.parts.map((part) => {
    const type = part.type.slice(part.type.lastIndexOf('.') + 1);
    return {
      type,
      value: type,
      mechanism: { handled: false, type: `android_${exit.kind}` },
      stacktrace: { type: 'raw' as const, frames: part.frames.map(frame).filter((f): f is Frame => f !== undefined).reverse() },
    };
  });
}

export function exitEvent(exit: AppExit): AnalyticsEvents['app_exit'] {
  return { reason: exit.kind, version: exit.version, process: exit.process };
}

export type ExitDeps = {
  enabled: () => boolean;
  take: () => AppExit[];
  exit: (event: AnalyticsEvents['app_exit']) => void;
  exception: (props: Record<string, unknown>) => void;
};

/** Sends why the app closed before this start. Taken even when opted out, so nothing waits on the phone to be sent later. */
export function reportExits(deps: ExitDeps): void {
  try {
    const exits = deps.take();
    if (!deps.enabled()) return;
    for (const exit of exits) {
      deps.exit(exitEvent(exit));
      if (exit.parts.length === 0) continue;
      deps.exception({
        $exception_list: crashExceptionList(exit),
        $exception_level: 'fatal',
        area: 'native',
        crash_version: exit.version,
        crash_process: exit.process,
        crash_at: exit.at,
        ...(exit.thread ? { crash_thread: exit.thread } : {}),
      });
    }
  } catch {
    // error reports must never reach the app
  }
}
