import { sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { savePlanLogin } from '../support/plan-login.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  apiOrigin,
  appOrigin,
  password,
  startWebAppStack,
  type WebAppStack,
} from './web-app-stack.fixture.ts';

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

/** A signed-in admin opens the address the CLI prints: the API's, whatever serves the app. */
const open = async (email: string, path: string) => {
  expect.assert(stack);
  expect.assert(browser);
  const page = await stack.signedInPage(browser, email);
  await page.goto(`${apiOrigin}${path}`);
  return page;
};

const closeDialog = async (page: Page) => {
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
};

test.skipIf(!dbUrl)(
  'each link opens its own dialog, and closing it cleans the address',
  async () => {
    expect.assert(stack);
    const owner = await stack.createMember();

    const providers = await open(owner.email, '/settings/ai-providers?connect=openai');
    await providers.getByRole('dialog', { name: 'Connect OpenAI' }).waitFor();
    await closeDialog(providers);
    expect(providers.url()).toBe(`${appOrigin}/settings/ai-providers`);
    await providers.context().close();

    const sandboxes = await open(owner.email, '/settings/sandboxes?connect=e2b');
    const e2b = sandboxes.getByRole('dialog', { name: 'Use E2B' });
    await e2b.getByLabel('API key').fill('hidden-key');
    await e2b.getByRole('button', { name: 'Use E2B' }).click();
    await e2b.waitFor({ state: 'detached' });
    await expect.poll(() => sandboxes.url()).toBe(`${appOrigin}/settings/sandboxes`);
    // Saved now: the same link asks for nothing.
    await sandboxes.goto(`${apiOrigin}/settings/sandboxes?connect=e2b`);
    await sandboxes.getByText('Active', { exact: true }).waitFor();
    expect(await sandboxes.getByRole('dialog').count()).toBe(0);
    await sandboxes.context().close();

    const secrets = await open(owner.email, '/settings/secrets?add=example-api');
    const add = secrets.getByRole('dialog', { name: 'Add secret' });
    await add.waitFor();
    expect(await add.getByLabel('Name').inputValue()).toBe('example-api');
    await closeDialog(secrets);
    expect(secrets.url()).toBe(`${appOrigin}/settings/secrets`);
    await secrets.context().close();
  },
);

test.skipIf(!dbUrl)('a plan login that needs a new sign-in opens its sign-in', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  await savePlanLogin(stack.admin, owner.organizationId, 'chatgpt-plan');
  await stack.admin.execute(
    sql`UPDATE malm.secrets SET sign_in_required_at=now() WHERE org_id=${owner.organizationId}::uuid`,
  );
  const page = await open(owner.email, '/settings/ai-providers?connect=openai');
  await page.getByRole('dialog', { name: 'Sign in with ChatGPT' }).waitFor();
  // Behind the dialog the row reads as an expired login, not a connected one.
  await page.goto(`${apiOrigin}/settings/ai-providers`);
  await page.getByText(/^Login expired [A-Z][a-z]{2} \d+$/u).waitFor();
  await page.getByRole('button', { name: 'Reconnect' }).waitFor();
  await page.context().close();
});

// This server has no Claude browser sign-in, so the page has no way to fix that login.
test.skipIf(!dbUrl)(
  'a dead Claude plan login reads as before where only the CLI can fix it',
  async () => {
    expect.assert(stack);
    const owner = await stack.createMember();
    await savePlanLogin(stack.admin, owner.organizationId, 'claude-plan');
    await stack.admin.execute(
      sql`UPDATE malm.secrets SET sign_in_required_at=now() WHERE org_id=${owner.organizationId}::uuid`,
    );
    const page = await open(owner.email, '/settings/ai-providers?connect=anthropic');
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByText(/^Connected [A-Z][a-z]{2} \d+$/u).waitFor();
    expect(await page.getByRole('button', { name: 'Reconnect' }).count()).toBe(0);
    expect(await page.getByRole('dialog').count()).toBe(0);
    await page.context().close();
  },
);

test.skipIf(!dbUrl)('a person who is not signed in lands on the same dialog', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const owner = await stack.createMember();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${apiOrigin}/settings/secrets?add=example-api`);
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('dialog', { name: 'Add secret' }).waitFor();
  await context.close();
});

test.skipIf(!dbUrl)('a member gets no dialog from a link', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const page = await open(
    await stack.addMember(owner.organizationId),
    '/settings/ai-providers?connect=openai',
  );
  await page.getByText('View only').waitFor();
  expect(await page.getByRole('dialog').count()).toBe(0);
  await page.context().close();
});
