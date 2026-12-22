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
  "an evaluation's executions tab lists its execution under its date, linked to the execution",
  async () => {
    expect.assert(stack && browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId);
    // The seeded execution is dated 2026-11-01, so it sits under "Earlier".
    const page = await stack.signedInPage(browser, member.email);
    await page.goto(`${appOrigin}/evaluations/${run.evaluationId}/executions`);
    await page.getByRole('heading', { name: 'Earlier' }).waitFor();
    const link = page.getByRole('link').filter({ hasText: 'Inventory MCP' });
    expect(await link.getAttribute('href')).toBe(`/executions/${run.executionId}`);
    await page.context().close();
  },
);
