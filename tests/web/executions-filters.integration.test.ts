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
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

test.skipIf(!dbUrl)('search tokens and the time range narrow the executions list', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  await stack.createFinishedExecution(member.organizationId);
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${appOrigin}/`);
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
    { api: apiOrigin, email: member.email, password },
  );
  expect(status).toBe(200);
  await page.goto(`${appOrigin}/executions`);
  const row = page.getByRole('link', { name: /Inventory MCP/ });
  await expect.poll(() => row.count()).toBe(1);

  const search = page.getByPlaceholder(/Search or filter/);
  await search.fill('status:failed');
  await search.press('Enter');
  await expect.poll(() => row.count()).toBe(0);
  expect(new URL(page.url()).searchParams.get('status')).toBe('failed');

  await search.fill('status:completed agent:gemini');
  await search.press('Enter');
  await expect.poll(() => row.count()).toBe(0);
  await page.getByText('No executions match “status:completed agent:gemini”.').waitFor();
  await page.getByRole('link', { name: 'Clear filters' }).click();
  await expect.poll(() => search.inputValue()).toBe('');

  await search.fill('status:completed');
  await search.press('Enter');
  await expect.poll(() => row.count()).toBe(1);

  await page.getByRole('combobox', { name: 'Time range' }).click();
  await page.getByRole('option', { name: 'Past 24 hours' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.has('created_after')).toBe(true);
  // The seeded run is older than a day.
  await expect.poll(() => row.count()).toBe(0);

  await page.getByRole('combobox', { name: 'Time range' }).click();
  await page.getByRole('option', { name: 'All time' }).click();
  await expect.poll(() => row.count()).toBe(1);
});
