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
  // The list is a tab of Evaluations: the nav item leads there and stays selected.
  await page.goto(`${appOrigin}/evaluations`);
  await page.getByRole('tab', { name: 'Executions' }).click();
  await page.waitForURL(`${appOrigin}/executions`);
  const navigation = page.getByRole('navigation', { name: 'Main' });
  const item = navigation.getByRole('link', { name: 'Evaluations' });
  await expect.poll(() => item.getAttribute('aria-current')).toBe('page');
  expect(await navigation.getByRole('link', { name: 'Executions' }).count()).toBe(0);
  // The seeded run is old, outside the default past 7 days.
  await page.getByText('No executions match these filters.').waitFor();
  await page.getByRole('link', { name: 'Clear filters' }).click();
  const row = page.getByRole('link', { name: /Inventory MCP/ });
  await expect.poll(() => row.count()).toBe(1);
  expect(await row.getAttribute('href')).toBe(`/executions/${run.executionId}`);
  // Weeks start on Sunday: the run of Sunday 1 November is in Tuesday's week.
  await page.clock.setFixedTime('2026-11-03T12:00:00Z');
  await page.reload();
  await page.getByRole('heading', { name: 'Earlier this week' }).waitFor();
  // At 900px beside the sidebar the name keeps its width.
  await page.setViewportSize({ width: 900, height: 800 });
  const name = row.getByText('Inventory MCP');
  await expect.poll(async () => (await name.boundingBox())?.width ?? 0).toBeGreaterThan(200);
  await row.click();
  await page.waitForURL(`${appOrigin}/executions/${run.executionId}`);
  await expect.poll(() => item.getAttribute('aria-current')).toBe('page');
});

test.skipIf(!dbUrl)('a run with 4 of 6 trials passed shows the dash on every screen', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, {
    settings: { repetitions: 3 },
    passed: 4,
  });
  const page = await stack.signedInPage(browser, member.email);
  const dash = page.getByRole('img', { name: 'Incomplete', exact: true });
  await page.goto(`${appOrigin}/executions?range=all`);
  await page.getByText('4/6').first().waitFor();
  await dash.waitFor();
  for (const path of [
    `/executions/${run.executionId}`,
    '/evaluations',
    `/evaluations/${run.evaluationId}`,
  ]) {
    await page.goto(`${appOrigin}${path}`);
    await dash.first().waitFor();
    expect(await page.getByRole('img', { name: 'Failed', exact: true }).count()).toBe(0);
  }
});

test.skipIf(!dbUrl)(
  'executions past the first page load on scroll',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const member = await stack.createMember();
    // The API returns 25 executions per page to the list.
    for (let index = 0; index < 26; index += 1) {
      await stack.createFinishedExecution(member.organizationId);
    }
    const page = await stack.signedInPage(browser, member.email);
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto(`${appOrigin}/executions?range=all`);
    const rows = page.getByRole('link', { name: /Inventory MCP/ });
    await expect.poll(() => rows.count(), { timeout: 10_000 }).toBe(25);
    await rows.first().focus();
    await page.keyboard.press('End');
    await expect.poll(() => rows.count(), { timeout: 10_000 }).toBe(26);
    await page.context().close();
  },
  120_000,
);
