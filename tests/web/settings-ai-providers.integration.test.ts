import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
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
  stack = await startWebAppStack();
  browser = await chromium.launch({ args: stack.browserArgs });
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const key = 'sk-ant-api03-synthetic-never-shown';

/** A plan login as the CLI saves it. */
const savePlanLogin = (page: Page, organizationId: string) =>
  page.evaluate(async (url) => {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'claude-plan',
        use: 'plan',
        auth: { type: 'static' },
        destinations: [],
        value: 'synthetic-claude-login',
      }),
    });
    return response.status;
  }, `${apiOrigin}/v1/orgs/${organizationId}/secrets`);

test.skipIf(!dbUrl)(
  'an admin connects a provider by API key and disconnects it with its CLI plan login; a member only looks',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const owner = await stack.createMember();
    const memberEmail = await stack.addMember(owner.organizationId);
    const admin = await stack.signedInPage(browser, owner.email);
    await admin.goto(`${appOrigin}/settings/ai-providers`);
    const connect = admin.getByRole('button', { name: 'Connect', exact: true });
    await expect.poll(() => connect.count()).toBe(4);

    await connect.first().click();
    const dialog = admin.getByRole('dialog', { name: 'Connect Anthropic' });
    await dialog.getByRole('button', { name: /^API key/u }).click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await dialog.getByLabel('API key').fill(key);
    await dialog.getByRole('button', { name: 'Save key' }).click();
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => admin.getByText('API key', { exact: true }).count()).toBe(1);
    await expect.poll(() => admin.getByText(/^Connected [A-Z][a-z]{2} \d+$/u).count()).toBe(1);
    expect(await admin.content()).not.toContain(key);

    expect(await savePlanLogin(admin, owner.organizationId)).toBe(201);
    await admin.reload();
    await expect.poll(() => admin.getByText('Claude', { exact: true }).count()).toBe(1);

    const member = await stack.signedInPage(browser, memberEmail);
    await member.goto(`${appOrigin}/settings/ai-providers`);
    await expect.poll(() => member.getByText('View only').count()).toBe(1);
    await expect.poll(() => member.getByText('Claude', { exact: true }).count()).toBe(1);
    expect(await member.getByRole('button', { name: /^(?:Connect|Disconnect)$/u }).count()).toBe(0);

    // One of the two removals fails: the provider still shows as connected.
    let failed = false;
    await admin.route('**/secrets/*', async (route) => {
      if (route.request().method() === 'DELETE' && !failed) {
        failed = true;
        await route.abort();
        return;
      }
      await route.continue();
    });
    const disconnect = async () => {
      await admin.getByRole('button', { name: 'Disconnect' }).click();
      await admin.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
    };
    await disconnect();
    await expect.poll(() => admin.getByRole('alert').count()).toBe(1);
    expect(await connect.count()).toBe(3);
    expect(await admin.getByText(/^Connected [A-Z][a-z]{2} \d+$/u).count()).toBe(1);

    await disconnect();
    await expect.poll(() => connect.count()).toBe(4);
    await admin.context().close();
    await member.context().close();
  },
);
