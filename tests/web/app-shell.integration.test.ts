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
  await expect.poll(() => navigation.getByText('Settings').count()).toBe(1);
  await expect.poll(() => navigation.getByText('Members').count()).toBe(0);
  const organization = page.getByText(member.organizationName, { exact: true });
  // The fixture names the user like the organization: once in the brand, once in the footer.
  await expect.poll(() => organization.filter({ visible: true }).count()).toBe(2);
  // The footer shows only who is signed in; email, theme and sign out are in its menu.
  expect(await page.getByRole('button', { name: 'Sign out' }).count()).toBe(0);
  await page.locator('aside button[aria-haspopup="menu"]').click();
  const menu = page.getByRole('menu');
  await expect.poll(() => menu.getByText(member.email, { exact: true }).count()).toBe(1);
  await menu.getByRole('menuitem', { name: 'Switch to dark theme' }).click();
  await expect.poll(() => page.locator('html.dark').count()).toBe(1);
  // The choice is kept across a reload, and can be switched back.
  await page.reload();
  await expect.poll(() => page.locator('html.dark').count()).toBe(1);
  await page.locator('aside button[aria-haspopup="menu"]').click();
  await page.getByRole('menuitem', { name: 'Switch to light theme' }).click();
  await expect.poll(() => page.locator('html.dark').count()).toBe(0);
  // Let the closing menu leave before reopening it.
  await expect.poll(() => menu.count()).toBe(0);
  await page.locator('aside button[aria-haspopup="menu"]').click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.waitForURL(`${appOrigin}/sign-in`);
  // The session is gone: the app sends the visitor back to sign-in.
  await page.goto(`${appOrigin}/evaluations`);
  await page.waitForURL(`${appOrigin}/sign-in?redirect=%2Fevaluations`);
  await page.context().close();
});

test.skipIf(!dbUrl).each([
  { menu: 'sidebar', width: 1280 },
  { menu: 'mobile menu', width: 390 },
])('Evaluations in the $menu opens the Executions tab', async ({ width }) => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`${appOrigin}/settings`);
  const openMenu = page.getByRole('button', { name: 'Open menu' });
  await page.getByRole('heading', { name: 'Organization', exact: true }).waitFor();
  if (width < 768) {
    await openMenu.click();
  }
  const item = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Evaluations' });
  await item.press('Enter');
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await expect.poll(() => tab('Executions').getAttribute('aria-selected')).toBe('true');
  expect(new URL(page.url()).pathname).toBe('/executions');
  // The Evaluations tab stays one click away.
  await tab('Evaluations').click();
  await page.waitForURL(`${appOrigin}/evaluations`);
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
