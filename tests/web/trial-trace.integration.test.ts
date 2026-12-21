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

test.skipIf(!dbUrl)("a finished trial's trace tab shows its trace", async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId);
  const trialId = run.trialIds[0];
  expect.assert(trialId);
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${trialId}/trace`);
  await expect.poll(() => page.getByText('I will inspect the inventory.').count()).toBe(1);
  expect(await page.getByText('inventory list').count()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Show response' }).click();
  await expect.poll(() => page.getByText('item-a').count()).toBe(1);
});
