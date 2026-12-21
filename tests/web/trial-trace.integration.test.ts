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

test.skipIf(!dbUrl)("a finished trial's trace tab shows its trace", async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const run = await stack.createFinishedExecution(member.organizationId);
  const trialId = run.trialIds[0];
  expect.assert(trialId);
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${appOrigin}/`);
  // There is no sign-in form yet: sign in with the Better Auth call, then pick the organization.
  const statuses = await page.evaluate(
    async ({ api, email, password, organizationId }) => {
      const post = async (path: string, body: object) =>
        (
          await fetch(`${api}/api/auth/${path}`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status;
      return [
        await post('sign-in/email', { email, password }),
        await post('organization/set-active', { organizationId }),
      ];
    },
    { api: apiOrigin, email: member.email, password, organizationId: member.organizationId },
  );
  expect(statuses).toStrictEqual([200, 200]);
  await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${trialId}/trace`);
  await expect.poll(() => page.getByText('I will inspect the inventory.').count()).toBe(1);
  expect(await page.getByText('inventory list').count()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Show response' }).click();
  await expect.poll(() => page.getByText('item-a').count()).toBe(1);
});
