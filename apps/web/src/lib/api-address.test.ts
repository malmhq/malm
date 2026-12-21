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

test('loadApiAddress falls back to the same origin without a usable config', async () => {
  for (const response of [
    new Response('missing', { status: 404 }),
    new Response('not json'),
    Response.json({ apiAddress: '' }),
    new Error('offline'),
  ]) {
    serve(response);
    expect(await loadApiAddress()).toBe(sameOrigin);
  }
});
