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

test.skipIf(!dbUrl)(
  'a finished trial opens with its time and its checks in verdict groups',
  async () => {
    expect.assert(stack && browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId);
    const page = await stack.signedInPage(browser, member.email);
    const [trialId] = run.trialIds;
    expect.assert(trialId);
    await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${trialId}`);
    await page.getByText('Time', { exact: true }).waitFor();
    // The run has one trial for each of two agents; the header counts this agent's only.
    expect(await page.getByText('0/1 trials passed').count()).toBe(1);
    expect(await page.getByRole('tab', { name: 'Overview' }).count()).toBe(1);
    expect(await page.getByRole('tab', { name: 'Reviews' }).count()).toBe(1);
    expect(await page.getByRole('tab', { name: 'Trace' }).count()).toBe(1);
    // The fixture's finished trial has no verdict for its one requirement yet, so it is pending.
    const pending = page.getByRole('region', { name: 'pending' });
    expect(await pending.getByRole('heading').innerText()).toBe('Pending (1)');
    expect(await pending.getByText('output', { exact: true }).count()).toBe(1);
    await page.getByRole('tab', { name: 'Reviews' }).click();
    await page.waitForURL(`${appOrigin}/executions/${run.executionId}/trials/${trialId}/reviews`);
    // The time card sits above the tabs, so every tab shows it.
    await page.getByText('Time', { exact: true }).waitFor();
  },
);
