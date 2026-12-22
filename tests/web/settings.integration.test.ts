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
  // Under the name, and in General's ID row.
  await expect.poll(() => page.getByText(member.organizationId, { exact: true }).count()).toBe(2);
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
  // On a phone the tabs are one scrolling row: the selected one is scrolled into it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${appOrigin}/settings/billing`);
  await expect
    .poll(async () => {
      const box = await page.getByRole('tab', { name: 'Billing' }).boundingBox();
      return box !== null && box.x >= 0 && box.x + box.width <= 390;
    })
    .toBe(true);
  await page.context().close();
});

test.skipIf(!dbUrl)('General renames and takes a logo; a member only reads it', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const owner = await stack.createMember();
  const page = await stack.signedInPage(browser, owner.email);
  await page.goto(`${appOrigin}/settings`);
  await page.getByLabel('Name').fill(' ');
  await expect
    .poll(() => page.getByRole('alert').textContent())
    .toBe('Enter an organization name.');
  expect(await page.getByRole('button', { name: 'Save changes' }).isDisabled()).toBe(true);
  await page.getByLabel('Name').fill('Renamed');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => page.getByRole('heading', { name: 'Renamed' }).count()).toBe(1);
  await page.getByLabel('Logo file').setInputFiles({
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>'),
  });
  // The identity tile and the logo row.
  await expect.poll(() => page.locator('img[crossorigin]').count()).toBe(2);
  await page.context().close();
  const member = await stack.signedInPage(browser, await stack.addMember(owner.organizationId));
  await member.goto(`${appOrigin}/settings`);
  await expect.poll(() => member.getByText('View only').count()).toBe(1);
  await expect.poll(() => member.locator('img[crossorigin]').count()).toBe(2);
  expect({
    inputs: await member.getByRole('textbox').count(),
    upload: await member.getByRole('button', { name: 'Upload' }).count(),
    save: await member.getByRole('button', { name: 'Save changes' }).count(),
    copy: await member.getByRole('button', { name: 'Copy', exact: true }).count(),
  }).toStrictEqual({ inputs: 0, upload: 0, save: 0, copy: 1 });
  await member.context().close();
});
