type Event = { event: string; properties?: Record<string, unknown> };

const FRAME_KEYS = ['platform', 'module', 'function', 'lineno', 'colno', 'in_app', 'lang', 'chunk_id', 'map_id', 'instruction_addr', 'resolved'];
const NAME = /^[A-Za-z_$][\w$.]{0,80}$/;

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

function frame(raw: unknown): Record<string, unknown> {
  const f = record(raw);
  const out: Record<string, unknown> = {};
  for (const key of FRAME_KEYS) if (f[key] !== undefined) out[key] = f[key];
  // The file only: a path on the phone can hold names.
  if (typeof f.filename === 'string') out.filename = f.filename.split(/[\\/]/).pop();
  return out;
}

function exception(raw: unknown): Record<string, unknown> {
  const e = record(raw);
  const type = typeof e.type === 'string' && NAME.test(e.type) ? e.type : 'Error';
  const mechanism = record(e.mechanism);
  const frames = record(e.stacktrace).frames;
  return {
    type,
    value: type,
    mechanism: { handled: mechanism.handled === true, type: typeof mechanism.type === 'string' ? mechanism.type : 'generic' },
    ...(Array.isArray(frames) ? { stacktrace: { type: 'raw', frames: frames.map(frame) } } : {}),
  };
}

/**
 * The SDK's last step before anything is queued: an exception leaves with its type and stack, never its message. The
 * privacy policy says the app sends no error messages, file names or typed text, and messages can hold any of them.
 * One that cannot be read is dropped (null).
 */
export function scrubException<E extends Event>(event: E | null): E | null {
  if (event === null || event.event !== '$exception') return event;
  try {
    const { $exception_message, $exception_steps, $exception_list: list, ...rest } = record(event.properties);
    void $exception_message;
    void $exception_steps;
    if (!Array.isArray(list)) return null;
    return { ...event, properties: { ...rest, $exception_list: list.map(exception) } };
  } catch {
    return null;
  }
}
