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
      { harness: 'codex', model: 'openai/model-a', auth: { kind: 'chatgpt-plan' } },
      { harness: 'claude', model: 'anthropic/model-b', auth: { kind: 'claude-plan' } },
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

const createEvaluation = (page: Page, organizationId: string, extra = 0) =>
  page.evaluate(
    async ({ api, organizationId, config }) => {
      const response = await fetch(`${api}/v1/orgs/${organizationId}/evaluations`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      return { status: response.status, body: await response.text() };
    },
    {
      api: apiOrigin,
      organizationId,
      config: {
        ...evaluationConfig,
        scenarios: [
          ...evaluationConfig.scenarios,
          ...Array.from({ length: extra }, (_, index) => ({
            id: `extra-${String(index)}`,
            prompt: 'List the items in stock.',
            expectations: [
              { id: `extra-${String(index)}-outcome`, text: 'Gives the list of items.' },
            ],
          })),
        ],
      },
    },
  );

test.skipIf(!dbUrl)('an evaluation opens with its header and its scenarios', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  const created = await createEvaluation(page, member.organizationId);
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

  // Every line on the canvas ends on a node, also across the empty step column.
  const edges = await page.locator('.react-flow__edge').all();
  const edgeIds = await Promise.all(edges.map((edge) => edge.getAttribute('data-id')));
  expect(edgeIds.toSorted()).toStrictEqual(['bottom:1>top:2', 'top:0>bottom:1', 'top:0>top:2']);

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
  await page.context().close();
});

test.skipIf(!dbUrl)(
  'the header shows the newest execution: status mark and last-executed time',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId);
    const page = await stack.signedInPage(browser, member.email);
    await page.goto(`${appOrigin}/evaluations/${run.evaluationId}`);
    await page.getByText(/^Last executed /u).waitFor();
    expect(
      await page
        .getByRole('img', {
          name: /^(Passed|Failed|Incomplete|No verdict)/u,
        })
        .count(),
    ).toBe(1);
    await page.context().close();
  },
);

test.skipIf(!dbUrl)('a long scenario list scrolls by itself', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  const created = await createEvaluation(page, member.organizationId, 15);
  expect(created.status, created.body).toBe(201);
  const id = /"id":"([0-9a-f-]{36})"/u.exec(created.body)?.[1];
  expect.assert(id);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${appOrigin}/evaluations/${id}`);
  const list = page.getByRole('navigation', { name: 'Scenarios' });
  await list.getByRole('button', { name: 'extra-14' }).waitFor();
  const overflow = await page.evaluate(
    `document.querySelector('[aria-label="Scenarios"]').scrollHeight - document.querySelector('[aria-label="Scenarios"]').clientHeight`,
  );
  expect(Number(overflow)).toBeGreaterThan(0);
  await page.context().close();
});
