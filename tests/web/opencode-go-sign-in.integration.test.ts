import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import {
  secretListSchema,
  secretMetadataSchema,
} from '../../packages/contracts/src/secrets.schema.ts';
import { secretCipher } from '../../apps/api/src/secrets/encryption.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  apiOrigin,
  appOrigin,
  startWebAppStack,
  type WebAppStack,
} from './web-app-stack.fixture.ts';
import {
  createdKeySchema,
  rowSchema,
  secretRowsSchema,
  startedSchema,
  storedSecretSchema,
} from './opencode-go-sign-in.schema.ts';

const deviceCode = 'device-code-sentinel';
const refreshToken = 'refresh-token-sentinel';
const accessToken = 'access-token-sentinel';

/** What the fake OpenCode answers to the next token request, and every request it got. */
const opencode: {
  answer: string;
  status: number;
  codeLifetime: number;
  tokenLifetime: number;
  requests: string[];
} = {
  answer: 'authorization_pending',
  status: 400,
  codeLifetime: 600,
  tokenLifetime: 2_592_000,
  requests: [],
};

const tokenAnswer = () =>
  opencode.answer === 'approve'
    ? Response.json({
        access_token: accessToken,
        refresh_token: refreshToken,
        token_type: 'Bearer',
        expires_in: opencode.tokenLifetime,
        org_id: null,
      })
    : Response.json({ error: opencode.answer }, { status: opencode.status });

const answers: Record<string, () => Response> = {
  '/console/auth/device/code': () =>
    Response.json({
      device_code: deviceCode,
      user_code: 'WDJB-MJHT',
      verification_uri_complete: '/console/device?user_code=WDJB-MJHT',
      expires_in: opencode.codeLifetime,
      interval: 1,
    }),
  '/console/auth/device/token': tokenAnswer,
  '/console/api/orgs': () =>
    Response.json([
      { id: 'wrk_b', name: 'Beta' },
      { id: 'wrk_a', name: 'Alpha' },
    ]),
};

const realFetch = globalThis.fetch;
const fakeFetch: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'opencode.ai') {
    return realFetch(input, init);
  }
  expect(url.protocol).toBe('https:');
  opencode.requests.push(url.pathname);
  return Promise.resolve(answers[url.pathname]?.() ?? new Response('Not found', { status: 404 }));
};

/** An asymmetric matcher, typed so it can sit in a compared object. */
const isoTime: unknown = expect.stringMatching(/^\d{4}-.*Z$/u);
const logs: string[] = [];
let stack: WebAppStack | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  vi.stubGlobal('fetch', fakeFetch);
  stack = await startWebAppStack({
    logger: { level: 'trace', stream: { write: (line: string) => void logs.push(line) } },
  });
  browser = await chromium.launch({ args: stack.browserArgs });
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
  vi.unstubAllGlobals();
});

const reset = (answer = 'authorization_pending') => {
  opencode.answer = answer;
  opencode.status = 400;
  opencode.codeLifetime = 600;
  opencode.tokenLifetime = 2_592_000;
  opencode.requests = [];
};

const seen: string[] = [];
const api = async (
  page: Page,
  path: string,
  { body, method = 'POST' }: { body?: unknown; method?: string } = {},
): Promise<{ status: number; body: unknown }> => {
  const result = await page.evaluate(
    async (request) => {
      const response = await fetch(request.url, {
        method: request.method,
        credentials: 'include',
        ...(request.body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: request.body }),
      });
      return { status: response.status, text: await response.text() };
    },
    {
      url: `${apiOrigin}${path}`,
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  seen.push(result.text);
  const parsed: unknown = JSON.parse(result.text);
  return { status: result.status, body: parsed };
};

const signInsPath = (organizationId: string) => `/v1/orgs/${organizationId}/opencode-go-sign-ins`;

const start = async (page: Page, organizationId: string) => {
  const started = await api(page, signInsPath(organizationId));
  expect(started.status).toBe(201);
  const { id } = startedSchema.parse(started.body);
  return { id, check: `${signInsPath(organizationId)}/${id}/check`, body: started.body };
};

/** Past the fake's one-second polling interval. */
const nextPoll = () => new Promise((done) => setTimeout(done, 1100));

/** The list as CLI 0.5.3 parses it: strictly, and with no `expires_at`. */
const releasedListSchema = secretListSchema.extend({
  items: secretMetadataSchema.omit({ expires_at: true }).array(),
});

const plans = async (page: Page, organizationId: string) => {
  const list = await api(page, `/v1/orgs/${organizationId}/secrets?include=expires_at`, {
    method: 'GET',
  });
  return secretRowsSchema
    .parse(list.body)
    .items.filter((item) => item['name'] === 'opencode-go-plan' && item['status'] === 'active');
};

const owner = async () => {
  expect.assert(stack);
  expect.assert(browser);
  const user = await stack.createMember();
  return { ...user, page: await stack.signedInPage(browser, user.email) };
};

/** The value the controller would stage, read back from the encrypted row. */
const storedValue = (rows: string[]) => {
  const row = rows
    .map((text) => rowSchema.parse(JSON.parse(text)))
    .find((value) => value['name'] === 'opencode-go-plan' && value['status'] === 'active');
  expect.assert(row);
  const stored = storedSecretSchema.parse(row);
  const cipher = secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } });
  return cipher.decrypt(stored);
};

test.skipIf(!dbUrl)(
  'an approved sign-in replaces the plan, keeps the interval and works once',
  async () => {
    reset();
    expect.assert(stack);
    const { page, organizationId } = await owner();
    const cliPlan = await api(page, `/v1/orgs/${organizationId}/secrets`, {
      body: {
        name: 'opencode-go-plan',
        use: 'plan',
        auth: { type: 'static' },
        destinations: [],
        value: 'synthetic-cli-login',
      },
    });
    expect(cliPlan.status).toBe(201);
    expect((await plans(page, organizationId))[0]).not.toHaveProperty('expires_at');

    const signIn = await start(page, organizationId);
    expect(signIn.body).toStrictEqual({
      id: signIn.id,
      user_code: 'WDJB-MJHT',
      verification_uri: 'https://opencode.ai/console/device?user_code=WDJB-MJHT',
      expires_at: isoTime,
      interval_seconds: 1,
    });
    // However often the browser asks, OpenCode is not asked before the interval.
    expect((await api(page, signIn.check)).body).toStrictEqual({
      status: 'pending',
      interval_seconds: 1,
    });
    expect(opencode.requests).toStrictEqual(['/console/auth/device/code']);

    await nextPoll();
    opencode.answer = 'slow_down';
    expect((await api(page, signIn.check)).body).toStrictEqual({
      status: 'pending',
      interval_seconds: 6,
    });
    await nextPoll();
    await api(page, signIn.check);
    expect(opencode.requests).toHaveLength(2);

    await new Promise((done) => setTimeout(done, 5000));
    opencode.answer = 'approve';
    expect((await api(page, signIn.check)).body).toStrictEqual({
      status: 'approved',
      interval_seconds: 6,
    });
    expect((await api(page, signIn.check)).status).toBe(404);

    const [plan, ...others] = await plans(page, organizationId);
    expect(others).toStrictEqual([]);
    expect(plan).toMatchObject({ revision: 2, expires_at: isoTime });
    const days = (Date.parse(String(plan?.['expires_at'])) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    const secretsPath = `/v1/orgs/${organizationId}/secrets`;
    const released = await api(page, secretsPath, { method: 'GET' });
    expect(releasedListSchema.safeParse(released.body).error).toBeUndefined();
    const one = await api(page, `${secretsPath}/${String(plan?.['id'])}`, { method: 'GET' });
    expect(one.body).not.toHaveProperty('expires_at');

    const rows = await stack.storedCredentials();
    expect(storedValue(rows)).toContain(`{"value":"${accessToken}\\nwrk_a"`);
    const everything = [...rows, ...logs, ...seen].join('\n');
    expect(logs.length).toBeGreaterThan(0);
    for (const sentinel of [deviceCode, refreshToken, accessToken]) {
      expect(everything).not.toContain(sentinel);
    }

    // A value saved without a sign-in has no known expiry again.
    const replaced = await api(page, `/v1/orgs/${organizationId}/secrets/${String(plan?.['id'])}`, {
      body: { expected_revision: 2, value: 'synthetic-cli-login-2' },
      method: 'PUT',
    });
    expect(replaced.status).toBe(200);
    expect((await plans(page, organizationId))[0]).not.toHaveProperty('expires_at');
    await page.context().close();
  },
);

test.skipIf(!dbUrl)('a refused or expired sign-in ends and saves nothing', async () => {
  reset('access_denied');
  const { page, organizationId } = await owner();
  const refused = await start(page, organizationId);
  await nextPoll();
  expect((await api(page, refused.check)).body).toStrictEqual({
    status: 'denied',
    interval_seconds: 1,
  });
  expect((await api(page, refused.check)).status).toBe(404);

  opencode.codeLifetime = 1;
  const expired = await start(page, organizationId);
  await nextPoll();
  expect((await api(page, expired.check)).body).toMatchObject({ status: 'expired' });
  expect((await api(page, expired.check)).status).toBe(404);
  expect(await plans(page, organizationId)).toStrictEqual([]);
  await page.context().close();
});

test.skipIf(!dbUrl)('a failing or throttling OpenCode does not end a sign-in', async () => {
  reset();
  const { page, organizationId } = await owner();
  const signIn = await start(page, organizationId);
  for (const [answer, status] of [
    ['server_error', 503],
    ['access_denied', 429],
    ['invalid_request', 400],
  ] as const) {
    await nextPoll();
    Object.assign(opencode, { answer, status });
    expect((await api(page, signIn.check)).body).toMatchObject({
      error: { code: 'OPENCODE_UNAVAILABLE' },
    });
  }
  await nextPoll();
  Object.assign(opencode, { answer: 'approve', status: 200 });
  expect((await api(page, signIn.check)).body).toMatchObject({ status: 'approved' });
  await page.context().close();
});

test.skipIf(!dbUrl)("nobody else can start or finish someone's sign-in", async () => {
  reset('approve');
  expect.assert(stack);
  expect.assert(browser);
  const first = await owner();
  const signIn = await start(first.page, first.organizationId);
  await nextPoll();
  opencode.requests = [];

  const second = await owner();
  const elsewhere = `${signInsPath(second.organizationId)}/${signIn.id}/check`;
  expect((await api(second.page, elsewhere)).status).toBe(404);
  expect((await api(second.page, signIn.check)).status).toBeGreaterThanOrEqual(403);

  const admin = await stack.signedInPage(
    browser,
    await stack.addMember(first.organizationId, 'admin'),
  );
  expect((await api(admin, signIn.check)).status).toBe(404);

  const member = await stack.signedInPage(browser, await stack.addMember(first.organizationId));
  expect((await api(member, signIn.check)).status).toBe(403);
  expect((await api(member, signInsPath(first.organizationId))).status).toBe(403);

  const created = await api(first.page, `/v1/orgs/${first.organizationId}/api-keys`, {
    body: { name: 'ci' },
  });
  expect(created.status).toBe(201);
  const { key: secret } = createdKeySchema.parse(created.body);
  for (const path of [signInsPath(first.organizationId), signIn.check]) {
    const response = await realFetch(`${stack.apiAddress}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(response.status).toBe(403);
  }

  expect(opencode.requests).toStrictEqual([]);
  expect((await api(first.page, signIn.check)).body).toMatchObject({ status: 'approved' });
  for (const page of [first.page, second.page, admin, member]) {
    await page.context().close();
  }
});

test.skipIf(!dbUrl)('an admin signs in to the plan in the app', async () => {
  reset();
  const { page, organizationId } = await owner();
  await page.goto(`${appOrigin}/settings/ai-providers`);
  await page.getByRole('button', { name: 'Connect', exact: true }).nth(3).click();
  const choose = page.getByRole('dialog', { name: 'Connect OpenCode Go' });
  await choose.getByText('Sign in. No API bill.').waitFor();
  await choose.getByRole('button', { name: /^API key/u }).click();
  await choose.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('API key').waitFor();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /^OpenCode Go/u }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  const dialog = page.getByRole('dialog', { name: 'Sign in with OpenCode' });
  await dialog.getByText('WDJB-MJHT').waitFor();
  await expect
    .poll(() => dialog.getByRole('link', { name: 'Open opencode.ai/console/device' }).count())
    .toBe(1);
  const done = dialog.getByRole('button', { name: 'Done' });
  expect(await done.isDisabled()).toBe(true);
  opencode.answer = 'approve';
  await expect.poll(() => done.isDisabled(), { timeout: 15_000 }).toBe(false);
  await done.click();

  await expect.poll(() => page.getByText(/^Login expires [A-Z][a-z]{2} \d+$/u).count()).toBe(1);
  await expect.poll(() => page.getByText(/^Connected [A-Z][a-z]{2} \d+$/u).count()).toBe(1);
  expect(await page.content()).not.toContain(accessToken);

  // A login that works is disconnected, not renewed.
  const reconnect = page.getByRole('button', { name: 'Reconnect' });
  const connect = page.getByRole('button', { name: 'Connect', exact: true });
  expect(await reconnect.count()).toBe(0);
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page
    .getByRole('dialog', { name: 'Disconnect OpenCode Go?' })
    .getByRole('button', { name: 'Disconnect' })
    .click();
  await expect.poll(() => connect.count()).toBe(4);

  // Once expired it is renewed.
  reset();
  await connect.nth(3).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByText('WDJB-MJHT').waitFor();
  Object.assign(opencode, { answer: 'approve', tokenLifetime: 1 });
  await expect.poll(() => done.isDisabled(), { timeout: 15_000 }).toBe(false);
  await done.click();
  await nextPoll();
  await page.reload();
  await page.getByText(/^Login expired [A-Z][a-z]{2} \d+$/u).waitFor();
  expect(await page.getByRole('button', { name: 'Disconnect' }).count()).toBe(0);

  // Reconnect only signs in again: no choice of method, and no way back to one.
  reset();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await dialog.getByText('WDJB-MJHT').waitFor();
  expect(await dialog.getByRole('button', { name: 'Back' }).count()).toBe(0);

  // Another sign-in replaces this one, so the dialog stops asking about it.
  let checks = 0;
  page.on('request', (request) => {
    checks += request.url().endsWith('/check') ? 1 : 0;
  });
  await start(page, organizationId);
  await dialog.getByText('The code expired.').waitFor();
  const asked = checks;
  await new Promise((done) => setTimeout(done, 2500));
  expect(checks).toBe(asked);
  await page.context().close();
});
