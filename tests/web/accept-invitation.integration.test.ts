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

test.skipIf(!dbUrl)('an invited user accepts and lands in the organization', async () => {
  expect.assert(stack);
  const invite = await stack.createInvitation();
  const page = await open();
  expect(await signIn(page, invite.inviteeEmail)).toBe(200);
  await page.goto(`${appOrigin}/accept-invitation?id=${invite.invitationId}`);
  await expect.poll(() => page.getByText(invite.inviterEmail).count()).toBeGreaterThan(0);
  await expect.poll(() => page.getByText(/invited you as a Member\./).count()).toBe(1);
  await page.getByRole('button', { name: 'Accept invite' }).click();
  await page.waitForURL(`${appOrigin}/evaluations`);
  const session = await page.evaluate(
    async (api) => (await fetch(`${api}/api/auth/get-session`, { credentials: 'include' })).text(),
    apiOrigin,
  );
  expect(session).toContain(`"activeOrganizationId":"${invite.organizationId}"`);
});

test.skipIf(!dbUrl)('signed out, the invitation page sends the invitee to sign in', async () => {
  expect.assert(stack);
  const invite = await stack.createInvitation();
  const page = await open();
  await page.goto(`${appOrigin}/accept-invitation?id=${invite.invitationId}`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.waitForURL(
    `${appOrigin}/sign-in?redirect=${encodeURIComponent(`/accept-invitation?id=${invite.invitationId}`)}`,
  );
});

test.skipIf(!dbUrl)('an unknown invitation shows that it was not found', async () => {
  expect.assert(stack);
  const invite = await stack.createInvitation();
  const page = await open();
  expect(await signIn(page, invite.inviteeEmail)).toBe(200);
  await page.goto(`${appOrigin}/accept-invitation?id=00000000-0000-4000-8000-000000000000`);
  await expect
    .poll(() => page.getByRole('heading', { name: 'Invitation not found' }).count())
    .toBe(1);
});
