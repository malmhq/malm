import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  apiOrigin,
  appOrigin,
  startWebAppStack,
  type WebAppStack,
} from './web-app-stack.fixture.ts';

let stack: WebAppStack | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  stack = await startWebAppStack();
  browser = await chromium.launch({ args: stack.browserArgs });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const cors = {
  'access-control-allow-origin': appOrigin,
  'access-control-allow-credentials': 'true',
};

test.skipIf(!dbUrl)('the agent prompt is in the address: Back, Forward and reload', async () => {
  expect.assert(browser);
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${appOrigin}/sign-in?redirect=%2Fsettings`);
  const form = page.getByLabel('Email');
  const prompt = page.getByRole('heading', { name: 'Set up Malm with your coding agent' });
  const params = () => Object.fromEntries(new URL(page.url()).searchParams);

  await page.getByRole('button', { name: 'Let your agent sign up' }).click();
  await prompt.waitFor();
  expect(params()).toStrictEqual({ redirect: '/settings', agent: 'true' });
  await page.reload();
  await prompt.waitFor();
  await page.goBack();
  await form.waitFor();
  expect(params()).toStrictEqual({ redirect: '/settings' });
  await page.goForward();
  await prompt.waitFor();
  await page.getByRole('button', { name: 'Skip, I will do it myself' }).click();
  await form.waitFor();
  expect(params()).toStrictEqual({ redirect: '/settings' });
  await context.close();
});

test.skipIf(!dbUrl)('a refusal the server calls final shows at once', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, { state: 'done' });
  const page = await stack.signedInPage(browser, member.email);
  let requests = 0;
  await page.route('**/results', async (route) => {
    requests += 1;
    await route.fulfill({
      status: 404,
      headers: cors,
      json: {
        error: { code: 'EXECUTION_RESULTS_NOT_FOUND', message: 'No results.', retryable: false },
      },
    });
  });
  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await page.getByText(/EXECUTION_RESULTS_NOT_FOUND/u).waitFor({ timeout: 2000 });
  expect(requests).toBe(1);
  await page.context().close();
});

test.skipIf(!dbUrl)('a tab click does not wait for the session', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/settings`);
  await page.getByRole('heading', { name: 'Organization', exact: true }).waitFor();

  // The session check never answers, and the next tab still shows.
  const held: (() => Promise<void>)[] = [];
  await page.route('**/api/auth/get-session', async (route) => {
    await new Promise<void>((done) => {
      held.push(async () => {
        await route.continue();
        done();
      });
    });
  });
  await page.getByRole('tab', { name: 'Secrets' }).click();
  await page.getByRole('heading', { name: 'Secrets', exact: true }).waitFor({ timeout: 5000 });
  await Promise.all(
    held.map(async (release) => {
      await release();
    }),
  );
  await page.context().close();
});

// A real click hovers first, and the hover's preload can leave before the click lands. So each
// way is tried alone: the click is sent without a pointer.
test.skipIf(!dbUrl).each([
  { by: 'hover', back: '%2Fsettings' },
  { by: 'click', back: '%2Fsettings%2Fapi-keys' },
] as const)('a session that ended leads to sign-in by $by', async ({ by, back }) => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/settings`);
  await page.getByRole('heading', { name: 'Organization', exact: true }).waitFor();

  const signedOut = await page.evaluate(async (api) => {
    const response = await fetch(`${api}/api/auth/sign-out`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return response.status;
  }, apiOrigin);
  expect(signedOut).toBe(200);
  const tab = page.getByRole('tab', { name: 'API keys' });
  await (by === 'hover' ? tab.hover() : tab.dispatchEvent('click'));
  await page.waitForURL(`${appOrigin}/sign-in?redirect=${back}`);
  await page.context().close();
});

test.skipIf(!dbUrl)('a failed session check does not send anyone to sign-in', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.route('**/api/auth/get-session', async (route) => {
    await route.fulfill({ status: 500, headers: cors, json: { message: 'Database is down.' } });
  });
  await page.goto(`${appOrigin}/settings`);
  await page.getByText('Something went wrong!').waitFor();
  expect(new URL(page.url()).pathname).toBe('/settings');
  await page.context().close();
});
