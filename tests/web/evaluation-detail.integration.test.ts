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

const longValue = `${'Tokens authenticate the CLI. '.repeat(8)}Rotate them every 90 days.`;
const evaluationConfig = {
  name: 'Inventory detail',
  company: {
    id: 'inventory',
    name: 'Inventory, Inc.',
    product: { id: 'inventory-cli', name: 'Inventory CLI' },
  },
  source: { kind: 'npm', package: 'inventory-cli', version: '0.3.2' },
  interface: { kind: 'cli', command: 'inventory' },
  agents: {
    trials: [
      { kind: 'codex', model: 'model-a', auth: { kind: 'chatgpt-plan' } },
      { kind: 'claude', model: 'model-b', auth: { kind: 'claude-plan' } },
    ],
  },
  scenarios: [
    {
      id: 'list-items',
      prompt: 'List the items in stock.',
      requirements: [
        {
          id: 'read-tokens',
          kind: 'cli',
          match: { any_of: [{ prefix: ['inventory', 'items', 'list'] }] },
          expect: { exit_code: 0, output_contains: [longValue] },
        },
      ],
      expectations: [{ id: 'task-outcome', text: 'Gives the list of items.' }],
    },
    {
      id: 'add-item',
      prompt: 'Add a new item called widget.',
      expectations: [{ id: 'item-added', text: 'Adds the widget.' }],
    },
  ],
};

/** The app has no sign-in form yet: sign in with the Better Auth call, create the evaluation as the member does. */
const signIn = (page: Page, email: string) =>
  page.evaluate(
    async ({ api, email, password }) =>
      (
        await fetch(`${api}/api/auth/sign-in/email`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
      ).status,
    { api: apiOrigin, email, password },
  );

const signInAndCreateEvaluation = async (page: Page, email: string, organizationId: string) => {
  await signIn(page, email);
  return page.evaluate(
    async ({ api, organizationId, config }) => {
      const response = await fetch(`${api}/v1/orgs/${organizationId}/evaluations`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      return { status: response.status, body: await response.text() };
    },
    { api: apiOrigin, organizationId, config: evaluationConfig },
  );
};

test.skipIf(!dbUrl)('an evaluation opens with its header and its scenarios', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${appOrigin}/sign-in`);
  const created = await signInAndCreateEvaluation(page, member.email, member.organizationId);
  expect(created.status, created.body).toBe(201);
  const id = /"id":"([0-9a-f-]{36})"/u.exec(created.body)?.[1];
  expect.assert(id);

  await page.goto(`${appOrigin}/evaluations/${id}`);
  await page.getByRole('heading', { name: 'Inventory detail' }).waitFor();
  expect(await page.getByText('2 scenarios').count()).toBe(1);
  expect(await page.getByText('inventory v0.3.2').count()).toBe(1);
  expect(await page.getByText('Codex, Claude Code').count()).toBe(1);
  expect(await page.getByRole('tab', { name: 'Executions' }).count()).toBe(1);
  await page.getByText('List the items in stock.').waitFor();
  expect(await page.getByText('Gives the list of items.').count()).toBe(1);

  // A long value is cut short on the canvas and shown whole in a dialog.
  await page.getByRole('button', { name: 'Show the full output value' }).click();
  expect(await page.getByRole('dialog').getByText('Rotate them every 90 days.').count()).toBe(1);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'add-item' }).click();
  await page.getByText('Add a new item called widget.').waitFor();

  await page.getByRole('button', { name: 'Fullscreen' }).click();
  await page.getByRole('dialog', { name: 'Scenario canvas' }).waitFor();
  expect(
    await page
      .getByRole('dialog', { name: 'Scenario canvas' })
      .getByText('Add a new item called widget.')
      .count(),
  ).toBe(1);
  await page.getByRole('button', { name: 'Exit fullscreen' }).click();
  await page.getByRole('dialog', { name: 'Scenario canvas' }).waitFor({ state: 'detached' });
  await context.close();
});

test.skipIf(!dbUrl)(
  'the header shows the newest execution: status mark and last-executed time',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId);
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.goto(`${appOrigin}/sign-in`);
    await signIn(page, member.email);
    await page.goto(`${appOrigin}/evaluations/${run.evaluationId}`);
    await page.getByText(/^Last executed /u).waitFor();
    expect(
      await page
        .getByRole('img', {
          name: /^(Passed|Failed|Mixed results|Unavailable)/u,
        })
        .count(),
    ).toBe(1);
    await context.close();
  },
);
