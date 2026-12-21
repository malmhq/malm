import { chromium, type Browser, type Page } from 'playwright';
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

/** Better Auth calls from the app's own origin, so the session cookie is set for the API host. */
const authPost = (page: Page, path: string, body: object) =>
  page.evaluate(
    async ({ api, path, body }) =>
      (
        await fetch(`${api}/api/auth/${path}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).status,
    { api: apiOrigin, path, body },
  );

test.skipIf(!dbUrl)(
  "an evaluation's executions tab lists its execution under its date, linked to the execution",
  async () => {
    expect.assert(stack && browser);
    const member = await stack.createMember();
    const run = await stack.createFinishedExecution(member.organizationId);
    // The seeded execution was created at 2026-11-01T00:00:00Z; pin the zone so its date is stable.
    const context = await browser.newContext({ ignoreHTTPSErrors: true, timezoneId: 'UTC' });
    const page = await context.newPage();
    await page.goto(`${appOrigin}/`);
    expect(await authPost(page, 'sign-in/email', { email: member.email, password })).toBe(200);
    await page.goto(`${appOrigin}/evaluations/${run.evaluationId}/executions`);
    await page.getByRole('heading', { name: 'Nov 1, 2026' }).waitFor();
    const link = page.getByRole('link').filter({ hasText: 'Inventory MCP' });
    expect(await link.getAttribute('href')).toBe(`/executions/${run.executionId}`);
    await context.close();
  },
);
