import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { flagClient, remoteFlag } from './remote-flag.ts';

const service = { endpoint: 'https://flags.example.test/apps/one/', token: 'fixture-token' };
const fetchMock = vi.fn<typeof fetch>();
const onError = vi.fn<(message: string | undefined) => void>();
// Built after fetch is replaced: the provider keeps the fetch it finds at the start.
const billing = () => remoteFlag(flagClient(service), 'billing-page', onError);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const answer = (body: unknown, status = 200) => {
  fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
};

test('asks the OFREP address with the token and returns the value', async () => {
  answer({ key: 'billing-page', value: true, reason: 'STATIC' });
  expect(await billing()()).toBe(true);
  const request = fetchMock.mock.calls[0]?.[0];
  expect.assert(request instanceof Request);
  expect({
    url: request.url,
    method: request.method,
    authorization: request.headers.get('authorization'),
    body: await request.json(),
  }).toStrictEqual({
    url: 'https://flags.example.test/apps/one/ofrep/v1/evaluate/flags/billing-page',
    method: 'POST',
    authorization: 'Bearer fixture-token',
    body: { context: {} },
  });
});

test('a switched-off flag, which has no value, is off', async () => {
  answer({ key: 'billing-page', reason: 'DISABLED' });
  expect(await billing()()).toBe(false);
  expect(onError).not.toHaveBeenCalled();
});

test('a change arrives after 30 seconds, and callers in between share one read', async () => {
  const flag = billing();
  answer({ value: true });
  expect(await Promise.all([flag(), flag()])).toStrictEqual([true, true]);
  vi.advanceTimersByTime(29_999);
  expect(await flag()).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  answer({ value: false });
  vi.advanceTimersByTime(1);
  expect(await flag()).toBe(false);
});

test('a failed read is off at first, then keeps the last answer', async () => {
  const flag = billing();
  fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
  expect(await flag()).toBe(false);
  answer({ value: true });
  vi.advanceTimersByTime(30_000);
  expect(await flag()).toBe(true);
  answer({ success: false }, 401);
  vi.advanceTimersByTime(30_000);
  expect(await flag()).toBe(true);
  answer({ value: 'yes' });
  vi.advanceTimersByTime(30_000);
  expect(await flag()).toBe(true);
  expect(onError).toHaveBeenCalledTimes(3);
});
