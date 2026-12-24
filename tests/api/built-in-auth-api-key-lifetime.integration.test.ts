import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { apiKeyCreatedSchema, apiKeyListSchema } from '@malm/contracts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  origin,
  fixture,
  signUp,
  createOrganizationFor,
  setActiveOrganization,
  cliPairFor,
  meWithKey,
  productOrganizationId,
  cliCredential,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)('an admin chooses how long a key lives, or that it never expires', async () => {
  const { db } = fixture();
  const owner = await signUp('api-key-lifetime');
  const organization = await createOrganizationFor(
    owner.user.id,
    `Lifetime ${suffix}`,
    `lifetime-${suffix}`,
  );
  await setActiveOrganization(owner.token, organization.id);
  const pair = await cliPairFor(owner.token, organization.id);
  const productId = await productOrganizationId(organization.id);
  expect.assert(productId);
  const url = `${origin}/v1/orgs/${productId}/api-keys`;
  const create = async (body: unknown) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...cliCredential(pair.access_token), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  const refused = await Promise.all(
    [0, 366, 1.5, 'never'].map(async (expires_in_days) => {
      const response = await create({ name: 'refused', expires_in_days });
      return response.status;
    }),
  );
  expect(refused).toStrictEqual([400, 400, 400, 400]);

  const forever = apiKeyCreatedSchema.parse(
    (await create({ name: 'forever', expires_in_days: null })).body,
  );
  // Creating a key makes the plugin delete expired rows; one without expiry must stay.
  const week = apiKeyCreatedSchema.parse((await create({ name: 'week', expires_in_days: 7 })).body);
  expect({
    forever: forever.expires_at,
    week: Math.round((Date.parse(week.expires_at ?? '') - Date.now()) / 86_400_000),
    statuses: [(await meWithKey(forever.key)).status, (await meWithKey(week.key)).status],
  }).toStrictEqual({ forever: null, week: 7, statuses: [200, 200] });

  const listed = await fetch(url, { headers: cliCredential(pair.access_token) });
  expect(
    apiKeyListSchema
      .parse(await listed.json())
      .items.map(({ name, expires_at }) => [name, expires_at]),
  ).toStrictEqual([
    ['week', week.expires_at],
    ['forever', null],
  ]);

  await db.execute(
    sql`UPDATE auth.apikey SET expires_at = now() - interval '1 second' WHERE id = ${week.id}`,
  );
  expect({
    expired: (await meWithKey(week.key)).status,
    forever: (await meWithKey(forever.key)).status,
  }).toStrictEqual({ expired: 401, forever: 200 });
});
