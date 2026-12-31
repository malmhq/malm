import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { remoteFlag } from './remote-flag.ts';

const service = { endpoint: 'https://flags.example.test/apps/one/', token: 'fixture-token' };
const fetchMock = vi.fn<typeof fetch>();
const onError = vi.fn<(error: unknown) => void>();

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
  answer({ key: 'billing', value: true, reason: 'STATIC' });
  expect(await remoteFlag(service, 'billing', onError)()).toBe(true);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    'https://flags.example.test/apps/one/ofrep/v1/evaluate/flags/billing',
    expect.objectContaining({
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer fixture-token' },
      body: '{"context":{}}',
    }),
  );
});

test('a switched-off flag, which has no value, is off', async () => {
  answer({ key: 'billing', reason: 'DISABLED' });
  expect(await remoteFlag(service, 'billing', onError)()).toBe(false);
  expect(onError).not.toHaveBeenCalled();
});

test('a change arrives after 30 seconds, and callers in between share one read', async () => {
  const flag = remoteFlag(service, 'billing', onError);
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
  const flag = remoteFlag(service, 'billing', onError);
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
