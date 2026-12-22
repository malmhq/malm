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
  // The last tool step with a response is the current one and shows it.
  await expect.poll(() => page.getByText('item-a').count()).toBe(1);
});

test.skipIf(!dbUrl)(
  'the trace marks a failed check and pages through the repetitions',
  async () => {
    expect.assert(stack && browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId, {
      settings: { repetitions: 2 },
      reviews: [{ expectation_id: 'answer', grade: 'failed', explanation: '<b>Wrong URL</b>' }],
    });
    const trialId = run.trialIds[0];
    expect.assert(trialId);
    const page = await stack.signedInPage(browser, member.email);
    await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${trialId}/trace`);
    await page.getByText('Expectation failed: answer').waitFor();
    // The reviewer's words are untrusted: shown as typed, never as markup.
    await page.getByText('Independent reviewer: <b>Wrong URL</b>').waitFor();
    expect(await page.getByRole('button', { name: 'Previous trial' }).isDisabled()).toBe(true);
    await page.getByRole('link', { name: 'Next trial' }).click();
    await page.getByText('Trial 2 of 2').waitFor();
    expect(await page.getByRole('button', { name: 'Next trial' }).isDisabled()).toBe(true);
    expect(page.url()).toContain('/trace');
  },
);
