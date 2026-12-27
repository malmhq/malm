import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { deviceCodeSchema, tokenSchema } from './device.schema.ts';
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

/** An existing organization that owns a company domain. */
const companyOrganization = async (label: string) => {
  expect.assert(stack);
  const domain = `${label}-${String(Date.now())}.example`;
  const owner = await stack.createMember();
  await stack.setDomain(owner.organizationId, domain);
  return { domain, owner };
};

/** A new person signs up in the browser with the code from their email. */
const signUp = async (email: string, path = '/sign-in') => {
  expect.assert(stack);
  expect.assert(browser);
  // Every test signs up from one address, which allows three codes a minute.
  await stack.resetRateLimits();
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await page.goto(`${appOrigin}${path}`);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  const code = stack.mail
    .findLast((message) => message.to.includes(email))
    ?.text?.match(/\b(\d{6})\b/u)?.[1];
  expect.assert(code);
  await page.getByLabel('Code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
  return page;
};

const callApi = (page: Page, path: string, body?: Record<string, string>) =>
  page.evaluate(
    async ({ api, path, body }) => {
      const response = await fetch(`${api}${path}`, {
        credentials: 'include',
        ...(body
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            }
          : {}),
      });
      return { status: response.status, body: await response.json() };
    },
    { api: apiOrigin, path, body },
  );

const heading = (page: Page, name: string) => page.getByRole('heading', { name });

test.skipIf(!dbUrl)(
  'a matching person sees the choice, keeps seeing it, and joins the organization',
  async () => {
    const { domain, owner } = await companyOrganization('join');
    const page = await signUp(`sam@${domain}`);
    await heading(page, `Join ${owner.organizationName}`).waitFor();
    for (const text of [
      'Your email domain matches an organization your team already uses.',
      `1 member, ${domain}`,
      `sam@${domain}`,
    ]) {
      expect(await page.getByText(text).count()).toBe(1);
    }
    expect(page.url()).toBe(`${appOrigin}/join-organization?redirect=%2Fevaluations`);
    await page.goto(`${appOrigin}/settings`);
    await heading(page, `Join ${owner.organizationName}`).waitFor();
    await page.reload();
    await heading(page, `Join ${owner.organizationName}`).waitFor();
    expect((await callApi(page, '/api/auth/organization/list')).body).toStrictEqual([]);

    await page.getByRole('button', { name: `Join ${owner.organizationName}` }).click();
    await page.waitForURL(`${appOrigin}/settings`);
    await page.getByText(owner.organizationName).first().waitFor();
    expect((await callApi(page, '/api/auth/organization/list')).body).toMatchObject([
      { id: owner.organizationId },
    ]);
  },
);

test.skipIf(!dbUrl)('creating a new organization instead gives them their own', async () => {
  const { domain, owner } = await companyOrganization('create');
  const page = await signUp(`pat@${domain}`);
  await page.getByRole('button', { name: 'Create a new organization instead' }).click();
  await page.waitForURL(`${appOrigin}/evaluations`);
  const list = (await callApi(page, '/api/auth/organization/list')).body;
  expect(list).toMatchObject([{ name: 'pat' }]);
  expect(JSON.stringify(list)).not.toContain(owner.organizationId);
});

test.skipIf(!dbUrl)('the CLI login goes through the same choice and then approves', async () => {
  expect.assert(stack);
  expect.assert(browser);
  const { domain, owner } = await companyOrganization('cli');
  const starter = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  await starter.goto(`${appOrigin}/`);
  const device = deviceCodeSchema.parse(
    (await callApi(starter, '/api/auth/device/code', { client_id: 'malm-cli' })).body,
  );
  const back = `/device?user_code=${device.user_code}`;
  const page = await signUp(`lee@${domain}`, `/sign-in?redirect=${encodeURIComponent(back)}`);
  await page.getByRole('button', { name: `Join ${owner.organizationName}` }).click();
  await heading(page, 'Authorize Malm CLI').waitFor();
  await page.getByRole('button', { name: 'Approve' }).click();
  await heading(page, 'CLI authorized').waitFor();
  const token = await callApi(page, '/api/auth/cli/token', {
    device_code: device.device_code,
    client_id: 'malm-cli',
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
  expect(tokenSchema.safeParse(token.body).success).toBe(true);
});

test.skipIf(!dbUrl)('Switch signs out and returns to sign-in', async () => {
  const { domain, owner } = await companyOrganization('switch');
  const page = await signUp(`kim@${domain}`);
  await heading(page, `Join ${owner.organizationName}`).waitFor();
  await page.getByRole('button', { name: 'Switch' }).click();
  await page.waitForURL(`${appOrigin}/sign-in?redirect=%2Fevaluations`);
  expect((await callApi(page, '/api/auth/get-session')).body).toBeNull();
});
