import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { config as fixtureConfig } from '../../apps/evals/src/execution/rerun.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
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
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

/** Creates an evaluation through the real API with the signed-in session. */
const createEvaluation = (page: Page, organizationId: string, name: string) =>
  page.evaluate(
    async ({ api, organizationId, body }) =>
      (
        await fetch(`${api}/v1/orgs/${organizationId}/evaluations`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body,
        })
      ).status,
    {
      api: apiOrigin,
      organizationId,
      body: JSON.stringify({ name, config: { ...fixtureConfig, evaluation_id: undefined, name } }),
    },
  );

test.skipIf(!dbUrl)('the list shows seeded evaluations and search narrows it', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  expect(await createEvaluation(page, member.organizationId, 'Checkout agent')).toBe(201);
  expect(await createEvaluation(page, member.organizationId, 'Billing agent')).toBe(201);
  await page.goto(`${appOrigin}/evaluations`);
  await expect.poll(() => page.getByRole('link', { name: 'Checkout agent' }).count()).toBe(1);
  expect(await page.getByRole('link', { name: 'Billing agent' }).count()).toBe(1);
  expect(await page.getByText('Never run').count()).toBe(2);
  expect(await page.getByRole('tablist').getByRole('tab', { name: 'Executions' }).count()).toBe(1);

  await page.getByRole('searchbox', { name: 'Search evaluations' }).fill('checkout');
  await page.keyboard.press('Enter');
  await page.waitForURL(`${appOrigin}/evaluations?q=checkout`);
  await expect
    .poll(async () => [
      await page.getByRole('link', { name: 'Checkout agent' }).count(),
      await page.getByRole('link', { name: 'Billing agent' }).count(),
    ])
    .toStrictEqual([1, 0]);

  await page.getByRole('searchbox', { name: 'Search evaluations' }).fill('nothing like it');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.getByText('No evaluations match “nothing like it”.').count())
    .toBe(1);
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect.poll(() => page.getByRole('link', { name: /agent/ }).count()).toBe(2);
  await page.context().close();
});

test.skipIf(!dbUrl)('a fresh organization sees the empty state', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  await page.goto(`${appOrigin}/evaluations`);
  await expect
    .poll(() => page.getByText('Hill climbing your product experience for agents').count())
    .toBe(1);
  // The empty state fills the inset card without a scrollbar.
  expect(
    await page.evaluate(
      "document.querySelector('main').scrollHeight - document.querySelector('main').clientHeight",
    ),
  ).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)(
  'scrolling to the end of the list loads the next page of evaluations',
  async () => {
    expect.assert(stack && browser);
    const member = await stack.createMember();
    const page = await stack.signedInPage(browser, member.email);
    // The API returns 25 evaluations per page by default.
    for (let index = 0; index < 26; index += 1) {
      expect(
        await createEvaluation(page, member.organizationId, `Evaluation ${String(index)}`),
      ).toBe(201);
    }
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto(`${appOrigin}/evaluations`);
    const rows = page.getByRole('link', { name: /^Evaluation / });
    await expect.poll(() => rows.count(), { timeout: 10_000 }).toBe(25);
    // Keyboard scrolling: focusing a row and pressing End reaches the end of the list.
    await rows.first().focus();
    await page.keyboard.press('End');
    await expect.poll(() => rows.count(), { timeout: 10_000 }).toBe(26);

    // A screen taller than the first page loads the next one without any scrolling.
    await page.setViewportSize({ width: 1280, height: 3000 });
    await page.reload();
    await expect.poll(() => rows.count(), { timeout: 10_000 }).toBe(26);
    await page.context().close();
  },
);

test.skipIf(!dbUrl)('a row shows the same verdict mark as the evaluation header', async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId);
  const page = await stack.signedInPage(browser, member.email);
  const mark = page.getByRole('img', { name: /^(Passed|Failed|Incomplete|No verdict)/u });
  await page.goto(`${appOrigin}/evaluations/${run.evaluationId}`);
  await page.getByText(/^Last executed /u).waitFor();
  const headerMark = await mark.getAttribute('aria-label');

  await page.goto(`${appOrigin}/evaluations`);
  await page.getByText(/^Last executed /u).waitFor();
  expect(headerMark).not.toBeNull();
  expect(await mark.getAttribute('aria-label')).toBe(headerMark);
  await page.context().close();
});
