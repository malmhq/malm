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

const setupToken = (fill: string) => `sk-ant-oat01-${fill.repeat(90)}`;
const logs: string[] = [];
const planRows = async (organizationId: string) => {
  expect.assert(stack);
  const { rows } = await stack.admin.execute(
    sql`SELECT revision, status, sign_in_required_at IS NOT NULL AS needs FROM malm.secrets
      WHERE org_id=${organizationId}::uuid AND name='claude-plan'`,
  );
  return rows;
};

let stack: WebAppStack | undefined;
let browser: Browser | undefined;

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  stack = await startWebAppStack({
    mail: false,
    logger: { level: 'trace', stream: { write: (line: string) => void logs.push(line) } },
  });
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

// This server has no Claude browser sign-in, so the dialog takes a token from `claude setup-token`.
test.skipIf(!dbUrl)('a Claude plan login is added and renewed with a setup token', async () => {
  expect.assert(stack);
  const owner = await stack.createMember();
  const saved = () =>
    planRows(owner.organizationId).then((rows) =>
      rows.map(({ revision, status, needs }) => ({ revision, status, needs })),
    );
  const page = await open(owner.email, '/settings/ai-providers?connect=anthropic');
  const dialog = page.getByRole('dialog', { name: 'Connect Anthropic' });
  const paste = async (token: string) => {
    await dialog.getByLabel('Setup token').fill(token);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  };
  const savedWith = async (token: string) => {
    await paste(token);
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    expect(page.url()).toBe(`${appOrigin}/settings/ai-providers`);
    expect(await page.content()).not.toContain(token);
  };

  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog
    .getByText('Run claude setup-token in your own terminal, then paste the token it prints.')
    .waitFor();
  expect(await dialog.getByLabel('Setup token').getAttribute('type')).toBe('password');
  // An API key is not a plan token: refused here, as the CLI refuses it, and never repeated.
  await paste('sk-ant-api03-not-a-plan-token');
  await dialog.getByText('The Claude setup token is not valid.').waitFor();
  expect(await dialog.getByText('sk-ant-api03').count()).toBe(0);
  expect(await saved()).toStrictEqual([]);
  await savedWith(setupToken('a'));
  await page.getByText('Claude', { exact: true }).waitFor();

  await stack.admin.execute(
    sql`UPDATE malm.secrets SET sign_in_required_at=now() WHERE org_id=${owner.organizationId}::uuid`,
  );
  await page.goto(`${apiOrigin}/settings/ai-providers`);
  await page.getByText(/^Login expired [A-Z][a-z]{2} \d+$/u).waitFor();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  // A reconnect has no step to go back to, and no provider page to open a tab for.
  await dialog.getByLabel('Setup token').waitFor();
  expect(await dialog.getByRole('button', { name: 'Back' }).count()).toBe(0);
  expect(page.context().pages()).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  // The address the CLI prints opens the same step.
  await page.goto(`${apiOrigin}/settings/ai-providers?connect=anthropic`);
  await savedWith(setupToken('b'));
  await page.getByText(/^Connected [A-Z][a-z]{2} \d+$/u).waitFor();
  expect(await saved()).toStrictEqual([{ revision: 2, status: 'active', needs: false }]);

  // A disconnected login keeps its name, so connecting again replaces that one.
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).first().click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await savedWith(setupToken('c'));
  expect(await saved()).toStrictEqual([{ revision: 4, status: 'active', needs: false }]);

  expect(logs.length).toBeGreaterThan(0);
  expect(logs.join('\n')).not.toContain('sk-ant-oat');
  await page.context().close();
});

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
