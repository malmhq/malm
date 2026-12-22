/**
 * The web app the API image serves: `malm server up` gives the same origin the
 * app, a `/config.json`, the app for page routes, and still JSON for `/v1`.
 * A real browser opens the server URL; no account or model is involved.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';

import { startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';
import { identitySchema } from './support/shapes.schema.ts';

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
  await page.getByRole('heading', { name: 'Log in to Malm' }).waitFor();
  expect(new URL(page.url()).pathname).toBe('/sign-in');
});

test('5.2 a deep page route returns the app, not a 404', async () => {
  const response = await fetch(`${stack.account.origin}/evaluations/anything`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/html');
  expect(response.headers.get('x-frame-options')).toBe('DENY');
  expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await response.text()).toContain('<div id="root"></div>');
});

test('5.2b the links already sent (`malm login`, an invitation, sign-in) open the web app, not an API page', async () => {
  for (const path of ['/device?user_code=ABCD-EFGH', '/accept-invitation?id=any', '/sign-in']) {
    const response = await fetch(`${stack.account.origin}${path}`);
    expect({
      path,
      status: response.status,
      app: (await response.text()).includes('<div id="root"></div>'),
    }).toStrictEqual({
      path,
      status: 200,
      app: true,
    });
  }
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

test('5.5 the admin signs in through the served app and /v1 takes the session cookie over http', async () => {
  const { origin, apiKey, home } = stack.account;
  const identity = identitySchema.parse(
    await (
      await fetch(`${origin}/v1/me`, { headers: { authorization: `Bearer ${apiKey ?? ''}` } })
    ).json(),
  );
  const password = (await readFile(join(home, 'server', 'admin-password'), 'utf8')).trim();
  const page = await browser.newPage();
  await page.goto(origin);
  // There is no sign-in form yet: call Better Auth from the app's own page, as its browser does.
  const result = await page.evaluate(
    async ({ email, password, organizationId }) => {
      const signIn = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const list = await fetch(`/v1/orgs/${organizationId}/executions`, { credentials: 'include' });
      return { signIn: signIn.status, list: list.status };
    },
    { email: 'admin@malm.local', password, organizationId: identity.organization.id },
  );
  expect(result).toStrictEqual({ signIn: 200, list: 200 });
});
