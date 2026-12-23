import { and, eq, sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { secrets } from '../../apps/api/src/evals/database/tables/secrets.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { fixture, headers, orgA, useSecretSuite } from './secret-suite.fixture.ts';

useSecretSuite();

/** A signed-in person with the `member` role, as the suite's CLI verifier reads this token. */
const member = { authorization: 'Bearer mcli_at_member', 'malm-credential-type': 'oauth' };
const providers = `/v1/orgs/${orgA}/ai-providers`;
const claudeToken = `sk-ant-oat01-${'a'.repeat(80)}`;
const apiKey = 'sk-ant-api03-synthetic-never-returned';
const isoTime: unknown = expect.stringMatching(/^\d{4}-.*Z$/u);
const disconnected = (id: string) => ({ id, state: 'disconnected' });
const others = ['openai', 'deepseek', 'opencode-go'].map(disconnected);

const save = async (name: string, use: 'plan' | 'model', value: string) => {
  const response = await fixture().servers.publicApi.inject({
    method: 'POST',
    url: `/v1/orgs/${orgA}/secrets`,
    headers,
    payload: { name, use, auth: { type: 'static' }, destinations: [], value },
  });
  expect(response.statusCode).toBe(201);
};

const anthropic = async (caller = headers) => {
  const response = await fixture().servers.publicApi.inject({
    method: 'GET',
    url: providers,
    headers: caller,
  });
  expect(response.statusCode).toBe(200);
  expect(response.body).not.toContain(claudeToken);
  expect(response.body).not.toContain(apiKey);
  const { items } = response.json<{ items: unknown[] }>();
  expect(items.slice(1)).toStrictEqual(others);
  return items[0];
};

const disconnect = (caller = headers) =>
  fixture().servers.publicApi.inject({
    method: 'DELETE',
    url: `${providers}/anthropic`,
    headers: caller,
  });

const activeNames = async () =>
  (
    await fixture()
      .db.select({ name: secrets.name })
      .from(secrets)
      .where(and(eq(secrets.org_id, orgA), eq(secrets.status, 'active')))
      .orderBy(secrets.name)
  ).map(({ name }) => name);

const setExpiry = (expiresAt: Date) =>
  fixture()
    .db.update(secrets)
    .set({ expires_at: expiresAt })
    .where(and(eq(secrets.org_id, orgA), eq(secrets.name, 'claude-plan')));

const connection = (method: 'plan' | 'key', state = 'connected') => ({
  id: 'anthropic',
  state,
  method,
  connected_at: isoTime,
});

test.skipIf(!dbUrl)(
  'a provider reads as its state, and one disconnect removes all it has or nothing',
  async () => {
    expect(await anthropic()).toStrictEqual(disconnected('anthropic'));

    await save('anthropic', 'model', apiKey);
    expect(await anthropic()).toStrictEqual(connection('key'));
    expect((await disconnect()).json()).toStrictEqual(disconnected('anthropic'));
    expect(await activeNames()).toStrictEqual([]);

    await save('claude-plan', 'plan', claudeToken);
    expect(await anthropic()).toStrictEqual(connection('plan'));

    await save('anthropic', 'model', apiKey);
    expect(await anthropic()).toStrictEqual(connection('plan'));

    const expiry = new Date(Date.now() - 1000);
    await setExpiry(expiry);
    expect(await anthropic(member)).toStrictEqual({
      ...connection('plan', 'expired'),
      expires_at: expiry.toISOString(),
    });

    const refused = await disconnect(member);
    expect([refused.statusCode, refused.json()]).toMatchObject([
      403,
      { error: { code: 'ORG_ADMIN_REQUIRED' } },
    ]);
    expect(await activeNames()).toStrictEqual(['anthropic', 'claude-plan']);

    // The second of the two removals fails: the first is rolled back with it.
    await fixture().db.execute(
      sql`CREATE FUNCTION malm.refuse_key() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`,
    );
    await fixture().db.execute(
      sql`CREATE TRIGGER refuse_key BEFORE UPDATE ON malm.secrets FOR EACH ROW WHEN (old.use = 'model') EXECUTE FUNCTION malm.refuse_key()`,
    );
    expect((await disconnect()).statusCode).toBe(503);
    expect(await activeNames()).toStrictEqual(['anthropic', 'claude-plan']);
    await fixture().db.execute(sql`DROP FUNCTION malm.refuse_key() CASCADE`);

    expect((await disconnect()).statusCode).toBe(200);
    expect(await activeNames()).toStrictEqual([]);
    expect(await anthropic()).toStrictEqual(disconnected('anthropic'));
  },
);
