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

test.skipIf(!dbUrl)('search tokens and the time range narrow the executions list', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  await stack.createFinishedExecution(member.organizationId);
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/executions?range=all`);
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
  await expect.poll(() => new URL(page.url()).searchParams.get('range')).toBe('24h');
  // The seeded run is older than a day.
  await expect.poll(() => row.count()).toBe(0);

  await page.getByRole('combobox', { name: 'Time range' }).click();
  await page.getByRole('option', { name: 'All time' }).click();
  await expect.poll(() => row.count()).toBe(1);
});
