import { scrubException } from '../scrub';

const exception = () => ({
  event: '$exception',
  uuid: 'u',
  properties: {
    $exception_message: 'failed /data/joao.mp4',
    $exception_steps: [{ message: 'typed secret' }],
    $exception_level: 'error',
    $app_version: '1.1.0',
    $exception_list: [
      {
        type: 'TypeError',
        value: 'joao@mail.com is not a function',
        mechanism: { handled: false, type: 'onerror', data: { x: 'joao' } },
        stacktrace: {
          type: 'raw',
          frames: [{ platform: 'hermes', filename: 'file:///data/user/0/joao/index.android.bundle', function: 'save', lineno: 1, colno: 42, in_app: true, chunk_id: 'c', vars: { a: 'joao' }, context_line: 'joao' }],
        },
      },
    ],
  },
});

test('keeps the type and the stack, drops every text that could carry something personal', () => {
  const out = scrubException(exception() as never) as any;
  expect(JSON.stringify(out)).not.toMatch(/joao|secret/);
  expect(out.properties.$exception_list).toEqual([
    {
      type: 'TypeError',
      value: 'TypeError',
      mechanism: { handled: false, type: 'onerror' },
      stacktrace: { type: 'raw', frames: [{ platform: 'hermes', filename: 'index.android.bundle', function: 'save', lineno: 1, colno: 42, in_app: true, chunk_id: 'c' }] },
    },
  ]);
  expect(out.properties.$app_version).toBe('1.1.0');
});

test('a type that is not a plain name becomes Error', () => {
  const e = exception();
  e.properties.$exception_list[0].type = 'joao said hi';
  expect((scrubException(e as never) as any).properties.$exception_list[0].type).toBe('Error');
});

test('other events pass untouched', () => {
  const e = { event: 'app_open', properties: { cold_start: true } };
  expect(scrubException(e as never)).toBe(e);
});

test('an exception it cannot read is dropped, never sent as it is', () => {
  expect(scrubException({ event: '$exception', properties: { $exception_list: 'joao' } } as never)).toBeNull();
  expect(scrubException(null)).toBeNull();
});
