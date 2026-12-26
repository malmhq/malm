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
  stack = await startWebAppStack();
  browser = await chromium.launch({ args: stack.browserArgs });
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const openApiKeys = async (email: string) => {
  expect.assert(stack);
  expect.assert(browser);
  const page = await stack.signedInPage(browser, email);
  await page.goto(`${appOrigin}/settings/api-keys`);
  return page;
};

const createKey = async (page: Page, name: string, lifetime?: string) => {
  await page.getByRole('button', { name: 'Create key' }).click();
  await page.getByLabel('Name').fill(name);
  if (lifetime !== undefined) {
    await page.getByRole('combobox', { name: 'Expires' }).click();
    await page.getByRole('option', { name: lifetime }).click();
  }
  await page.getByRole('dialog').getByRole('button', { name: 'Create key' }).click();
  return page
    .getByRole('dialog')
    .getByText(/^malm_/u)
    .textContent();
};

test.skipIf(!dbUrl)('an admin creates a key, sees it once and revokes it', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const page = await openApiKeys(owner.email);
  await expect.poll(() => page.getByText('No API keys yet').count()).toBe(1);

  await page.getByRole('button', { name: 'Create key' }).click();
  await page.getByRole('dialog').getByText('Expires', { exact: true }).click();
  // The list opens with focus inside; closing it leaves the select focused.
  await page.getByRole('option', { name: '90 days' }).waitFor();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => page.evaluate('document.activeElement.labels?.[0]?.textContent'))
    .toBe('Expires');
  await page.getByRole('button', { name: 'Cancel' }).click();

  const secret = await createKey(page, 'Nightly eval script');
  expect.assert(secret);
  await page.getByRole('button', { name: 'Done' }).click();
  const row = page.getByRole('row', { name: /Nightly eval script/u });
  await expect
    .poll(() => row.getByRole('cell').allTextContents())
    .toStrictEqual([
      'Nightly eval script',
      `${secret.slice(0, 'malm_'.length + 4)}…`,
      owner.name,
      'Never used',
      '',
    ]);
  expect(await page.content()).not.toContain(secret);

  await row.getByRole('button', { name: 'Actions for Nightly eval script' }).click();
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
  await expect.poll(() => page.getByText('Nightly eval script was revoked.').count()).toBe(1);
  await expect.poll(() => page.getByText('No API keys yet').count()).toBe(1);
  await page.context().close();
});

test.skipIf(!dbUrl)('a key lives 90 days unless the admin picks another lifetime', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const page = await openApiKeys(owner.email);
  const sent: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api-keys')) {
      sent.push(request.postDataJSON());
    }
  });
  await createKey(page, 'default');
  await page.getByRole('button', { name: 'Done' }).click();
  await createKey(page, 'forever', 'No expiry');
  await page.getByRole('button', { name: 'Done' }).click();
  expect(sent).toStrictEqual([
    { name: 'default', expires_in_days: 90 },
    { name: 'forever', expires_in_days: null },
  ]);
  await page.context().close();
});

test.skipIf(!dbUrl)('a member reads the keys and is offered no action', async () => {
  expect.assert(stack);
  const admin = await stack.createMember();
  const owner = await openApiKeys(admin.email);
  await createKey(owner, 'CI');
  await owner.context().close();

  const page = await openApiKeys(await stack.addMember(admin.organizationId));
  await expect.poll(() => page.getByRole('cell', { name: 'CI', exact: true }).count()).toBe(1);
  await expect.poll(() => page.getByText('View only').count()).toBe(1);
  expect(await page.getByRole('button', { name: /Create key|Actions for/u }).count()).toBe(0);
  await page.context().close();
});
