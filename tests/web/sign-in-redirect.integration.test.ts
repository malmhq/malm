import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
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

test.skipIf(!dbUrl)(
  'a report link on the API address is followed; any other full URL is not',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const member = await stack.createMember();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const signInTo = async (redirect: string) => {
      const page = await context.newPage();
      await page.goto(`${appOrigin}/sign-in?redirect=${encodeURIComponent(redirect)}`);
      await page.getByLabel('Email').fill(member.email);
      await page.getByRole('button', { name: 'Continue with email' }).click();
      await page.getByRole('heading', { name: 'Check your email' }).waitFor();
      const mail = stack?.mail.findLast((message) => message.to.includes(member.email));
      const code = mail?.text?.match(/\b(\d{6})\b/u)?.[1];
      expect.assert(code);
      await page.getByLabel('Code').fill(code);
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.waitForURL(/\/evaluations$|\/v1\//u);
      return page.url();
    };
    expect(await signInTo('https://evil.test/v1/orgs/x/reports/y')).toBe(
      `${appOrigin}/evaluations`,
    );
    expect(await signInTo('//evil.test/x')).toBe(`${appOrigin}/evaluations`);
    expect(await signInTo('/\\evil.test/x')).toBe(`${appOrigin}/evaluations`);
    // The code-send rate limit is 3 per minute per address; wait for the window to reset.
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    expect(await signInTo(`${apiOrigin}/v1/orgs/x/reports/y`)).toBe(
      `${apiOrigin}/v1/orgs/x/reports/y`,
    );
  },
  120_000,
);
