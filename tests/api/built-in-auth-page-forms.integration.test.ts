import { expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { useBuiltInAuthServer, fetchPage, origin, pageRequest } from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)('each page renders its own forms', async () => {
  const reset = await fetchPage('/reset-password');
  expect(reset.html).toContain('id="reset-form"');
  expect(reset.html).toContain('id="new-password"');
  expect(reset.html).toContain('id="confirm-password"');
  expect(reset.html).toContain('This link is invalid or has expired');

  const members = await fetchPage('/members');
  expect(members.html).toContain('<caption>Members</caption>');
  expect(members.html).toContain('id="organization-select"');
  expect(members.html).toContain('id="sign-out-button"');
  expect(members.html).toContain('Ask your organization admin for an invitation');
});

test.skipIf(!dbUrl)(
  'without provider settings no page or endpoint mentions provider sign-in',
  async () => {
    for (const path of ['/members']) {
      const html = await (await fetch(`${origin}${path}`)).text();
      expect({ path, social: /social|provider|create-organization/iu.test(html) }).toStrictEqual({
        path,
        social: false,
      });
    }
    const start = await pageRequest('/api/auth/sign-in/social', {
      method: 'POST',
      body: { provider: 'google', callbackURL: '/members' },
    });
    const create = await pageRequest('/api/auth/malm/organization/create', {
      method: 'POST',
      body: { name: 'Nope' },
    });
    expect([start.status, create.status]).toStrictEqual([404, 404]);
  },
);
