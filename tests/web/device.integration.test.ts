import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { deviceCodeSchema, tokenSchema } from './device.schema.ts';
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

/** Calls the API from the app's own origin, as the browser would. */
const callApi = (page: Page, path: string, body: Record<string, string>) =>
  page.evaluate(
    async ({ api, path, body }) => {
      const response = await fetch(`${api}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    { api: apiOrigin, path, body },
  );

test.skipIf(!dbUrl)(
  'a signed-out user signs in, approves the CLI login and the CLI gets a token',
  async () => {
    expect.assert(browser && stack);
    const member = await stack.createMember();
    const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
    await page.goto(`${appOrigin}/`);

    // The CLI side: start a device login.
    const started = await callApi(page, '/api/auth/device/code', {
      client_id: 'malm-cli',
    });
    expect(started.status).toBe(200);
    const device = deviceCodeSchema.parse(started.body);

    // Signed out: /device sends the user to sign-in and keeps the code in `redirect`.
    await page.goto(`${appOrigin}/device?user_code=${device.user_code}`);
    await page.waitForURL(`${appOrigin}/sign-in?redirect=*`);
    const redirect = new URL(page.url()).searchParams.get('redirect');
    expect.assert(redirect);
    expect(redirect).toBe(`/device?user_code=${device.user_code}`);

    // Signed in, the same link shows the approval card.
    expect(
      (
        await callApi(page, '/api/auth/sign-in/email', {
          email: member.email,
          password,
        })
      ).status,
    ).toBe(200);
    await page.goto(`${appOrigin}${redirect}`);
    await page.getByRole('heading', { name: 'Authorize Malm CLI' }).waitFor();
    await expect.poll(() => page.getByText(member.email).count()).toBe(1);
    await expect
      .poll(() => page.getByText('Check that this code matches the one in your terminal.').count())
      .toBe(1);

    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('heading', { name: 'CLI authorized' }).waitFor();

    const token = await callApi(page, '/api/auth/cli/token', {
      device_code: device.device_code,
      client_id: 'malm-cli',
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    expect({
      status: token.status,
      hasToken: tokenSchema.safeParse(token.body).success,
    }).toStrictEqual({ status: 200, hasToken: true });

    // An all-digit code is not parsed as a number, and no code shows the entry form.
    await page.goto(`${appOrigin}/device?user_code=23456789`);
    await page.getByRole('heading', { name: 'Code not valid' }).waitFor();
    await page.goto(`${appOrigin}/device`);
    await page.getByRole('button', { name: 'Continue' }).waitFor();
  },
);
