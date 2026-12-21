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
  const run = await stack.createFinishedExecution(member.organizationId);
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${appOrigin}/`);
  const statuses = await page.evaluate(
    async ({ api, email, password }) => {
      const post = async (path: string, body: object) =>
        (
          await fetch(`${api}/api/auth/${path}`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status;
      return [await post('sign-in/email', { email, password })];
    },
    { api: apiOrigin, email: member.email, password },
  );
  expect(statuses).toStrictEqual([200]);
  await page.goto(`${appOrigin}/executions`);
  const row = page.getByRole('link', { name: /Inventory MCP/ });
  await expect.poll(() => row.count()).toBe(1);
  expect(await row.getAttribute('href')).toBe(`/executions/${run.executionId}`);
});
