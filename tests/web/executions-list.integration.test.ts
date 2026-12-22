import { chromium, type Browser } from 'playwright';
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

test.skipIf(!dbUrl)("/executions lists the organization's executions", async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId);
  const page = await stack.signedInPage(browser, member.email);
  // The seeded run is old, outside the default past 7 days.
  await page.goto(`${appOrigin}/executions`);
  await page.getByText('No executions match these filters.').waitFor();
  await page.getByRole('link', { name: 'Clear filters' }).click();
  const row = page.getByRole('link', { name: /Inventory MCP/ });
  await expect.poll(() => row.count()).toBe(1);
  expect(await row.getAttribute('href')).toBe(`/executions/${run.executionId}`);
});
