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
  stack = await startWebAppStack({ mail: false });
  browser = await chromium.launch({ args: stack.browserArgs });
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

test.skipIf(!dbUrl)(
  'on a server with no mail, an invited new person creates an account and joins',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const invite = await stack.createInvitation({ newPerson: true });
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.goto(`${appOrigin}/accept-invitation?id=${invite.invitationId}`);
    await page.getByRole('heading', { name: 'Create your account' }).waitFor();
    await page.getByLabel('Name').fill('New Person');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL(`${appOrigin}/evaluations`);
    const session = await page.evaluate(
      async (api) =>
        (await fetch(`${api}/api/auth/get-session`, { credentials: 'include' })).text(),
      apiOrigin,
    );
    expect(session).toContain(`"email":"${invite.inviteeEmail}"`);
    expect(session).toContain(`"activeOrganizationId":"${invite.organizationId}"`);
  },
);
