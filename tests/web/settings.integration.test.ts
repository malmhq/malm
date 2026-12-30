import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { mintedSchema } from './local-sign-in.schema.ts';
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

const addSecret = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Add secret' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Value').fill('synthetic-secret-value');
  await page.getByLabel('Allowed addresses').fill('https://api.example.com');
  await page.getByRole('button', { name: 'Save secret' }).click();
  await expect.poll(() => page.getByRole('dialog').count()).toBe(0);
  await expect.poll(() => page.getByText(name, { exact: true }).count()).toBe(1);
};

/** Records whether the page ever draws a matching state, however briefly. */
const watchFor = async (page: Page, condition: string) => {
  await page.evaluate(`
    window.seen = false;
    new MutationObserver(() => {
      window.seen ||= ${condition};
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  `);
  return async () => await page.evaluate('window.seen');
};

test.skipIf(!dbUrl)('a tab never shows the last organization’s cached data', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const first = await stack.createMember();
  const second = await stack.createMember();
  const other = await stack.signedInPage(browser, second.email);
  await other.goto(`${appOrigin}/settings/secrets`);
  await addSecret(other, 'second-only');
  await other.context().close();

  const page = await stack.signedInPage(browser, first.email);
  await page.goto(`${appOrigin}/settings/secrets`);
  await addSecret(page, 'first-only');
  // Joined only now, so the session starts in the first organization.
  await stack.join(first.userId, second.organizationId, 'member');
  const mixed = await watchFor(
    page,
    `document.querySelector('h1')?.textContent === ${JSON.stringify(second.organizationName)} &&
      document.body.textContent.includes('first-only')`,
  );
  await page.evaluate(
    `fetch('${apiOrigin}/api/auth/organization/set-active', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: ${JSON.stringify(JSON.stringify({ organizationId: second.organizationId }))},
    }).then((response) => response.status)`,
  );
  // Each click reads the session again behind the screen; the next one shows what it found.
  const click = async (tab: string) => {
    const reread = page.waitForResponse((response) =>
      response.url().endsWith('/organization/list'),
    );
    await page.getByRole('tab', { name: tab }).click();
    await reread;
  };
  await click('General');
  await expect
    .poll(async () => {
      await click('Secrets');
      const heading = await page.getByRole('heading', { level: 1 }).textContent();
      if (heading !== second.organizationName) {
        await click('General');
      }
      return heading;
    })
    .toBe(second.organizationName);
  await expect.poll(() => page.getByText('second-only').count()).toBe(1);
  expect(await page.getByText('View only').count()).toBe(1);
  expect(await mixed()).toBe(false);
  await page.context().close();
});

test.skipIf(!dbUrl)('a tab opened again after a save shows what was saved', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const owner = await stack.createMember();
  const admin = await stack.addMember(owner.organizationId, 'admin');
  const page = await stack.signedInPage(browser, admin);
  await page.goto(`${appOrigin}/settings/secrets`);
  await expect.poll(() => page.getByText('No secrets yet').count()).toBe(1);
  await addSecret(page, 'saved-key');
  await page.getByRole('tab', { name: 'General' }).click();
  const staleList = await watchFor(page, `document.body.textContent.includes('No secrets yet')`);
  await page.getByRole('tab', { name: 'Secrets' }).click();
  await expect.poll(() => page.getByText('saved-key').count()).toBe(1);
  expect(await staleList()).toBe(false);

  // Making oneself a member takes the admin actions away at once, on every tab.
  await page.getByRole('tab', { name: 'Members' }).click();
  await page.getByRole('button', { name: `Role of ${admin}` }).click();
  await page.getByRole('menuitem', { name: 'Member' }).click();
  await expect.poll(() => page.getByText('View only').count()).toBe(1);
  await page.getByRole('tab', { name: 'Secrets' }).click();
  await expect.poll(() => page.getByText('saved-key').count()).toBe(1);
  expect({
    viewOnly: await page.getByText('View only').count(),
    add: await page.getByRole('button', { name: 'Add secret' }).count(),
  }).toStrictEqual({ viewOnly: 1, add: 0 });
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

test.skipIf(!dbUrl)('a build without the billing flag hides Billing on Cloud too', async () => {
  // The loopback build is the one made without VITE_BILLING_TAB.
  const flagOff = await startWebAppStack({ mail: false, loopback: true, billingTab: true });
  const flagOffBrowser = await chromium.launch();
  try {
    const options = await fetch(`${flagOff.apiAddress}/v1/public/auth-options`);
    expect(await options.json()).toMatchObject({ billing: true });
    const { organizationId } = await flagOff.createMember();
    const minted = await flagOff.operator(['sign-in-token', '--org', organizationId]);
    const { token } = mintedSchema.parse(minted).output;
    const page = await flagOffBrowser.newPage();
    await page.goto(`${flagOff.apiAddress}/local-sign-in#token=${token}`);
    await page.waitForURL(`${flagOff.apiAddress}/evaluations`);
    await page.goto(`${flagOff.apiAddress}/settings/billing`);
    await page.waitForURL(`${flagOff.apiAddress}/settings`);
    await expect.poll(() => page.getByRole('tab').count()).toBe(6);
    expect(await page.getByRole('tab', { name: 'Billing' }).count()).toBe(0);
  } finally {
    await flagOffBrowser.close();
    await flagOff.close();
  }
});
