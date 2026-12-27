import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { aiProviderListSchema } from '@malm/eval-contracts';
import type { ClaudeClient } from '../../apps/api/src/secrets/claude-client.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  api,
  nextPoll,
  plans,
  seen,
  signInsPath,
  start,
  storedValue,
} from './plan-sign-in.fixture.ts';
import { appOrigin, startWebAppStack, type WebAppStack } from './web-app-stack.fixture.ts';

/** A made-up client: nothing here comes from Anthropic, and no request leaves this process. */
const fakeClient: ClaudeClient = {
  clientId: 'fake-client',
  scope: 'fake-scope',
  deviceAuthorizationUrl: 'https://claude.test/device/code',
  tokenUrl: 'https://claude.test/token',
  verificationOrigin: 'https://claude.test',
};

const deviceCode = 'claude-device-code-sentinel';
const refreshToken = 'claude-refresh-token-sentinel';
const accessToken = `sk-ant-oat01-${'x'.repeat(90)}`;
const expiresIn = 2_592_000;

const fake: { answer: string; link: string; sent: URLSearchParams[] } = {
  answer: 'authorization_pending',
  link: 'https://claude.test/device',
  sent: [],
};

const answers: Record<string, () => Response> = {
  '/device/code': () =>
    Response.json({
      device_code: deviceCode,
      user_code: 'WDJB-MJHT',
      verification_uri: fake.link,
      expires_in: 600,
      interval: 1,
    }),
  '/token': () =>
    fake.answer === 'approve'
      ? Response.json({
          access_token: accessToken,
          refresh_token: refreshToken,
          expires_in: expiresIn,
        })
      : Response.json({ error: fake.answer }, { status: 400 }),
};

const realFetch = globalThis.fetch;
const sentForm = (body: unknown) =>
  body instanceof URLSearchParams ? body : new URLSearchParams();
const fakeFetch: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'claude.test') {
    // No test here may reach a real provider.
    expect(url.hostname).toMatch(/^(127\.0\.0\.1|localhost)$|\.test$/u);
    return realFetch(input, init);
  }
  // A redirect could carry the device code to another host.
  expect(init).toMatchObject({ redirect: 'error' });
  expect(init).toHaveProperty('signal');
  fake.sent.push(sentForm(init?.body));
  return Promise.resolve(answers[url.pathname]?.() ?? new Response('Not found', { status: 404 }));
};

const logs: string[] = [];
let stack: WebAppStack | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  vi.stubGlobal('fetch', fakeFetch);
  stack = await startWebAppStack({
    claudeClient: fakeClient,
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
  Object.assign(fake, { answer, link: 'https://claude.test/device', sent: [] });
};

const signedIn = async (email: string) => {
  expect.assert(stack);
  expect.assert(browser);
  return stack.signedInPage(browser, email);
};

const owner = async () => {
  expect.assert(stack);
  const user = await stack.createMember();
  return { ...user, page: await signedIn(user.email) };
};

const startBody = { body: { plan: 'claude-plan' } };

const claudeSignIn = async (page: Page, organizationId: string) => {
  const list = await api(page, `/v1/orgs/${organizationId}/ai-providers`, { method: 'GET' });
  return aiProviderListSchema.parse(list.body).claude_sign_in;
};

test.skipIf(!dbUrl)('an approved sign-in replaces the plan and keeps only the token', async () => {
  reset();
  expect.assert(stack);
  const { page, organizationId } = await owner();
  const saved = await api(page, `/v1/orgs/${organizationId}/secrets`, {
    body: {
      name: 'claude-plan',
      use: 'plan',
      auth: { type: 'static' },
      destinations: [],
      value: 'synthetic-cli-token',
    },
  });
  expect(saved.status).toBe(201);
  const signIn = await start(page, organizationId, 'claude-plan');
  expect(signIn.body).toMatchObject({
    user_code: 'WDJB-MJHT',
    verification_uri: 'https://claude.test/device',
  });
  await nextPoll();
  fake.answer = 'slow_down';
  expect((await api(page, signIn.check)).body).toStrictEqual({
    plan: 'claude-plan',
    status: 'pending',
    interval_seconds: 6,
  });
  // However often the browser asks, the provider is not asked before the longer interval.
  await nextPoll();
  await api(page, signIn.check);
  expect(fake.sent).toHaveLength(2);

  await new Promise((done) => setTimeout(done, 5000));
  fake.answer = 'approve';
  expect((await api(page, signIn.check)).body).toMatchObject({ status: 'approved' });
  expect((await api(page, signIn.check)).status).toBe(404);
  expect(Object.fromEntries(fake.sent.at(-1) ?? [])).toStrictEqual({
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: deviceCode,
    client_id: 'fake-client',
  });

  const [plan, ...others] = await plans(page, organizationId, 'claude-plan');
  expect(others).toStrictEqual([]);
  expect(plan).toMatchObject({ revision: 2 });
  const days = (Date.parse(String(plan?.['expires_at'])) - Date.now()) / 86_400_000;
  expect(Math.round(days)).toBe(30);

  const rows = await stack.storedCredentials();
  expect(storedValue(rows, 'claude-plan')).toContain(`{"value":"${accessToken}"`);
  const everything = [...rows, ...logs, ...seen].join('\n');
  expect(logs.length).toBeGreaterThan(0);
  for (const sentinel of [deviceCode, refreshToken, accessToken]) {
    expect(everything).not.toContain(sentinel);
  }
  await page.context().close();
});

test.skipIf(!dbUrl)('a refused or expired sign-in ends and saves nothing', async () => {
  const { page, organizationId } = await owner();
  for (const [answer, status] of [
    ['access_denied', 'denied'],
    ['expired_token', 'expired'],
  ] as const) {
    reset(answer);
    const signIn = await start(page, organizationId, 'claude-plan');
    await nextPoll();
    expect((await api(page, signIn.check)).body).toMatchObject({ status });
    expect((await api(page, signIn.check)).status).toBe(404);
  }
  reset();
  // A link to another origin, over http, or an answer past the size limit starts nothing.
  for (const link of [
    'https://elsewhere.test/device',
    'http://claude.test/device',
    `https://claude.test/${'x'.repeat(1024 * 1024)}`,
  ]) {
    fake.link = link;
    expect((await api(page, signInsPath(organizationId), startBody)).body).toMatchObject({
      error: { message: 'Anthropic could not be reached. Try again.' },
    });
  }
  expect(await plans(page, organizationId, 'claude-plan')).toStrictEqual([]);
  await page.context().close();
});

test.skipIf(!dbUrl)("another member or organization cannot finish someone's sign-in", async () => {
  reset('approve');
  expect.assert(stack);
  const first = await owner();
  const signIn = await start(first.page, first.organizationId, 'claude-plan');
  await nextPoll();
  fake.sent = [];

  const second = await owner();
  const elsewhere = `${signInsPath(second.organizationId)}/${signIn.id}/check`;
  expect((await api(second.page, elsewhere)).status).toBe(404);
  expect((await api(second.page, signIn.check)).status).toBeGreaterThanOrEqual(403);
  const admin = await signedIn(await stack.addMember(first.organizationId, 'admin'));
  expect((await api(admin, signIn.check)).status).toBe(404);
  const member = await signedIn(await stack.addMember(first.organizationId));
  expect((await api(member, signIn.check)).status).toBe(403);
  expect((await api(member, signInsPath(first.organizationId), startBody)).status).toBe(403);

  expect(fake.sent).toStrictEqual([]);
  for (const page of [first.page, second.page, admin, member]) {
    await page.context().close();
  }
});

test.skipIf(!dbUrl)('an admin signs in to Claude in the app', async () => {
  reset();
  const { page, organizationId } = await owner();
  expect(await claudeSignIn(page, organizationId)).toBe(true);
  await page.goto(`${appOrigin}/settings/ai-providers`);
  await page.getByRole('button', { name: 'Connect', exact: true }).first().click();
  await page.getByText('Pro or Max. No API bill.').waitFor();
  await page.getByRole('button', { name: 'Continue' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in with Claude' });
  await dialog.getByText('WDJB-MJHT').waitFor();
  await dialog.getByRole('link', { name: 'Open claude.test/device' }).waitFor();
  expect(await dialog.getByRole('button').allTextContents()).toStrictEqual(['Back', 'Done']);
  expect(await dialog.getByRole('button', { name: 'Done' }).isDisabled()).toBe(true);
  fake.answer = 'approve';
  await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
  await page.getByText(/^Login expires [A-Z][a-z]{2} \d+$/u).waitFor();
  expect(await page.content()).not.toContain(accessToken);
  await page.context().close();
});
