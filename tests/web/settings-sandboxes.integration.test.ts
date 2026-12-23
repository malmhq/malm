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

const openSandboxes = async (email: string) => {
  expect.assert(stack);
  expect.assert(browser);
  const page = await stack.signedInPage(browser, email);
  await page.goto(`${appOrigin}/settings/sandboxes`);
  await page.getByRole('heading', { name: 'Sandboxes' }).waitFor();
  return page;
};

const useButtons = (page: Page) => page.getByRole('button', { name: 'Use', exact: true });

test.skipIf(!dbUrl)('an admin adds provider keys and switches, never seeing a key', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const page = await openSandboxes(owner.email);
  const bodies: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/v1/orgs/')) {
      bodies.push(response.text().catch(() => ''));
    }
  });
  await expect.poll(() => useButtons(page).count()).toBe(3);
  const dialog = page.getByRole('dialog');

  // A value the provider refuses is stored, reported, and replaced by the retry.
  await useButtons(page).nth(1).click();
  await dialog.getByLabel('API key').fill('not-a-slashinfra-key');
  await dialog.getByRole('button', { name: 'Use SlashInfra' }).click();
  await dialog.getByRole('alert').filter({ hasText: 'lacks SI_API_KEY' }).waitFor();
  await dialog.getByLabel('API key').fill('si_key_client.hidden-value');
  await dialog.getByRole('button', { name: 'Use SlashInfra' }).click();
  await dialog.waitFor({ state: 'detached' });
  await expect.poll(() => useButtons(page).count()).toBe(2);

  await useButtons(page).nth(1).click();
  await dialog.getByLabel('Token ID').fill('hidden-token-id');
  await dialog.getByLabel('Token secret').fill('hidden-token-secret');
  await dialog.getByRole('button', { name: 'Use Modal' }).click();
  await dialog.waitFor({ state: 'detached' });

  // SlashInfra's key is saved, so Use chooses it without asking.
  await useButtons(page).nth(1).click();
  await expect.poll(() => useButtons(page).count()).toBe(2);
  await expect.poll(() => dialog.count()).toBe(0);
  await page.reload();
  await expect.poll(() => page.getByText('Active', { exact: true }).count()).toBe(1);
  expect((await Promise.all(bodies)).join('')).not.toMatch(/hidden-/u);
  await page.context().close();
});

test.skipIf(!dbUrl)('a rejected key is marked, and Update key replaces it', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const page = await openSandboxes(owner.email);
  const dialog = page.getByRole('dialog');
  await useButtons(page).first().click();
  await dialog.getByLabel('API key').fill('hidden-old-key');
  await dialog.getByRole('button', { name: 'Use E2B' }).click();
  await dialog.waitFor({ state: 'detached' });
  await stack.rejectKey(owner.organizationId);
  await page.reload();
  await page.getByText('Key rejected', { exact: true }).waitFor();

  await page.getByRole('button', { name: 'Update key' }).click();
  await dialog.getByLabel('API key').fill('hidden-new-key');
  await dialog.getByRole('button', { name: 'Update key' }).click();
  await dialog.waitFor({ state: 'detached' });
  await expect.poll(() => page.getByText('Key rejected', { exact: true }).count()).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)('a member sees the sandboxes as View only', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const page = await openSandboxes(await stack.addMember(owner.organizationId));
  await page.getByText('View only').waitFor();
  await page.getByText('SlashInfra').waitFor();
  expect(await useButtons(page).count()).toBe(0);
  await page.context().close();
});
