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

// No mail server, so an invitation shows its link and people join through it.
let stack: WebAppStack | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  stack = await startWebAppStack({ mail: false });
  browser = await chromium.launch({ args: stack.browserArgs });
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const membersPage = async (email: string) => {
  expect.assert(stack);
  expect.assert(browser);
  const page = await stack.signedInPage(browser, email);
  await page.goto(`${appOrigin}/settings/members`);
  await page.getByRole('heading', { name: 'Members' }).waitFor();
  return page;
};

const invite = async (page: Page, email: string) => {
  await page.getByRole('button', { name: 'Invite' }).click();
  await page.getByLabel('Emails').fill(email);
  await page.getByRole('button', { name: 'Send invite' }).click();
};

/** Creates the account the way the invitation's page does. */
const join = async (page: Page, name: string) => {
  const link = await page.getByText('/accept-invitation?id=').textContent();
  const invitationId = new URL(link ?? '').searchParams.get('id');
  const status = await page.evaluate(
    async ([url, body]) =>
      (
        await fetch(url, {
          method: 'POST',
          // Without cookies: the response must not sign the admin out of this page.
          credentials: 'omit',
          headers: { 'content-type': 'application/json' },
          body,
        })
      ).status,
    [
      `${apiOrigin}/api/auth/invitation/register`,
      JSON.stringify({ invitationId, name, password }),
    ] as const,
  );
  expect(status).toBe(200);
};

test.skipIf(!dbUrl)('an admin invites, changes a role, removes and cancels', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const page = await membersPage(owner.email);
  const newcomer = `new-${owner.organizationId}@example.test`;

  await page.getByRole('button', { name: 'Invite' }).click();
  await page.getByRole('dialog').getByText('Role', { exact: true }).click();
  // The list opens with focus inside; closing it leaves the select focused.
  await page.getByRole('option', { name: 'Member' }).waitFor();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => page.evaluate('document.activeElement.labels?.[0]?.textContent'))
    .toBe('Role');
  await page.getByRole('button', { name: 'Cancel' }).click();

  await invite(page, newcomer);
  await expect.poll(() => page.getByText('Invited ').count()).toBe(1);
  await join(page, 'Sara Lind');
  await page.reload();
  const role = page.getByRole('button', { name: `Role of ${newcomer}` });
  await expect.poll(() => role.textContent()).toBe('Member');

  await invite(page, newcomer);
  await expect
    .poll(() => page.getByRole('alert').textContent())
    .toBe(`${newcomer} is already a member.`);
  await page.getByRole('button', { name: 'Cancel' }).click();

  await role.click();
  await page.getByRole('menuitem', { name: 'Admin' }).click();
  await expect.poll(() => role.textContent()).toBe('Admin');

  // The only owner cannot demote themselves: the refusal is one line and nothing changes.
  const own = page.getByRole('button', { name: `Role of ${owner.email}` });
  await own.click();
  await page.getByRole('menuitem', { name: 'Member' }).click();
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await expect
    .poll(() => page.getByRole('alert').textContent())
    .toBe('You cannot leave the organization without an owner');
  expect(await own.textContent()).toBe('Admin');

  await role.click();
  await page.getByRole('menuitem', { name: 'Remove from organization' }).click();
  await page.getByRole('heading', { name: 'Remove Sara Lind?' }).waitFor();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect.poll(() => role.count()).toBe(0);

  await invite(page, `later-${owner.organizationId}@example.test`);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Cancel invite' }).click();
  await expect.poll(() => page.getByRole('heading', { name: 'Pending invites' }).count()).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)('an admin confirms before making themselves a member', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const admin = await stack.addMember(owner.organizationId, 'admin');
  const other = await stack.addMember(owner.organizationId, 'admin');
  const page = await membersPage(admin);
  let changes = 0;
  page.on('request', (request) => {
    changes += request.method() === 'POST' && request.url().endsWith('/update-member-role') ? 1 : 0;
  });
  const own = page.getByRole('button', { name: `Role of ${admin}` });
  const dialog = page.getByRole('dialog', { name: 'Change your role to Member?' });
  const askWithKeyboard = async () => {
    await own.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Admin' }).waitFor();
    await page.keyboard.press('ArrowDown');
    // The menu moves focus a moment after the key.
    const member = page.getByRole('menuitem', { name: 'Member' });
    await member.and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Enter');
    await dialog.waitFor();
  };

  // Someone else's role still changes at once.
  const others = page.getByRole('button', { name: `Role of ${other}` });
  await others.click();
  await page.getByRole('menuitem', { name: 'Member' }).click();
  await expect.poll(() => others.textContent()).toBe('Member');
  expect(changes).toBe(1);

  // Cancel and Escape both keep the role, and nothing is sent.
  await askWithKeyboard();
  await dialog.getByText("You lose admin access right away and can't give it back to").waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect.poll(() => dialog.count()).toBe(0);
  await askWithKeyboard();
  await page.keyboard.press('Escape');
  await expect.poll(() => dialog.count()).toBe(0);
  expect(await own.textContent()).toBe('Admin');
  expect(changes).toBe(1);

  await askWithKeyboard();
  await dialog.getByRole('button', { name: 'Change' }).press('Enter');
  await page.getByText('View only').waitFor();
  expect(await own.count()).toBe(0);
  expect(changes).toBe(2);
  await page.context().close();
});

test.skipIf(!dbUrl)('a member sees the lists as view only', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const member = await stack.addMember(owner.organizationId);
  const page = await membersPage(owner.email);
  await invite(page, `waiting-${owner.organizationId}@example.test`);
  await expect.poll(() => page.getByText('Invited ').count()).toBe(1);
  await page.context().close();

  const readOnly = await membersPage(member);
  await readOnly.getByText('View only').waitFor();
  await expect.poll(() => readOnly.getByText('Invited ').count()).toBe(1);
  expect(await readOnly.getByText('(you)').count()).toBe(1);
  expect(await readOnly.getByRole('button', { name: /^(Invite|More|Role of)/u }).count()).toBe(0);
  await readOnly.context().close();
});

test.skipIf(!dbUrl)('a server with mail never shows the invitation link', async () => {
  const mailed = await startWebAppStack();
  const window = await chromium.launch({ args: mailed.browserArgs });
  try {
    const owner = await mailed.createMember();
    const page = await mailed.signedInPage(window, owner.email);
    await page.goto(`${appOrigin}/settings/members`);
    await invite(page, `mailed-${owner.organizationId}@example.test`);
    await expect.poll(() => page.getByText('Invited ').count()).toBe(1);
    expect(mailed.mail).toHaveLength(1);
    expect(await page.getByText('/accept-invitation').count()).toBe(0);
  } finally {
    await window.close();
    await mailed.close();
  }
});
