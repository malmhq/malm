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

test.skipIf(!dbUrl)('a new person signs up with the code from their email', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const email = `new-${String(Date.now())}@sign-in-test.example`;
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  // An off-origin redirect is ignored: the person still lands on evaluations.
  await page.goto(`${appOrigin}/sign-in?redirect=//evil.test/x`);

  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  expect(await page.getByText(email).count()).toBe(1);

  await page.getByLabel('Code').fill('000000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('alert').waitFor();
  expect(await page.getByRole('alert').textContent()).toBe('That code does not match.');

  const mail = stack.mail.find((message) => message.to.includes(email));
  const code = mail?.text?.match(/\b(\d{6})\b/u)?.[1];
  expect.assert(code);
  // `fill` cannot replace a full code field: select the rejected code by key, then type over it.
  await page.getByLabel('Code').press('ControlOrMeta+a');
  await page.keyboard.insertText(code);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(`${appOrigin}/evaluations`);
});

test.skipIf(!dbUrl)('a deep link signed out comes back after sign-in', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const member = await stack.createMember();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${appOrigin}/executions`);
  await page.waitForURL(`${appOrigin}/sign-in?redirect=%2Fexecutions`);

  await page.getByLabel('Email').fill(member.email);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  const mail = stack.mail.find((message) => message.to.includes(member.email));
  const code = mail?.text?.match(/\b(\d{6})\b/u)?.[1];
  expect.assert(code);
  await page.getByLabel('Code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(`${appOrigin}/executions`);
});
