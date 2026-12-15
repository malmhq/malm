import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { apiErrorBodySchema } from './built-in-auth.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  fixture,
  signUp,
  createOrganizationFor,
  createOrganizationKey,
  meWithKey,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)(
  'concurrent requests with one organization API key all succeed even while its row is locked',
  async () => {
    const { db } = fixture();
    const owner = await signUp('api-key-concurrent-owner');
    const organization = await createOrganizationFor(
      owner.user.id,
      `Found406 Concurrent ${suffix}`,
      `found406-concurrent-${suffix}`,
    );
    const key = await createOrganizationKey(owner.user.id, organization.id);

    // A writer holding the key row (the API's 5 s statement timeout would cancel any
    // per-request write to it) must not turn authentication into a 401.
    const held = Promise.withResolvers<undefined>();
    const locked = Promise.withResolvers<undefined>();
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM auth.apikey WHERE id = ${key.id} FOR UPDATE`);
      locked.resolve(undefined);
      await held.promise;
    });
    await locked.promise;
    try {
      const results = await Promise.all(Array.from({ length: 20 }, () => meWithKey(key.key)));
      expect(results.map((result) => result.status)).toStrictEqual(Array(20).fill(200));
    } finally {
      held.resolve(undefined);
      await holder;
    }
  },
);

test.skipIf(!dbUrl)('an unknown or expired organization API key is refused with 401', async () => {
  const { db } = fixture();
  const owner = await signUp('api-key-invalid-owner');
  const organization = await createOrganizationFor(
    owner.user.id,
    `Found406 Invalid ${suffix}`,
    `found406-invalid-${suffix}`,
  );
  const key = await createOrganizationKey(owner.user.id, organization.id);
  const unknown = await meWithKey(`malm_${'x'.repeat(40)}`);
  expect(apiErrorBodySchema.parse(unknown.body).error.code).toBe('ORG_API_KEY_INVALID');
  await db.execute(
    sql`UPDATE auth.apikey SET expires_at = now() - interval '1 second' WHERE id = ${key.id}`,
  );
  const expired = await meWithKey(key.key);
  expect({
    statuses: [unknown.status, expired.status],
    code: apiErrorBodySchema.parse(expired.body).error.code,
  }).toStrictEqual({ statuses: [401, 401], code: 'ORG_API_KEY_INVALID' });
});
