import { chromium, type Browser } from 'playwright';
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
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const signedInPage = async (email: string) => {
  expect.assert(browser);
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${appOrigin}/sign-in`);
  const status = await page.evaluate(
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
  expect(status).toBe(200);
  return page;
};

test.skipIf(!dbUrl)('a finished execution shows its grid and downloads the results', async () => {
  expect.assert(stack);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, { state: 'done' });
  const page = await signedInPage(member.email);

  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expect.poll(() => page.getByText('0/2 passed').count()).toBe(1);
  const cells = page.locator(`a[href^="/executions/${run.executionId}/trials/"]`);
  expect(await cells.count()).toBe(2);
  expect(await cells.first().innerText()).toContain('0/1');
  await page.getByRole('textbox', { name: 'Search scenarios' }).fill('nothing-matches');
  await expect.poll(() => cells.count()).toBe(0);
  await page.getByRole('textbox', { name: 'Search scenarios' }).fill('scenario');
  await expect.poll(() => cells.count()).toBe(2);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download results' }).click();
  expect((await download).suggestedFilename()).toBe(`results-${run.executionId}.json`);
});

test.skipIf(!dbUrl)('a running execution shows its progress and a cell per trial', async () => {
  expect.assert(stack);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, { state: 'running' });
  const page = await signedInPage(member.email);

  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expect.poll(() => page.getByText('Running: 0 of 2 trials done').count()).toBe(1);
  const cells = page.locator(`a[href^="/executions/${run.executionId}/trials/"]`);
  await expect.poll(() => cells.count()).toBe(2);
  expect(await cells.first().innerText()).toContain('0 of 1');
  expect(await page.getByRole('button', { name: 'Download results' }).count()).toBe(0);
});
