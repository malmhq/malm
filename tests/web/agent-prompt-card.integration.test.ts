import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  apiOrigin,
  appOrigin,
  hostedDist,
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
  'sign-in links the terms and privacy, and the agent prompt opens with its copy button',
  async () => {
    expect.assert(browser);
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 375, height: 667 },
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: appOrigin });
    const page = await context.newPage();
    await page.goto(`${appOrigin}/sign-in`);
    expect(await page.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe(
      'https://malmhq.com/terms',
    );
    expect(await page.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe(
      'https://malmhq.com/privacy',
    );
    await page.getByRole('button', { name: 'Let your agent sign up' }).click();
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
  },
);

test.skipIf(!dbUrl)('on Malm Cloud the agent prompt links the Cloud guide', async () => {
  expect.assert(browser);
  const cloudApi = 'https://api.malmhq.com';
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: appOrigin });
  // The same built app, told its API is Malm Cloud's. Nothing leaves the machine.
  await context.route(`${appOrigin}/assets/*.js`, (route) => {
    const file = join(hostedDist, new URL(route.request().url()).pathname);
    const body = readFileSync(file, 'utf8').replaceAll(apiOrigin, cloudApi);
    return route.fulfill({ contentType: 'text/javascript', body });
  });
  await context.route(`${cloudApi}/**`, (route) =>
    route.fulfill({
      headers: {
        'access-control-allow-origin': appOrigin,
        'access-control-allow-credentials': 'true',
      },
      json: route.request().url().endsWith('/auth-options')
        ? { providers: [], emailCode: true, billing: true }
        : null,
    }),
  );
  const page = await context.newPage();
  await page.goto(`${appOrigin}/sign-in?agent=true`);
  const prompt =
    'Onboard me onto Malm: fetch https://malmhq.com/onboarding-cloud.md and follow it. If you can run commands, use curl so you get the text verbatim.';
  await expect.poll(() => page.getByText(prompt, { exact: true }).count()).toBe(1);
  await page.getByRole('button', { name: 'Copy prompt' }).click();
  await expect.poll(() => page.getByRole('button', { name: 'Copied' }).count()).toBe(1);
  expect(await page.evaluate<string>('navigator.clipboard.readText()')).toBe(prompt);
  await context.close();
});
