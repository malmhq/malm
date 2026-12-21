/**
 * The web app the API image serves: `malm server up` gives the same origin the
 * app, a `/config.json`, the app for page routes, and still JSON for `/v1`.
 * A real browser opens the server URL; no account or model is involved.
 */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';

import { startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

let stack: Stack;
let browser: Browser;
let started = false;

beforeAll(async () => {
  stack = await startStack();
  started = true;
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
  if (started) {
    await stack.dispose();
  }
});

test('5.1 the server URL opens the web app, which sends a signed-out visitor to its sign-in route', async () => {
  const page = await browser.newPage();
  await page.goto(stack.account.origin);
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  expect(new URL(page.url()).pathname).toBe('/sign-in');
});

test('5.2 a deep page route returns the app, not a 404', async () => {
  const response = await fetch(`${stack.account.origin}/evaluations/anything`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/html');
  expect(await response.text()).toContain('<div id="root"></div>');
});

test('5.3 /config.json is served and names no other API address', async () => {
  const response = await fetch(`${stack.account.origin}/config.json`);
  expect(response.status).toBe(200);
  expect(await response.json()).toStrictEqual({});
});

test('5.4 an unknown /v1 path is still the API JSON 404', async () => {
  const response = await fetch(`${stack.account.origin}/v1/does-not-exist`);
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
});
