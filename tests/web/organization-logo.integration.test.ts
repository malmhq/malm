import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { apiOrigin, startWebAppStack, type WebAppStack } from './web-app-stack.fixture.ts';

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

const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];
const svg = [
  ...Buffer.from(
    '<?xml version="1.0"?><!-- x --><svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" onload="document.title=1"><script>document.title=1</script></svg>',
  ),
];

// The internal subset holds a ">" before the doctype ends.
const subsetSvg = [
  ...Buffer.from('<!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="http://www.w3.org/2000/svg"/>'),
];

const upload = (page: Page, url: string, bytes: number[] | number) =>
  page.evaluate(
    async ([target, content]) => {
      const response = await fetch(target, {
        method: 'PUT',
        credentials: 'include',
        // The server must go by the bytes, not by this.
        headers: { 'content-type': 'image/png' },
        body: typeof content === 'number' ? new Uint8Array(content) : new Uint8Array(content),
      });
      return response.status;
    },
    [url, bytes] as const,
  );

const read = (page: Page, url: string) =>
  page.evaluate(async (target) => {
    const response = await fetch(target, { credentials: 'include' });
    return {
      status: response.status,
      type: response.ok ? response.headers.get('content-type') : null,
    };
  }, url);

test.skipIf(!dbUrl)(
  'an admin uploads the logo, members read it, and nothing in it can run',
  async () => {
    expect.assert(stack);
    expect.assert(browser);
    const owner = await stack.createMember();
    const outsider = await stack.createMember();
    const url = `${apiOrigin}/v1/orgs/${owner.organizationId}/logo`;
    const admin = await stack.signedInPage(browser, owner.email);
    const member = await stack.signedInPage(browser, await stack.addMember(owner.organizationId));
    const stranger = await stack.signedInPage(browser, outsider.email);
    const logoKeys = () =>
      stack?.objectKeys().filter((key) => key.startsWith('organization-logos/')) ?? [];

    expect(await read(admin, url)).toStrictEqual({ status: 404, type: null });
    expect({
      member: await upload(member, url, png),
      stranger: await upload(stranger, url, png),
      gif: await upload(admin, url, [...Buffer.from('GIF89a')]),
      html: await upload(admin, url, [...Buffer.from('<html><svg></svg></html>')]),
      tooBig: await upload(admin, url, 2 * 1024 * 1024 + 1),
      stored: logoKeys().length,
    }).toStrictEqual({ member: 403, stranger: 403, gif: 415, html: 415, tooBig: 413, stored: 0 });

    expect(await upload(admin, url, png)).toBe(204);
    const [first] = logoKeys();
    expect(await read(member, url)).toStrictEqual({ status: 200, type: 'image/png' });
    expect(await upload(admin, url, subsetSvg)).toBe(204);
    expect(await upload(admin, url, svg)).toBe(204);
    expect(logoKeys()).toHaveLength(1);
    expect(logoKeys()).not.toContain(first);
    expect(await read(member, url)).toStrictEqual({ status: 200, type: 'image/svg+xml' });
    expect((await read(stranger, url)).status).toBe(403);

    // The app shows it through <img>. The response also carries the policy for a server that
    // serves the app itself, where opening the address directly is allowed.
    const shown = member.waitForResponse(url);
    // Text, not a function: the tests are type-checked without the DOM's types.
    const width = await member.evaluate(`(async () => {
      const image = new Image();
      image.crossOrigin = 'use-credentials';
      image.src = ${JSON.stringify(url)};
      await image.decode();
      return image.naturalWidth;
    })()`);
    expect(width).toBe(4);
    const headers = await (await shown).allHeaders();
    expect({
      policy: headers['content-security-policy'],
      sniff: headers['x-content-type-options'],
    }).toStrictEqual({
      policy: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      sniff: 'nosniff',
    });
    expect((await member.goto(url))?.status()).toBe(403);
    for (const page of [admin, member, stranger]) {
      await page.context().close();
    }
  },
);
