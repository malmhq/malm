import { readFile } from 'node:fs/promises';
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
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

test.skipIf(!dbUrl)('a finished execution shows its grid and downloads the results', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, { state: 'done' });
  const page = await stack.signedInPage(browser, member.email);

  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expect.poll(() => page.getByText('0/2 passed').count()).toBe(1);
  // The same mark the executions list gives this run.
  const headerMark = page
    .locator('header')
    .getByRole('img', { name: /^(Passed|Failed|Incomplete)$/u });
  const mark = await headerMark.getAttribute('aria-label');
  const cells = page.locator(`a[href^="/executions/${run.executionId}/trials/"]`);
  expect(await cells.count()).toBe(2);
  expect(await cells.first().innerText()).toContain('0/1');
  await page.getByRole('searchbox', { name: 'Search scenarios' }).fill('nothing-matches');
  await expect.poll(() => cells.count()).toBe(0);
  await page.getByRole('searchbox', { name: 'Search scenarios' }).fill('scenario');
  await expect.poll(() => cells.count()).toBe(2);
  // Both files come from the API.
  for (const [item, extension, start] of [
    ['JSON', 'json', '{'],
    ['PDF', 'pdf', '%PDF'],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download results' }).click();
    await page.getByRole('menuitem', { name: item }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`results-${run.executionId}.${extension}`);
    const bytes = await readFile(await file.path());
    expect(bytes.subarray(0, start.length).toString()).toBe(start);
  }
  // A refusal shows the server's own message.
  await page.route('**/results?format=pdf', (route) =>
    route.fulfill({
      status: 503,
      headers: {
        'access-control-allow-origin': appOrigin,
        'access-control-allow-credentials': 'true',
      },
      json: { error: { code: 'PDF_BUSY', message: 'Too many PDFs are being drawn.' } },
    }),
  );
  await page.getByRole('button', { name: 'Download results' }).click();
  await page.getByRole('menuitem', { name: 'PDF' }).click();
  await expect
    .poll(() => page.getByRole('alert').filter({ visible: true }).innerText())
    .toBe('Too many PDFs are being drawn.');
  // The seeded run is older than the list's default past 7 days.
  await page.goto(`${appOrigin}/executions?range=all`);
  await page.getByRole('img', { name: mark ?? '', exact: true }).waitFor();
});

test.skipIf(!dbUrl)('a running execution shows its progress and a cell per trial', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, { state: 'running' });
  const page = await stack.signedInPage(browser, member.email);

  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expect.poll(() => page.getByText('Running: 0 of 2 trials done').count()).toBe(1);
  const cells = page.locator(`a[href^="/executions/${run.executionId}/trials/"]`);
  await expect.poll(() => cells.count()).toBe(2);
  expect(await cells.first().innerText()).toContain('0 of 1');
  expect(await page.getByRole('img', { name: 'Running' }).count()).toBe(3);
  expect(await page.getByRole('button', { name: 'Download results' }).count()).toBe(0);
});

test.skipIf(!dbUrl)('a queued execution says it is queued, not running', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, { state: 'queued' });
  const page = await stack.signedInPage(browser, member.email);

  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expect.poll(() => page.getByRole('img', { name: 'Queued' }).count()).toBe(3);
  expect(await page.getByText(/^Running:/u).count()).toBe(0);
});

test.skipIf(!dbUrl)('finished trials keep the running mark until results are in', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, { state: 'settled' });
  const page = await stack.signedInPage(browser, member.email);

  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  const cells = page.locator(`a[href^="/executions/${run.executionId}/trials/"]`);
  await expect.poll(() => cells.count()).toBe(2);
  expect(await cells.first().innerText()).toContain('1/1');
  expect(await cells.getByRole('img', { name: 'Running' }).count()).toBe(2);
  expect(await page.getByRole('img', { name: 'Passed' }).count()).toBe(0);
});

test.skipIf(!dbUrl).each([
  { seed: { neverStarted: 1 }, label: 'Not run' },
  { seed: { evidenceLost: 1 }, label: 'No verdict' },
])(
  'a trial without evidence is an icon in the grid, not a message: $label',
  async ({ seed, label }) => {
    expect.assert(stack && browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId, {
      state: 'done',
      ...seed,
    });
    const page = await stack.signedInPage(browser, member.email);

    await page.goto(`${appOrigin}/executions/${run.executionId}`);
    await expect.poll(() => page.getByText('0/2 passed').count()).toBe(1);
    // Only the cell that ran links to a trial and shows a count.
    const cells = page.locator(`a[href^="/executions/${run.executionId}/trials/"]`);
    expect(await cells.count()).toBe(1);
    expect(await cells.innerText()).toContain('0/1');
    // The header may carry its own mark, so look outside it.
    expect(await page.locator('section').getByRole('img', { name: label }).count()).toBe(1);
    expect(await page.getByText('0/1').count()).toBe(1);
    expect(await page.getByRole('alert').count()).toBe(0);
  },
);
