import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkReadiness } from './readiness.ts';

const { request, createHttpClient } = vi.hoisted(() => {
  const request = vi.fn();
  return { request, createHttpClient: vi.fn(() => request) };
});
vi.mock('@malm/http-client', () => ({ createHttpClient }));

afterEach(() => {
  vi.clearAllMocks();
  request.mockReset();
});

describe('packaged readiness checks', () => {
  it.each([
    [204, true],
    [503, false],
  ] as const)('checks the API response %s with a deadline', async (status, ready) => {
    const body = Readable.from([]);
    request.mockResolvedValueOnce({ status, body });
    expect(await checkReadiness()).toBe(ready);
    expect({
      client: createHttpClient.mock.calls,
      request: request.mock.calls,
      closed: body.destroyed,
    }).toStrictEqual({
      client: [['http://127.0.0.1:3101']],
      request: [['/health/ready', { timeoutMs: 4000 }]],
      closed: true,
    });
  });
});
