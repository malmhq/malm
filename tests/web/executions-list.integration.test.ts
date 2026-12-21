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

test.skipIf(!dbUrl)("/executions lists the organization's executions", async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  await stack.seedExecution(member.organizationId, 'Checkout flow');
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${appOrigin}/`);
  // Sign-in leaves no active organization; D1's layout picks one, until then the test sets it.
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
  await page.goto(`${appOrigin}/executions`);
  await expect.poll(() => page.getByText('Checkout flow').count()).toBe(1);
  await expect.poll(() => page.getByText('queued').count()).toBe(1);
});
