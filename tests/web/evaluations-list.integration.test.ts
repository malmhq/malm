import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  apiOrigin,
  appOrigin,
  password,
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
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

/** Sign in with the Better Auth call, from the app's own origin: v0 has no sign-in form. */
const signedInPage = async (email: string, organizationId: string) => {
  expect.assert(browser);
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${appOrigin}/sign-in`);
  const status = await page.evaluate(
    async ({ api, email, organizationId, password }) => {
      const post = (path: string, body: object) =>
        fetch(`${api}/api/auth/${path}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      const signIn = await post('sign-in/email', { email, password });
      // Sign-in leaves no active organization; the members page picks one the same way.
      const active = await post('organization/set-active', { organizationId });
      return [signIn.status, active.status];
    },
    { api: apiOrigin, email, organizationId, password },
  );
  expect(status).toStrictEqual([200, 200]);
  return page;
};

/** Creates an evaluation through the real API with the signed-in session. */
const createEvaluation = (page: Page, organizationId: string, name: string) =>
  page.evaluate(
    async ({ api, organizationId, name, config }) =>
      (
        await fetch(`${api}/v1/orgs/${organizationId}/evaluations`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, config: { ...config, name } }),
        })
      ).status,
    {
      api: apiOrigin,
      organizationId,
      name,
      config: { ...fixtureConfig, evaluation_id: undefined },
    },
  );

test.skipIf(!dbUrl)('the list shows seeded evaluations and search narrows it', async () => {
  expect.assert(stack);
  const member = await stack.createMember();
  const page = await signedInPage(member.email, member.organizationId);
  expect(await createEvaluation(page, member.organizationId, 'Checkout agent')).toBe(201);
  expect(await createEvaluation(page, member.organizationId, 'Billing agent')).toBe(201);
  await page.goto(`${appOrigin}/evaluations`);
  await expect.poll(() => page.getByRole('link', { name: 'Checkout agent' }).count()).toBe(1);
  expect(await page.getByRole('link', { name: 'Billing agent' }).count()).toBe(1);
  expect(await page.getByText('Never run').count()).toBe(2);

  await page.getByRole('searchbox', { name: 'Search evaluations' }).fill('checkout');
  await page.keyboard.press('Enter');
  await page.waitForURL(`${appOrigin}/evaluations?q=checkout`);
  await expect
    .poll(async () => [
      await page.getByRole('link', { name: 'Checkout agent' }).count(),
      await page.getByRole('link', { name: 'Billing agent' }).count(),
    ])
    .toStrictEqual([1, 0]);

  await page.getByRole('searchbox', { name: 'Search evaluations' }).fill('nothing like it');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.getByText('No evaluations match “nothing like it”.').count())
    .toBe(1);
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect.poll(() => page.getByRole('link', { name: /agent/ }).count()).toBe(2);
  await page.context().close();
});

test.skipIf(!dbUrl)('a fresh organization sees the empty state', async () => {
  expect.assert(stack);
  const member = await stack.createMember();
  const page = await signedInPage(member.email, member.organizationId);
  await page.goto(`${appOrigin}/evaluations`);
  await expect.poll(() => page.getByText('No evaluations yet.').count()).toBe(1);
  await page.context().close();
});

test.skipIf(!dbUrl)('Load more shows the next page of evaluations', async () => {
  expect.assert(stack);
  const member = await stack.createMember();
  const page = await signedInPage(member.email, member.organizationId);
  // The API returns 25 evaluations per page by default.
  for (let index = 0; index < 26; index += 1) {
    expect(await createEvaluation(page, member.organizationId, `Evaluation ${String(index)}`)).toBe(
      201,
    );
  }
  await page.goto(`${appOrigin}/evaluations`);
  await expect
    .poll(() => page.getByRole('link', { name: /^Evaluation / }).count(), { timeout: 10_000 })
    .toBe(25);
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect
    .poll(() => page.getByRole('link', { name: /^Evaluation / }).count(), { timeout: 10_000 })
    .toBe(26);
  expect(await page.getByRole('button', { name: 'Load more' }).count()).toBe(0);
  await page.context().close();
});
