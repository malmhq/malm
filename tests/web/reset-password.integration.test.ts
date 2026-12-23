import { chromium, type Browser, type Page } from 'playwright';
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
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const open = async (url: string) => {
  expect.assert(browser);
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const referers: string[] = [];
  page.on('request', (request) => referers.push(request.headers()['referer'] ?? ''));
  await page.goto(url);
  return { page, referers };
};

const setPassword = async (page: Page, password: string, confirmation = password) => {
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm new password').fill(confirmation);
  await page.getByRole('button', { name: 'Set password' }).click();
};

const signInStatus = (page: Page, email: string, password: string) =>
  page.evaluate(
    async ({ api, email, password }) =>
      (
        await fetch(`${api}/api/auth/sign-in/email`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
      ).status,
    { api: apiOrigin, email, password },
  );

const invalidHeading = (page: Page) =>
  page.getByRole('heading', { name: 'Link not valid' }).count();

test.skipIf(!dbUrl)('a reset link sets the password once and leaves no token behind', async () => {
  expect.assert(stack);
  const { email } = await stack.createMember();
  const link = await stack.resetLink(email);
  expect(new URL(link).origin).toBe(appOrigin);
  const token = new URL(link).searchParams.get('token') ?? '';

  const { page, referers } = await open(link);
  await expect.poll(() => page.url()).toBe(`${appOrigin}/reset-password`);

  await setPassword(page, 'a brand new password', 'a different password');
  await expect
    .poll(() => page.getByRole('alert').textContent())
    .toBe('The passwords do not match.');

  await setPassword(page, 'a brand new password');
  await page.waitForURL(`${appOrigin}/sign-in`);
  expect(await signInStatus(page, email, 'a brand new password')).toBe(200);
  expect(referers.filter((referer) => referer.includes(token))).toStrictEqual([]);

  const again = await open(link);
  await setPassword(again.page, 'yet another password');
  await expect.poll(() => invalidHeading(again.page)).toBe(1);
});

test.skipIf(!dbUrl)('a link sent with the API address opens the same screen', async () => {
  expect.assert(stack);
  const { email } = await stack.createMember();
  const { search } = new URL(await stack.resetLink(email));
  const { page } = await open(`${apiOrigin}/reset-password${search}`);
  await expect.poll(() => page.url()).toBe(`${appOrigin}/reset-password`);
  await setPassword(page, 'set through an old link');
  await page.waitForURL(`${appOrigin}/sign-in`);
});

test.skipIf(!dbUrl)('without a token the link is not valid', async () => {
  const { page } = await open(`${appOrigin}/reset-password`);
  await expect.poll(() => invalidHeading(page)).toBe(1);
});
