/** The real SDK, with only the network replaced: what leaves the phone when something breaks. */
jest.unmock('posthog-react-native');
jest.mock('posthog-react-native', () => jest.requireActual('../../../node_modules/posthog-react-native'));

import { gunzipSync } from 'zlib';

import { createPostHogAdapter } from '../posthogAdapter';

test('an error leaves with its type and stack and none of its text', async () => {
  const sent: string[] = [];
  global.fetch = jest.fn(async (url: unknown, init?: { body?: unknown }) => {
    const body = init && init.body;
    if (body instanceof Blob) sent.push(gunzipSync(Buffer.from(await body.arrayBuffer())).toString());
    else if (body) sent.push(String(body));
    return { status: 200, ok: true, text: async () => '{}', json: async () => ({}), headers: { get: () => null } };
  }) as never;
  const adapter = createPostHogAdapter({ key: 'phc_test', host: 'https://us.i.posthog.com', installId: 'install-1' });
  adapter.exception!(new TypeError('joao@mail.com /data/secret.mp4'), { area: 'export', code: 'ENCODER_FAILED' });
  adapter.capture('$exception', { $exception_list: [{ type: 'ANR', value: 'joao', stacktrace: { type: 'raw', frames: [{ platform: 'java', module: 'a.B', function: 'c' }] } }], area: 'native' } as never);
  await adapter.flush();
  const all = sent.join('\n');
  expect(all).toContain('"$exception"');
  expect(all).toContain('TypeError');
  expect(all).toContain('ENCODER_FAILED');
  expect(all).toContain('a.B');
  expect(all).not.toMatch(/joao|secret/);
});
