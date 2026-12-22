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

/** Joins through the app's own invitation page. */
const openAsInvitee = async (email: string, invitationId: string) => {
  expect.assert(stack);
  expect.assert(browser);
  const page = await stack.signedInPage(browser, email);
  await page.goto(`${appOrigin}/accept-invitation?id=${invitationId}`);
  await page.getByRole('button', { name: 'Accept invite' }).click();
  await page.waitForURL(`${appOrigin}/evaluations`);
  return page;
};

const createKey = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Create key' }).click();
  await page.getByLabel('Name').fill(name);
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

test.skipIf(!dbUrl)('a member reads the keys and is offered no action', async () => {
  expect.assert(stack);
  const invitation = await stack.createInvitation();
  const owner = await openApiKeys(invitation.inviterEmail);
  await createKey(owner, 'CI');
  await owner.context().close();

  const page = await openAsInvitee(invitation.inviteeEmail, invitation.invitationId);
  await page.goto(`${appOrigin}/settings/api-keys`);
  await expect.poll(() => page.getByRole('cell', { name: 'CI', exact: true }).count()).toBe(1);
  await expect.poll(() => page.getByText('View only').count()).toBe(1);
  expect(await page.getByRole('button', { name: /Create key|Actions for/u }).count()).toBe(0);
  await page.context().close();
});
