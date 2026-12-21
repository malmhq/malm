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

test.skipIf(!dbUrl)("a finished trial's reviews tab shows its review", async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId, {
    reviews: [
      {
        expectation_id: 'task-outcome',
        grade: 'failed',
        explanation: 'The final message has no build ID.',
      },
      {
        expectation_id: 'reads-help-first',
        grade: 'passed',
        explanation: 'Ran the help command before deploying.',
      },
    ],
  });
  const [trialId] = run.trialIds;
  expect.assert(trialId);
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${appOrigin}/`);
  await page.evaluate(
    async ({ api, email, password }) =>
      fetch(`${api}/api/auth/sign-in/email`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      }),
    { api: apiOrigin, email: member.email, password },
  );
  await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${trialId}/reviews`);
  const reviews = page.getByRole('list', { name: 'Reviews' });
  await expect
    .poll(() => reviews.getByRole('listitem').allInnerTexts())
    .toStrictEqual([
      'task-outcome\nThe final message has no build ID.',
      'reads-help-first\nRan the help command before deploying.',
    ]);
});
