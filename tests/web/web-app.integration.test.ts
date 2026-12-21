import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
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

const open = async () => {
  expect.assert(browser);
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${appOrigin}/`);
  return page;
};

/** There is no sign-in form in v0: sign in with the Better Auth call, from the app's own origin. */
const signIn = (page: Page, email: string) =>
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

const listExecutions = (page: Page, organizationId: string) =>
  page.evaluate(
    async ({ api, organizationId }) => {
      const response = await fetch(`${api}/v1/orgs/${organizationId}/executions`, {
        credentials: 'include',
      });
      return { status: response.status };
    },
    { api: apiOrigin, organizationId },
  );

test.skipIf(!dbUrl)('signed out, / redirects to /sign-in', async () => {
  const page = await open();
  await page.waitForURL(`${appOrigin}/sign-in`);
  await expect.poll(() => page.getByRole('heading', { name: 'Sign in' }).count()).toBe(1);
});

// The session cookie is scoped to the API host, not the parent domain. The app's credentialed
// /v1 call must still succeed (same site, so SameSite=Lax cookies are sent).
test.skipIf(!dbUrl)(
  'signed in, / shows the app and a /v1 call with the session cookie succeeds',
  async () => {
    expect.assert(stack);
    const member = await stack.createMember();
    const page = await open();
    expect(await signIn(page, member.email)).toBe(200);
    await page.goto(`${appOrigin}/`);
    await page.waitForURL(`${appOrigin}/evaluations`);
    expect(await listExecutions(page, member.organizationId)).toStrictEqual({ status: 200 });
    const cookies = await page.context().cookies(apiOrigin);
    expect(cookies.map((cookie) => cookie.domain)).toStrictEqual(['api.malm-web.test']);
  },
);

test.skipIf(!dbUrl)('signed in, the user lands on evaluations and signs out', async () => {
  expect.assert(stack);
  const member = await stack.createMember();
  const page = await open();
  expect(await signIn(page, member.email)).toBe(200);
  await page.goto(`${appOrigin}/`);
  await page.waitForURL(`${appOrigin}/evaluations`);
  await expect.poll(() => page.getByRole('heading', { name: 'Evaluations' }).count()).toBe(1);
  const navigation = page.getByRole('navigation', { name: 'Main' });
  await expect.poll(() => navigation.getByText('Evaluations').count()).toBe(1);
  await expect
    .poll(() =>
      page.getByText(member.organizationName, { exact: true }).filter({ visible: true }).count(),
    )
    .toBe(1);
  await expect.poll(() => page.getByText(member.email, { exact: true }).count()).toBe(1);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(`${appOrigin}/sign-in`);
});
