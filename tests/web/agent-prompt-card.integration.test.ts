import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { appOrigin, startWebAppStack, type WebAppStack } from './web-app-stack.fixture.ts';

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

test.skipIf(!dbUrl)('sign-in shows the agent prompt and the copy button copies it', async () => {
  expect.assert(browser);
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 375, height: 667 },
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: appOrigin });
  const page = await context.newPage();
  await page.goto(`${appOrigin}/sign-in`);
  const prompt =
    'Onboard me onto Malm: fetch https://malmhq.com/onboarding.md and follow it. If you can run commands, use curl so you get the text verbatim.';
  await expect.poll(() => page.getByText(prompt, { exact: true }).count()).toBe(1);
  await page.getByRole('button', { name: 'Copy prompt' }).click();
  await expect.poll(() => page.getByRole('button', { name: 'Copied' }).count()).toBe(1);
  expect(await page.evaluate<string>('navigator.clipboard.readText()')).toBe(prompt);
  expect(
    await page.evaluate<boolean>(
      'document.documentElement.scrollWidth <= document.documentElement.clientWidth',
    ),
  ).toBe(true);
  await context.close();
});
