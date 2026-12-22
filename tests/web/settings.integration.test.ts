import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { appOrigin, startWebAppStack, type WebAppStack } from './web-app-stack.fixture.ts';

let stack: WebAppStack | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  stack = await startWebAppStack({ billingTab: true });
  browser = await chromium.launch({ args: stack.browserArgs });
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

/** The tab is inside the scrolling row once the web font, which widens the tabs, has loaded. */
const expectWholeTab = async (page: Page, name: string) => {
  const tab = page.getByRole('tab', { name, selected: true });
  await tab.waitFor();
  await page.evaluate('document.fonts.ready.then(() => true)');
  await expect
    .poll(async () => {
      const row = await page.getByRole('tablist').boundingBox();
      const box = await tab.boundingBox();
      return (
        row !== null &&
        box !== null &&
        box.x >= row.x &&
        box.x + box.width <= row.x + row.width + 0.5
      );
    })
    .toBe(true);
};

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
  await expectWholeTab(page, 'Billing');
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
  // The identity tile, the logo row, the sidebar and the (hidden) phone bar, without a reload.
  await expect.poll(() => page.locator('img[crossorigin]').count()).toBe(4);
  expect(await page.locator('aside img[crossorigin]').isVisible()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.locator('img[crossorigin]:visible').count()).toBe(3);
  await page.getByRole('button', { name: 'Open menu' }).click();
  // The full-screen menu draws the bar again.
  await expect.poll(() => page.locator('img[crossorigin]').count()).toBe(5);
  await page.context().close();
  const member = await stack.signedInPage(browser, await stack.addMember(owner.organizationId));
  await member.goto(`${appOrigin}/settings`);
  await expect.poll(() => member.getByText('View only').count()).toBe(1);
  await expect.poll(() => member.locator('img[crossorigin]').count()).toBe(4);
  expect({
    inputs: await member.getByRole('textbox').count(),
    upload: await member.getByRole('button', { name: 'Upload' }).count(),
    save: await member.getByRole('button', { name: 'Save changes' }).count(),
    copy: await member.getByRole('button', { name: 'Copy', exact: true }).count(),
  }).toStrictEqual({ inputs: 0, upload: 0, save: 0, copy: 1 });
  await member.context().close();
});

test.skipIf(!dbUrl)(
  'General turns joining by company email off; a member only reads it',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const owner = await stack.createMember();
    const domain = `${owner.organizationId}.test`;
    await stack.setDomain(owner.organizationId, domain);
    const page = await stack.signedInPage(browser, owner.email);
    await page.goto(`${appOrigin}/settings`);
    const toggle = page.getByRole('switch', { name: 'Join by company email' });
    expect(await toggle.isChecked()).toBe(true);
    await toggle.click();
    const saved = page.waitForResponse((response) =>
      response.url().endsWith('/organization/update'),
    );
    await page.getByRole('button', { name: 'Save changes' }).click();
    expect((await saved).status()).toBe(200);
    await page.reload();
    await expect.poll(() => toggle.isChecked()).toBe(false);
    await page.context().close();
    const member = await stack.signedInPage(browser, await stack.addMember(owner.organizationId));
    await member.goto(`${appOrigin}/settings`);
    await expect.poll(() => member.getByText(`@${domain}`, { exact: true }).count()).toBe(1);
    expect({
      off: await member.getByText('Off', { exact: true }).count(),
      switches: await member.getByRole('switch').count(),
    }).toStrictEqual({ off: 1, switches: 0 });
    await member.context().close();
  },
);

test.skipIf(!dbUrl)('a member on Cloud sees this month’s trials and the plans', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const owner = await stack.createMember();
  await stack.createFinishedExecution(owner.organizationId);
  const page = await stack.signedInPage(browser, await stack.addMember(owner.organizationId));
  await page.goto(`${appOrigin}/settings/billing`);
  await expect.poll(() => page.getByText('2 used', { exact: true }).count()).toBe(1);
  await expect.poll(() => page.getByText('View only').count()).toBe(1);
  await expect.poll(() => page.getByText('Unlimited trials').count()).toBe(1);
  await page.context().close();
});

test.skipIf(!dbUrl)('a self-hosted server has no Billing tab and no billing page', async () => {
  expect.assert(browser);
  const selfHosted = await startWebAppStack();
  const selfHostedBrowser = await chromium.launch({ args: selfHosted.browserArgs });
  try {
    const member = await selfHosted.createMember();
    const page = await selfHosted.signedInPage(selfHostedBrowser, member.email);
    await page.goto(`${appOrigin}/settings/billing`);
    await page.waitForURL(`${appOrigin}/settings`);
    await expect.poll(() => page.getByRole('tab').count()).toBe(6);
    expect(await page.getByRole('tab', { name: 'Billing' }).count()).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${appOrigin}/settings/members`);
    await expectWholeTab(page, 'Members');
  } finally {
    await selfHostedBrowser.close();
    await selfHosted.close();
  }
});
