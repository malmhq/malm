import { afterEach, expect, test, vi } from 'vitest';

import { loadApiAddress } from '#/lib/api-address';

const sameOrigin = 'https://app.example.test';

const serve = (response: Response | Error) => {
  vi.stubGlobal('window', { location: { origin: sameOrigin } });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response))),
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
});

test('loadApiAddress returns the configured address', async () => {
  serve(Response.json({ apiAddress: 'https://api.example.test' }));
  expect(await loadApiAddress()).toBe('https://api.example.test');
});

test.each([
  ['a missing file', new Response('missing', { status: 404 })],
  ['invalid JSON', new Response('not json')],
  ['an empty address', Response.json({ apiAddress: '' })],
  ['a network error', new Error('offline')],
])('loadApiAddress falls back to the same origin on %s', async (_name, response) => {
  serve(response);
  expect(await loadApiAddress()).toBe(sameOrigin);
});
