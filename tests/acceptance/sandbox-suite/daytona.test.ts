import { afterEach, expect, test, vi } from 'vitest';

import { listSuiteSandboxes, listVolumeIds, runProbeInSandbox } from './daytona.ts';
import { probeDaytonaKey } from './sandbox-probe.ts';

const later = new Date(Date.now() + 60_000).toISOString();
const sandbox = (id: string, state: string, session: string) => ({
  id,
  state,
  labels: { 'harbor.session_id': session },
  createdAt: later,
  toolboxProxyUrl: 'https://proxy.app.daytona.io/toolbox',
});

const respond = (body: unknown) => Response.json(body);

afterEach(() => {
  vi.unstubAllGlobals();
});

test('only this run’s trial sandboxes count, across pages, and destroyed ones do not', async () => {
  const calls: string[] = [];
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      urls.push(url);
      calls.push(`${url} ${JSON.stringify(init.headers)}`);
      return Promise.resolve(
        url.includes('cursor=next')
          ? respond({ items: [sandbox('c', 'stopped', 'scenario-1-x-repeat-1__a1__env')] })
          : respond({
              items: [
                sandbox('a', 'started', 'scenario-0-x-repeat-1__a1__env'),
                sandbox('b', 'destroyed', 'scenario-0-x-repeat-1__a2__env'),
                sandbox('other', 'started', 'my-own-sandbox'),
              ],
              nextCursor: 'next',
            }),
      );
    }),
  );
  const found = await listSuiteSandboxes('k-secret');
  expect(found.map((entry) => entry.id)).toStrictEqual(['a', 'c']);
  expect(calls[0]).toContain('/sandbox?limit=200');
  expect(calls[0]).toContain('createdAtAfter=');
  expect(calls[0]).toContain('Bearer k-secret');
  expect(urls.some((url) => url.includes('k-secret'))).toBe(false);
});

test('volumes still held are listed, deleted ones are not', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        respond([
          { id: 'v1', name: 'one', state: 'ready' },
          { id: 'v2', name: 'two', state: 'deleted' },
        ]),
      ),
    ),
  );
  await expect(listVolumeIds('k')).resolves.toStrictEqual(['volume:v1']);
});

test('a key without read:volumes leaves volumes unchecked and any other failure still throws', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('Access denied', { status: 403 }))),
  );
  await expect(listVolumeIds('k')).resolves.toBeNull();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('boom', { status: 500 }))),
  );
  await expect(listVolumeIds('k')).rejects.toThrow('HTTP 500');
});

test('the key probe runs through the sandbox toolbox and sends only the digest', async () => {
  const posted: { url: string; body: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: { body?: unknown } | undefined) => {
      if (!url.endsWith('/process/execute')) {
        return Promise.resolve(
          respond({ items: [sandbox('a', 'started', 'scenario-0-x-repeat-1__a1__env')] }),
        );
      }
      posted.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
      return Promise.resolve(respond({ exitCode: 0, result: 'found\n' }));
    }),
  );
  await expect(probeDaytonaKey('k-secret', 'a', 'digest123')).resolves.toStrictEqual({
    kind: 'measured',
    found: true,
  });
  expect(posted).toHaveLength(1);
  expect(posted[0]?.url).toBe('https://proxy.app.daytona.io/toolbox/a/process/execute');
  expect(posted[0]?.body).toContain("malm-probe 'digest123'");
  expect(posted[0]?.body).not.toContain('k-secret');
  expect(posted[0]?.url).not.toContain('k-secret');
});

test('a refused or failed probe is an error, never a clear', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(
        url.endsWith('/process/execute')
          ? respond({ exitCode: 3, result: 'no-environ' })
          : respond({ items: [sandbox('a', 'started', 'scenario-0-x-repeat-1__a1__env')] }),
      ),
    ),
  );
  await expect(probeDaytonaKey('k', 'a', 'd')).resolves.toStrictEqual({
    kind: 'error',
    message: 'Could not inspect sandbox a (exit 3).',
  });
  await expect(runProbeInSandbox('k', 'missing', { script: 's', digest: 'd' })).rejects.toThrow(
    'no reachable sandbox missing',
  );
});

test('the key is never sent to a proxy that is not https under the API domain', async () => {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(
      respond({
        items: [
          {
            ...sandbox('a', 'started', 'scenario-0-x-repeat-1__a1__env'),
            toolboxProxyUrl: url.includes('sandbox') ? 'https://evil.example/toolbox' : '',
          },
        ],
      }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  await expect(runProbeInSandbox('k-secret', 'a', { script: 's', digest: 'd' })).rejects.toThrow(
    'evil.example',
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
