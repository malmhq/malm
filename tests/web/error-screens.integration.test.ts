import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  apiOrigin,
  appOrigin,
  runFailure,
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
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await stack?.close();
});

const cors = {
  'access-control-allow-origin': appOrigin,
  'access-control-allow-credentials': 'true',
};
const broken = {
  status: 500,
  headers: cors,
  json: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error', retryable: false } },
};

const signedIn = async () => {
  expect.assert(stack && browser);
  const member = await stack.createMember();
  const page = await stack.signedInPage(browser, member.email);
  const logged: string[] = [];
  page.on('console', (message) => logged.push(message.text()));
  return { stack, member, page, logged };
};

/** The screen's words are there, and nothing the server said. */
const expectScreen = async (page: Page, ...words: string[]) => {
  for (const word of words) {
    await page.getByText(word, { exact: true }).waitFor();
  }
  expect(await page.locator('body').innerText()).not.toMatch(/[A-Z]+_[A-Z_]+|Internal server/u);
};

test.skipIf(!dbUrl)('an unknown address and an unknown run are not found', async () => {
  const { page, logged } = await signedIn();
  for (const path of ['/nonsense', '/settings/nonsense', `/executions/${randomUUID()}`]) {
    await page.goto(`${appOrigin}${path}`);
    await expectScreen(page, 'Page not found', 'This link does not lead anywhere.');
  }
  expect(logged.join('\n')).toContain('Failed to load resource');
  await page.getByRole('link', { name: 'Go to evaluations' }).click();
  await page.waitForURL(`${appOrigin}/evaluations`);
  await page.context().close();
});

test.skipIf(!dbUrl)('a list that fails shows why nowhere, and Try again loads it', async () => {
  const { page } = await signedIn();
  const list = /\/v1\/orgs\/[^/]+\/evaluations(\?|$)/u;
  await page.route(list, async (route) => {
    await route.abort();
  });
  await page.goto(`${appOrigin}/evaluations`);
  await expectScreen(page, "Page didn't load", 'Try again in a moment.');
  await page.unroute(list);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page
    .getByRole('searchbox', { name: 'Search evaluations' })
    .or(page.getByRole('heading'))
    .first()
    .waitFor();
  expect(await page.getByText("Page didn't load").count()).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)('a route whose loader fails loads on Try again', async () => {
  const { page } = await signedIn();
  const role = '**/api/auth/organization/get-active-member-role**';
  await page.route(role, async (route) => {
    await route.fulfill({ status: 500, headers: cors, json: { message: 'Database is down.' } });
  });
  await page.goto(`${appOrigin}/settings`);
  await expectScreen(page, "Page didn't load");
  await page.unroute(role);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Organization', exact: true }).waitFor();
  expect(await page.getByRole('alert').count()).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)('a crash in a screen offers Reload', async () => {
  const { stack: own, member, page } = await signedIn();
  const run = await own.createFinishedExecution(member.organizationId, { state: 'done' });
  await page.route(`${apiOrigin}/v1/orgs/*/executions/${run.executionId}`, async (route) => {
    await route.fulfill({ headers: cors, json: {} });
  });
  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expectScreen(page, 'Something broke', 'Reload the page to continue.');
  await page.getByRole('button', { name: 'Reload' }).waitFor();
  expect(await page.getByRole('button', { name: 'Try again' }).count()).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)('a screen whose code does not arrive offers Reload', async () => {
  const { page } = await signedIn();
  await page.goto(`${appOrigin}/settings`);
  await page.getByRole('heading', { name: 'Organization', exact: true }).waitFor();
  await page.route('**/assets/secrets-*.js', async (route) => {
    await route.abort();
  });
  await page.getByRole('tab', { name: 'Secrets' }).click();
  await expectScreen(page, 'Something broke');
  expect(await page.getByRole('button', { name: 'Reload' }).count()).toBe(1);
  await page.context().close();
});

test.skipIf(!dbUrl)('a failed run hides the reason and copies it', async () => {
  const { stack: own, member, page, logged } = await signedIn();
  const run = await own.createFinishedExecution(member.organizationId, { state: 'failed' });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: appOrigin,
  });
  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expectScreen(page, 'Run failed', 'The trials did not finish.');
  expect(await page.getByText('No results').count()).toBe(0);
  expect(await page.getByText(runFailure.message).count()).toBe(0);
  await page.getByRole('button', { name: 'Copy error details' }).click();
  const details = `${runFailure.code}: ${runFailure.message}`;
  expect(await page.evaluate('navigator.clipboard.readText()')).toBe(details);
  expect(logged).toContain(details);
  await page.context().close();
});

test.skipIf(!dbUrl)('a failure after the trials does not blame them', async () => {
  const { stack: own, member, page } = await signedIn();
  const run = await own.createFinishedExecution(member.organizationId, { state: 'analysisFailed' });
  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expectScreen(page, 'Run failed');
  expect(await page.getByText('The trials did not finish.').count()).toBe(0);
  expect(await page.getByRole('button', { name: 'Copy error details' }).count()).toBe(1);
  await page.context().close();
});

test.skipIf(!dbUrl)('a run without results says so', async () => {
  const { stack: own, member, page } = await signedIn();
  const run = await own.createFinishedExecution(member.organizationId, { state: 'cancelled' });
  await page.goto(`${appOrigin}/executions/${run.executionId}`);
  await expectScreen(page, 'No results', 'This run saved no results.');
  expect(await page.getByRole('button', { name: 'Try again' }).count()).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)('one failed part leaves the rest of the page working', async () => {
  const { page } = await signedIn();
  const members = '**/api/auth/organization/list-members**';
  await page.route(members, async (route) => {
    await route.fulfill({ status: 500, headers: cors, json: { message: 'Database is down.' } });
  });
  await page.goto(`${appOrigin}/settings/members`);
  await expectScreen(page, "Members didn't load");
  await page.getByRole('tab', { name: 'General' }).click();
  await page.getByRole('heading', { name: 'Organization', exact: true }).waitFor();
  await page.unroute(members);
  await page.getByRole('tab', { name: 'Members' }).click();
  const again = page.getByRole('button', { name: 'Try again' });
  if (await again.isVisible()) {
    await again.click();
  }
  await page.getByRole('button', { name: 'Invite' }).waitFor();
  expect(await page.getByText("Members didn't load").count()).toBe(0);
  await page.context().close();
});

test.skipIf(!dbUrl)('a failed trace offers Try again under the trial', async () => {
  const { stack: own, member, page } = await signedIn();
  const run = await own.createFinishedExecution(member.organizationId);
  const trialId = run.trialIds[0];
  expect.assert(trialId);
  await page.route('**/traces/*', async (route) => {
    await route.fulfill(broken);
  });
  await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${trialId}/trace`);
  await expectScreen(
    page,
    "Trace didn't load",
    "The trace for trial 1 is saved but couldn't be shown.",
  );
  await page.unroute('**/traces/*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('I will inspect the inventory.').waitFor();
  await page.goto(`${appOrigin}/executions/${run.executionId}/trials/${randomUUID()}`);
  await expectScreen(page, 'Page not found');
  expect(await page.getByRole('link', { name: 'Go to evaluations' }).count()).toBe(1);
  await page.context().close();
});
