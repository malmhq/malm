import { createServer } from 'node:http';
import { afterEach, expect, test, vi } from 'vitest';
import { builtInDeviceLogin, refreshDeviceTokens, revokeDeviceTokens } from './device-login.ts';
import { builtInDeviceCodeSchema } from './device-login.schema.ts';

type Reply = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Never answers, or drops the connection. */
  fault?: 'hang' | 'reset';
};
type Script = { code?: Reply; polls?: Reply[] };

const json = (status: number, body: unknown): Reply => ({ status, body });

const deviceCode = (verification_uri: string) => ({
  device_code: 'device-fixture',
  user_code: 'ABCD-EFGH',
  verification_uri,
  expires_in: 1800,
  interval: 1,
});

const pair: Reply = {
  status: 200,
  body: {
    access_token: 'mcli_at_fixture',
    refresh_token: 'mcli_rt_fixture',
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_expires_in: 2_592_000,
  },
};

/**
 * A built-in auth server on loopback: one `/api/auth/device/code` answer and a
 * scripted sequence of `/api/auth/cli/token` polls. The last poll repeats.
 */
const startServer = async (script: Script) => {
  const polls: number[] = [];
  let origin = '';
  const server = createServer((request, response) => {
    // Drain the request body so the socket can answer.
    request.resume();
    const write = (reply: Reply) => {
      if (reply.fault !== undefined) {
        if (reply.fault === 'reset') {
          request.socket.destroy();
        }
        return;
      }
      response.statusCode = reply.status;
      for (const [name, value] of Object.entries(reply.headers ?? {})) {
        response.setHeader(name, value);
      }
      if (reply.body === undefined) {
        response.end();
        return;
      }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(reply.body));
    };
    if (request.url === '/api/auth/device/code') {
      write(
        script.code ??
          json(200, {
            ...deviceCode(`${origin}/device`),
            verification_uri_complete: `${origin}/device?user_code=ABCD-EFGH`,
          }),
      );
      return;
    }
    if (request.url === '/api/auth/cli/token' || request.url === '/api/auth/cli/token/refresh') {
      polls.push(Date.now());
      const scripted = script.polls ?? [pair];
      write(scripted[Math.min(polls.length - 1, scripted.length - 1)] ?? pair);
      return;
    }
    if (request.url === '/api/auth/cli/logout') {
      write(json(200, { success: true }));
      return;
    }
    write(json(404, { code: 'NOT_FOUND', message: 'Not found.' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('The fixture server did not bind a port.');
  }
  origin = `http://127.0.0.1:${String(address.port)}`;
  return {
    origin,
    polls,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      }),
  };
};

const apiOf = ({ origin }: { origin: string }) => ({ origin, login: 'malm login' });

const open = new Set<Awaited<ReturnType<typeof startServer>>>();
const deviceServer = async (script: Script) => {
  const server = await startServer(script);
  open.add(server);
  return server;
};
afterEach(async () => {
  await Promise.all([...open].map((server) => server.close()));
  open.clear();
});

test('built-in login shows the server code verbatim and returns the pair', async () => {
  const server = await deviceServer({ polls: [pair] });
  const shown: Array<[string, string]> = [];
  const started = Date.now();
  const tokens = await builtInDeviceLogin(apiOf(server), (url, code) => {
    shown.push([url, code]);
  });
  expect(shown).toStrictEqual([[`${server.origin}/device`, 'ABCD-EFGH']]);
  expect({
    access: tokens?.access_token,
    refresh: tokens?.refresh_token,
  }).toStrictEqual({ access: 'mcli_at_fixture', refresh: 'mcli_rt_fixture' });
  const expires = Date.parse(tokens?.access_expires_at ?? '');
  expect(expires).toBeGreaterThanOrEqual(started + 3_600_000);
  expect(expires).toBeLessThan(started + 3_660_000);
  expect(server.polls).toHaveLength(1);
});

test.each([
  'https://auth.example.test/device?foo=bar#code',
  'http://127.0.0.1:3100/device',
  'http://localhost:3100/device',
  'http://[::1]:3100/device',
])('the device-code response preserves a permitted verification URI (%s)', (url) => {
  expect(builtInDeviceCodeSchema.parse(deviceCode(url))).toStrictEqual(deviceCode(url));
});

test.each([
  'http://auth.example.test/device',
  'ftp://localhost/device',
  'blob:https://auth.example.test/device',
  'https://user:pass@auth.example.test/device',
  'http://user@localhost/device',
])('built-in login rejects an unsafe verification URI before displaying it (%s)', async (url) => {
  const server = await deviceServer({ code: json(200, deviceCode(url)) });
  const showCode = vi.fn();
  await expect(builtInDeviceLogin(apiOf(server), showCode)).rejects.toMatchObject({
    code: 'DEVICE_LOGIN_UNAVAILABLE',
    message: 'Could not complete the device login.',
  });
  expect(showCode).not.toHaveBeenCalled();
  expect(server.polls).toStrictEqual([]);
});

test('built-in login keeps polling while the code is pending', async () => {
  const server = await deviceServer({
    polls: [json(400, { error: 'authorization_pending' }), pair],
  });
  const tokens = await builtInDeviceLogin(apiOf(server), () => undefined);
  expect(tokens?.access_token).toBe('mcli_at_fixture');
  expect(server.polls).toHaveLength(2);
});

test('slow_down widens the poll interval by five seconds', async () => {
  const server = await deviceServer({
    polls: [json(400, { error: 'slow_down' }), pair],
  });
  await builtInDeviceLogin(apiOf(server), () => undefined);
  expect(server.polls).toHaveLength(2);
  const [first, second] = server.polls;
  expect((second ?? 0) - (first ?? 0)).toBeGreaterThanOrEqual(5_900);
}, 20_000);

test('a throttled poll keeps the longer interval for the polls after it', async () => {
  const server = await deviceServer({
    polls: [json(429, { error: 'slow_down' }), json(400, { error: 'authorization_pending' }), pair],
  });
  await builtInDeviceLogin(apiOf(server), () => undefined);
  expect(server.polls).toHaveLength(3);
  const [, second, third] = server.polls;
  expect((third ?? 0) - (second ?? 0)).toBeGreaterThanOrEqual(5_900);
}, 20_000);

test('a poll without a verdict is asked again more slowly while the code is valid', async () => {
  const replies: Array<[Reply, number]> = [
    [json(429, { error: 'Too many requests' }), 5_900],
    [json(503, { error: 'server_error' }), 5_900],
    [{ status: 502 }, 5_900],
    [{ ...json(429, {}), headers: { 'retry-after': '8' } }, 7_900],
    [{ status: 0, fault: 'reset' }, 5_900],
    // The client waits 10 seconds for an answer first.
    [{ status: 0, fault: 'hang' }, 15_900],
  ];
  const waits = await Promise.all(
    replies.map(async ([reply]) => {
      const server = await deviceServer({ polls: [reply, pair] });
      const tokens = await builtInDeviceLogin(apiOf(server), () => undefined);
      expect(tokens?.access_token).toBe('mcli_at_fixture');
      expect(server.polls).toHaveLength(2);
      return (server.polls[1] ?? 0) - (server.polls[0] ?? 0);
    }),
  );
  for (const [index, [, least]] of replies.entries()) {
    expect(waits[index]).toBeGreaterThanOrEqual(least);
  }
}, 30_000);

test('a login that runs out of time names the failure that used it up', async () => {
  const failures: Array<[Reply, string]> = [
    [json(503, { error: 'server_error' }), 'The API answered the device login poll with HTTP 503.'],
    [{ status: 0, fault: 'reset' }, 'Could not complete the device login.'],
  ];
  await Promise.all(
    failures.map(async ([reply, message]) => {
      const code = json(200, { ...deviceCode('http://127.0.0.1:3100/device'), expires_in: 10 });
      const server = await deviceServer({ code, polls: [reply] });
      await expect(builtInDeviceLogin(apiOf(server), () => undefined)).rejects.toMatchObject({
        code: 'DEVICE_LOGIN_UNAVAILABLE',
        message,
      });
      expect(server.polls).toHaveLength(2);
    }),
  );
}, 20_000);

test('an abort stops a login whose poll gets no answer', async () => {
  const server = await deviceServer({ polls: [{ status: 0, fault: 'hang' }] });
  const controller = new AbortController();
  const running = builtInDeviceLogin(apiOf(server), () => undefined, controller.signal);
  setTimeout(() => {
    controller.abort();
  }, 1_500);
  await expect(running).rejects.toMatchObject({ code: 'LOGIN_CANCELLED', exitCode: 130 });
  expect(server.polls).toHaveLength(1);
});

test.each([
  ['expired_token', 'DEVICE_CODE_EXPIRED', 'The login code expired. Run malm login again.'],
  ['access_denied', 'DEVICE_LOGIN_DENIED', 'Login was denied.'],
  [
    'invalid_grant',
    'DEVICE_LOGIN_REJECTED',
    'The API refused this device code. Run malm login again.',
  ],
])('a %s poll answers a stable error', async (error, code, message) => {
  const server = await deviceServer({ polls: [json(400, { error })] });
  await expect(builtInDeviceLogin(apiOf(server), () => undefined)).rejects.toMatchObject({
    code,
    message,
  });
});

test('a 404 on the device code means the API has no built-in auth', async () => {
  const server = await deviceServer({
    code: json(404, { code: 'NOT_FOUND', message: 'Not found.' }),
  });
  await expect(builtInDeviceLogin(apiOf(server), () => undefined)).resolves.toBeUndefined();
  expect(server.polls).toHaveLength(0);
});

test('a 404 with no readable body still means the API has no built-in auth', async () => {
  // A gateway or proxy answers 404 with an empty or non-JSON body; only the status
  // means "no built-in auth here", so it must not become a hard error.
  const server = await deviceServer({ code: { status: 404 } });
  await expect(builtInDeviceLogin(apiOf(server), () => undefined)).resolves.toBeUndefined();
  expect(server.polls).toHaveLength(0);
});

test('any other device-code failure is reported instead of falling back', async () => {
  const server = await deviceServer({ code: json(500, { error: 'server_error' }) });
  await expect(builtInDeviceLogin(apiOf(server), () => undefined)).rejects.toMatchObject({
    code: 'DEVICE_LOGIN_UNAVAILABLE',
  });
  expect(server.polls).toHaveLength(0);
});

test('an abort stops polling without a token', async () => {
  const server = await deviceServer({
    polls: [json(400, { error: 'authorization_pending' })],
  });
  const controller = new AbortController();
  const running = builtInDeviceLogin(apiOf(server), () => undefined, controller.signal);
  setTimeout(() => {
    controller.abort();
  }, 200);
  await expect(running).rejects.toMatchObject({ code: 'LOGIN_CANCELLED', exitCode: 130 });
  expect(server.polls).toHaveLength(0);
});

test('a refresh rotates the pair once', async () => {
  const server = await deviceServer({});
  await expect(refreshDeviceTokens(apiOf(server), 'mcli_rt_fixture')).resolves.toMatchObject({
    access_token: 'mcli_at_fixture',
    refresh_token: 'mcli_rt_fixture',
  });
  expect(server.polls).toHaveLength(1);
});

test('a refused rotation is a stable error that asks for a new login', async () => {
  const server = await deviceServer({
    polls: [json(400, { error: 'invalid_grant', error_description: 'Invalid refresh token' })],
  });
  await expect(refreshDeviceTokens(apiOf(server), 'mcli_rt_spent')).rejects.toMatchObject({
    code: 'LOGIN_REFRESH_REJECTED',
    hint: 'Run malm login again.',
  });
  expect(server.polls).toHaveLength(1);
});

test('a failed refresh keeps the sign-in and is not retried', async () => {
  const server = await deviceServer({ polls: [json(503, { error: 'server_error' })] });
  await expect(refreshDeviceTokens(apiOf(server), 'mcli_rt_fixture')).rejects.toMatchObject({
    code: 'LOGIN_REFRESH_UNAVAILABLE',
    retryable: true,
    details: { status: 503 },
  });
  expect(server.polls).toHaveLength(1);
});

test('logout reports an unreachable API instead of failing', async () => {
  await expect(revokeDeviceTokens('http://127.0.0.1:1', 'mcli_rt_fixture')).resolves.toBe(false);
});
