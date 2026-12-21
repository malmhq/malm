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
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

test.skipIf(!dbUrl)('signed in, the user lands on evaluations and signs out', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/`);
  await page.waitForURL(`${appOrigin}/evaluations`);
  await expect.poll(() => page.getByRole('heading', { name: 'Evaluations' }).count()).toBe(1);
  const navigation = page.getByRole('navigation', { name: 'Main' });
  await expect.poll(() => navigation.getByText('Evaluations').count()).toBe(1);
  await expect.poll(() => navigation.getByText('Settings').count()).toBe(0);
  await expect.poll(() => navigation.getByText('Members').count()).toBe(0);
  const organization = page.getByText(member.organizationName, { exact: true });
  await expect.poll(() => organization.filter({ visible: true }).count()).toBe(1);
  await expect.poll(() => page.getByText(member.email, { exact: true }).count()).toBe(1);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(`${appOrigin}/sign-in`);
  // The session is gone: the app sends the visitor back to sign-in.
  await page.goto(`${appOrigin}/evaluations`);
  await page.waitForURL(`${appOrigin}/sign-in?redirect=%2Fevaluations`);
  await page.context().close();
});

test.skipIf(!dbUrl)(
  'a signed-in user with no organization goes to the API members page',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const user = await stack.createUser();
    const page = await stack.signedInPage(browser, user.email);
    await page.goto(`${appOrigin}/evaluations`);
    await page.waitForURL(`${apiOrigin}/members`);
    await page.context().close();
  },
);
