import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { appOrigin, startWebAppStack, type WebAppStack } from './web-app-stack.fixture.ts';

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

test.skipIf(!dbUrl)('Settings opens from the menu and each tab has its own address', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/evaluations`);
  const navigation = page.getByRole('navigation', { name: 'Main' });
  await navigation.getByRole('link', { name: 'Settings' }).click();
  await page.waitForURL(`${appOrigin}/settings`);
  await expect
    .poll(() => page.getByRole('heading', { name: member.organizationName }).count())
    .toBe(1);
  await expect.poll(() => page.getByText(member.organizationId, { exact: true }).count()).toBe(1);
  const tabs = page.getByRole('tab');
  expect(await tabs.allTextContents()).toStrictEqual([
    'General',
    'AI providers',
    'Secrets',
    'API keys',
    'Sandboxes',
    'Members',
    'Billing',
  ]);
  const selected = page.getByRole('tab', { selected: true });
  expect(await selected.allTextContents()).toStrictEqual(['General']);
  await page.getByRole('tab', { name: 'API keys' }).click();
  await page.waitForURL(`${appOrigin}/settings/api-keys`);
  await expect.poll(() => selected.allTextContents()).toStrictEqual(['API keys']);
  await page.reload();
  await expect.poll(() => selected.allTextContents()).toStrictEqual(['API keys']);
  await page.context().close();
});
