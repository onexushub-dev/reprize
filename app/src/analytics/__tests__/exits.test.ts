import { crashExceptionList, exitEvent, reportExits } from '../exits';

const crash = { kind: 'crash' as const, at: 10, version: 6, process: 'main' as const, thread: 'replay-camera', parts: [{ type: 'a.CameraAccessException', frames: ['x.Capture$open$1.onOpened(Capture.kt:90)', 'java.lang.Thread.run(Native Method)'] }] };

test('a Kotlin crash becomes an exception PostHog groups by its stack', () => {
  const [e] = crashExceptionList(crash);
  expect(e).toMatchObject({ type: 'CameraAccessException', value: 'CameraAccessException', mechanism: { handled: false, type: 'android_crash' } });
  // Outermost frame first, as the other platforms send them.
  expect(e.stacktrace.frames).toEqual([
    { platform: 'java', module: 'java.lang.Thread', function: 'run', in_app: false },
    { platform: 'java', module: 'x.Capture$open$1', function: 'onOpened', filename: 'Capture.kt', lineno: 90, in_app: true },
  ]);
});

test('an exit is an event with closed values only', () => {
  expect(exitEvent({ kind: 'anr', at: 1, version: 19, process: 'other', parts: [] })).toEqual({ reason: 'anr', version: 19, process: 'other' });
});

const deps = (enabled: boolean, exits: any[]) => ({
  enabled: () => enabled, take: jest.fn(() => exits), exit: jest.fn(), exception: jest.fn(),
});

test('each exit is reported, and those with a stack as an exception too', () => {
  const d = deps(true, [crash, { kind: 'low_memory', at: 1, version: 6, process: 'main', parts: [] }]);
  reportExits(d);
  expect(d.exit).toHaveBeenCalledTimes(2);
  expect(d.exception).toHaveBeenCalledTimes(1);
});

test('opted out, what was kept is thrown away and nothing is sent', () => {
  const d = deps(false, [crash]);
  reportExits(d);
  expect(d.take).toHaveBeenCalled();
  expect(d.exit).not.toHaveBeenCalled();
  expect(d.exception).not.toHaveBeenCalled();
});

test('a native side that fails never reaches the app', () => {
  const d = deps(true, []);
  d.take.mockImplementation(() => { throw new Error('x'); });
  expect(() => reportExits(d)).not.toThrow();
});
