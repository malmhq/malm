import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { mintedSchema } from './local-sign-in.schema.ts';
import { password, startWebAppStack, type WebAppStack } from './web-app-stack.fixture.ts';

let stack: WebAppStack | undefined;
let hosted: WebAppStack | undefined;
let published: WebAppStack | undefined;
let browser: Browser | undefined;
const logs: string[] = [];

beforeAll(async () => {
  if (!dbUrl) {
    return;
  }
  stack = await startWebAppStack({
    mail: false,
    loopback: true,
    logger: { stream: { write: (line: string) => logs.push(line) } },
  });
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await stack?.close();
  await hosted?.close();
  await published?.close();
});

const server = () => {
  expect.assert(stack);
  return stack;
};

const mint = async () => {
  const owner = await server().createMember();
  const minted = await server().operator(['sign-in-token', '--org', owner.organizationId]);
  return { owner, token: mintedSchema.parse(minted).output.token };
};

const trade = (token: string, headers: Record<string, string> = {}) =>
  fetch(`${server().apiAddress}/api/auth/local-sign-in`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: server().apiAddress,
      ...headers,
    },
    body: JSON.stringify({ token }),
  });

const sessionOf = async (response: Response) => {
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const session = await fetch(`${server().apiAddress}/api/auth/get-session`, {
    headers: { cookie },
  });
  return session.json();
};

test.skipIf(!dbUrl)('a token signs the owner in once, like a password sign-in', async () => {
  const { owner, token } = await mint();

  const first = await trade(token);
  expect(first.status).toBe(200);
  expect(await sessionOf(first)).toMatchObject({
    user: { id: owner.userId },
    session: { userId: owner.userId },
  });
  // The same cookie attributes as the one a password sets.
  const typed = await fetch(`${server().apiAddress}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: server().apiAddress },
    body: JSON.stringify({ email: owner.email, password }),
  });
  const attributes = (response: Response) =>
    response.headers.getSetCookie().map((value) => value.replace(/=[^;]*/u, ''));
  expect(attributes(first)).toStrictEqual(attributes(typed));

  const again = await trade(token);
  expect(again.status).toBe(401);
  expect(again.headers.getSetCookie()).toStrictEqual([]);
});

test.skipIf(!dbUrl)('it is stored hashed, expires, and is never logged', async () => {
  const { token } = await mint();
  const stored = await server().verificationRows();
  expect(stored.join('')).not.toContain(token);
  expect(stored.length).toBeGreaterThan(0);
  await server().expireVerifications();
  expect((await trade(token)).status).toBe(401);
  expect(logs.join('')).not.toContain(token);
});

test.skipIf(!dbUrl)('another origin or host is refused and does not spend the token', async () => {
  const { token } = await mint();
  for (const headers of [
    { origin: 'http://evil.example' },
    { origin: 'http://127.0.0.1:1' },
    { origin: 'null' },
  ]) {
    expect((await trade(token, headers)).status).toBe(403);
  }
  expect((await trade(token)).status).toBe(200);
});

test.skipIf(!dbUrl)('a locked account stays locked', async () => {
  const { owner, token } = await mint();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await fetch(`${server().apiAddress}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: server().apiAddress },
      body: JSON.stringify({ email: owner.email, password: 'wrong password here' }),
    });
  }
  expect((await trade(token)).status).toBe(423);
});

test.skipIf(!dbUrl)(
  'a server with a public address has no endpoint and mints nothing',
  async () => {
    hosted = await startWebAppStack({ mail: false });
    const owner = await hosted.createMember();
    expect(await hosted.operator(['sign-in-token', '--org', owner.organizationId])).toMatchObject({
      ok: false,
      error: { code: 'LOCAL_SERVER_ONLY' },
    });
    const response = await fetch(`${hosted.apiAddress}/api/auth/local-sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'a'.repeat(43) }),
    });
    expect(response.status).toBe(404);
  },
);

test.skipIf(!dbUrl)(
  'a published server refuses a network client that forges the origin',
  async () => {
    published = await startWebAppStack({ mail: false, loopback: true, published: true });
    const owner = await published.createMember();
    expect(
      await published.operator(['sign-in-token', '--org', owner.organizationId]),
    ).toMatchObject({ ok: false, error: { code: 'LOCAL_SERVER_ONLY' } });
    const response = await fetch(`${published.apiAddress}/api/auth/local-sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: published.apiAddress },
      body: JSON.stringify({ token: 'a'.repeat(43) }),
    });
    expect(response.status).toBe(404);
  },
);

test.skipIf(!dbUrl)('a link cannot lead anywhere but the hand-off dialogs', async () => {
  expect.assert(browser);
  for (const to of ['/.//evil.example', '/..//evil.example', '/settings/api-keys']) {
    const { token } = await mint();
    const page = await browser.newPage();
    await page.goto(
      `${server().apiAddress}/local-sign-in#${new URLSearchParams({ token, to }).toString()}`,
    );
    await page.waitForURL(`${server().apiAddress}/evaluations`);
    await page.close();
  }
});

test.skipIf(!dbUrl)('tries from another page do not use up the sign-ins', async () => {
  const { token } = await mint();
  for (let attempt = 0; attempt < 31; attempt += 1) {
    expect((await trade('not-a-token', { origin: 'http://evil.example' })).status).toBe(403);
  }
  expect((await trade(token)).status).toBe(200);
});

test.skipIf(!dbUrl)('the page signs in, drops the fragment and lands on the dialog', async () => {
  const { token } = await mint();
  expect.assert(browser);
  const page = await browser.newPage();
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  const to = '/settings/secrets?add=example-api';
  await page.goto(
    `${server().apiAddress}/local-sign-in#${new URLSearchParams({ token, to }).toString()}`,
  );
  await page.getByRole('dialog', { name: 'Add secret' }).waitFor();
  expect(page.url()).toBe(`${server().apiAddress}${to}`);
  expect(requested.join('')).not.toContain(token);
  await page.goBack().catch(() => null);
  expect(page.url()).not.toContain(token);

  // A spent link ends at the password form, on the way to the same place.
  const late = await browser.newPage();
  await late.goto(
    `${server().apiAddress}/local-sign-in#${new URLSearchParams({ token, to }).toString()}`,
  );
  await late.getByLabel('Password').waitFor();
  expect(late.url()).toContain('/sign-in?redirect=');
});

// Last: it uses up this address's sign-ins for a minute.
test.skipIf(!dbUrl)('tries are rate limited like password sign-ins', async () => {
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 31; attempt += 1) {
    statuses.push((await trade('not-a-token')).status);
  }
  expect(statuses.at(-1)).toBe(429);
});
