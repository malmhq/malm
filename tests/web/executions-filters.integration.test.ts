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

test.skipIf(!dbUrl)('passRate narrows the list and the chip names the p50 time', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  await stack.createFinishedExecution(member.organizationId, { passed: 1 });
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/executions?range=all`);
  const row = page.getByRole('link', { name: /Inventory MCP/ });
  await row.getByText('1m 54s').first().hover();
  await page.getByRole('tooltip', { name: 'p50 time per scenario' }).waitFor();

  const search = page.getByPlaceholder(/Search or filter/);
  await search.fill('passRate:<0.5');
  await search.press('Enter');
  await page.getByText('No executions match “passRate:<0.5”.').waitFor();
  expect(new URL(page.url()).searchParams.get('passRate')).toBe('<0.5');
  await search.fill('passRate:<0.8');
  await search.press('Enter');
  await expect.poll(() => row.count()).toBe(1);
});

test.skipIf(!dbUrl)('the examples focus the search box and hide when they do not fit', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${appOrigin}/executions?range=all`);
  const search = page.getByPlaceholder(/Search or filter/);
  const example = page.getByText('agent:codex');
  const focused = () => page.evaluate("document.activeElement?.getAttribute('aria-label')");
  await example.click();
  await expect.poll(focused).toBe('Search or filter');
  await search.blur();
  // Empty space after the last example.
  const box = await page.locator('search form').boundingBox();
  expect.assert(box);
  await page.mouse.click(box.x + box.width - 8, box.y + box.height / 2);
  await expect.poll(focused).toBe('Search or filter');

  await page.setViewportSize({ width: 900, height: 900 });
  await expect.poll(() => example.isVisible()).toBe(false);
  await page.context().close();
});
