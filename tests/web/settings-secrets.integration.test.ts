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

const value = 'synthetic-secret-value-never-shown';

const addSecret = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Add secret' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Value').fill(value);
  await page.getByLabel('Allowed addresses').fill('https://api.example.com, https://example.com');
};

const openMenu = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: item }).click();
};

test.skipIf(!dbUrl)(
  'an admin adds, edits and deletes a secret; a member only reads the names',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const owner = await stack.createMember();
    const page = await stack.signedInPage(browser, owner.email);
    const bodies: string[] = [];
    page.on('response', (response) => {
      if (response.url().includes('/secrets')) {
        void response.text().then(
          (text) => bodies.push(text),
          () => undefined,
        );
      }
    });
    const dialog = page.getByRole('dialog');
    await page.goto(`${appOrigin}/settings/secrets`);
    await expect.poll(() => page.getByText('No secrets yet').count()).toBe(1);
    expect(await page.getByText('malm secrets add NAME').count()).toBe(1);

    await addSecret(page, 'stripe-test-key');
    await dialog.getByRole('button', { name: 'Save secret' }).click();
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => page.getByText('stripe-test-key').count()).toBe(1);

    await addSecret(page, 'stripe-test-key');
    await expect
      .poll(() => dialog.getByRole('alert').textContent())
      .toBe('stripe-test-key exists. Edit it instead.');
    expect(await dialog.getByRole('button', { name: 'Save secret' }).isDisabled()).toBe(true);
    // The API's own refusal reaches the dialog.
    await dialog.getByLabel('Name').fill('STRIPE');
    await dialog.getByRole('button', { name: 'Save secret' }).click();
    await expect.poll(() => dialog.getByRole('alert').count()).toBe(1);
    await dialog.getByLabel('Name').fill('bad-address');
    for (const address of ['mcp.example.com', 'https://mcp.example.com/mcp']) {
      await dialog.getByLabel('Allowed addresses').fill(address);
      await dialog.getByRole('button', { name: 'Save secret' }).click();
      await expect
        .poll(() => dialog.getByRole('alert').textContent())
        .toBe(
          'Give an exact HTTPS origin such as https://mcp.example.com, with no path or trailing slash.',
        );
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await openMenu(page, 'Edit value');
    await dialog.getByLabel('New value').fill(`${value}-2`);
    await dialog.getByRole('button', { name: 'Save value' }).click();
    await expect.poll(() => dialog.count()).toBe(0);

    const memberPage = await stack.signedInPage(
      browser,
      await stack.addMember(owner.organizationId),
    );
    await memberPage.goto(`${appOrigin}/settings/secrets`);
    await expect.poll(() => memberPage.getByText('stripe-test-key').count()).toBe(1);
    expect(await memberPage.getByText('View only').count()).toBe(1);
    expect(await memberPage.getByRole('button', { name: /Add secret|More/ }).count()).toBe(0);

    await openMenu(page, 'Delete');
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect.poll(() => page.getByText('No secrets yet').count()).toBe(1);
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.join('\n')).not.toContain(value);
    await page.context().close();
    await memberPage.context().close();
  },
);
