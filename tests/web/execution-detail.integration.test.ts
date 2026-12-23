import { readFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { resultsSchema } from './execution-detail.schema.ts';
import {
  apiOrigin,
  appOrigin,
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
    // The fixture's trial that ran has no grade either, so it reads No verdict too.
    expect(await page.locator('section').getByRole('img', { name: label }).count()).toBe(
      label === 'No verdict' ? 2 : 1,
    );
    expect(await page.getByText('0/1').count()).toBe(1);
    expect(await page.getByRole('alert').count()).toBe(0);
  },
);

test.skipIf(!dbUrl)(
  'the grid keeps long names off the results and marks an ungraded cell neutral',
  async () => {
    expect.assert(stack && browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId, { state: 'done' });
    const page = await stack.signedInPage(browser, member.email);
    const path = `/v1/orgs/${member.organizationId}/executions/${run.executionId}/results`;
    const results: unknown = await page.evaluate(
      async (url) => await (await fetch(url, { credentials: 'include' })).json(),
      `${apiOrigin}${path}`,
    );
    const rewritten = resultsSchema.parse(results);
    const { execution } = rewritten;
    const [first, second] = execution.trials;
    expect.assert(first && second);
    const scenario = `a-scenario-with-a-very-long-unbroken-name-${'x'.repeat(40)}`;
    const model = `a-provider/a-very-long-model-name-${'y'.repeat(30)}`;
    // The first trial gets no verdict: the server then calls its cell failed.
    first.result = 'ungradable';
    first.grade_status = 'available';
    second.result = 'failed';
    second.grade_status = 'available';
    for (const cell of execution.cells) {
      cell.status = 'failed';
      cell.trials_passed = 0;
    }
    const answer = JSON.stringify(rewritten)
      .replaceAll(`"${first.model}"`, `"${model}"`)
      .replaceAll(`"${first.scenario_id}"`, `"${scenario}"`);
    await page.route(`**${path}`, async (route) => {
      await route.fulfill({
        body: answer,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': appOrigin,
          'access-control-allow-credentials': 'true',
        },
      });
    });

    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto(`${appOrigin}/executions/${run.executionId}`);
    const cells = page.locator(`a[href^="/executions/${run.executionId}/trials/"]`);
    await expect.poll(() => cells.count()).toBe(2);
    const name = await page.getByText(scenario, { exact: true }).boundingBox();
    const cell = await cells.first().boundingBox();
    expect.assert(name && cell);
    expect(name.x + name.width).toBeLessThanOrEqual(cell.x);
    expect(await cells.first().getByRole('img', { name: 'No verdict' }).count()).toBe(1);
    expect(await cells.last().getByRole('img', { name: 'Failed' }).count()).toBe(1);
    // The agent marks keep 16px beside a long model name, in the header and on phone rows.
    const marks = () =>
      page.evaluate(
        `[...document.querySelectorAll('img[src^="data:image/svg"]')].filter((mark) => mark.closest('main') && mark.getClientRects().length > 0).map((mark) => mark.clientWidth + 'x' + mark.clientHeight)`,
      );
    await expect.poll(marks).toStrictEqual(['16x16', '16x16']);
    await page.setViewportSize({ width: 390, height: 800 });
    await expect.poll(marks).toStrictEqual(['16x16', '16x16']);
    await page.setViewportSize({ width: 900, height: 800 });

    // Over a cell only the cell is shaded; over the name the row is.
    const background = () =>
      page.evaluate(
        `getComputedStyle(document.querySelector('a[href*="/trials/"]').parentElement).backgroundColor`,
      );
    await page.getByText(scenario, { exact: true }).hover();
    await expect.poll(background).not.toBe('rgba(0, 0, 0, 0)');
    await cells.first().hover();
    await expect.poll(background).toBe('rgba(0, 0, 0, 0)');
    await page.context().close();
  },
);
