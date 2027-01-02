/** What a failed database query leaves in the exported traces and in the log. */
import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
import { fixture, password, signIn, useSignInStack } from '../secrets/oauth-sign-in.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';

/** Runs `work` while one auth table is missing, so every query on it fails. */
const withoutTable = async (table: string, work: () => Promise<unknown>) => {
  const { admin } = fixture().database;
  await admin.execute(sql.raw(`ALTER TABLE auth."${table}" RENAME TO table_away`));
  await work();
  await admin.execute(sql.raw(`ALTER TABLE auth.table_away RENAME TO "${table}"`));
};

const post = async (path: string, body: object, cookie = '') => {
  const { origin } = fixture();
  const response = await fetch(`${origin}/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, cookie },
    body: JSON.stringify(body),
  });
  expect(response.ok).toBe(false);
};

/** What the API exported and logged since a mark, once the span of `marker` has arrived. */
const exportedAfter = async (work: () => Promise<unknown>, marker: string) => {
  const { traces, log, origin } = fixture();
  const start = { traces: traces.length, log: log.length };
  await work();
  await fetch(`${origin}/${marker}`);
  await vi.waitFor(
    () => {
      expect(traces.join('')).toContain(marker);
    },
    { timeout: 20_000, interval: 200 },
  );
  return {
    traces: traces.slice(start.traces).join(''),
    log: log.slice(start.log).join(''),
  };
};

describe.skipIf(!dbUrl)('a failed query leaves no value in the traces or the log', () => {
  useSignInStack({
    GOOGLE_CLIENT_ID: 'synthetic-client',
    GOOGLE_CLIENT_SECRET: 'synthetic-client-secret',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '9',
    SMTP_USER: 'synthetic-user',
    SMTP_PASSWORD: 'synthetic-mail-password',
    SMTP_FROM: 'malm@example.test',
  });

  test('a failed insert keeps its statement', async () => {
    const { people, database } = fixture();
    const email = people.admin;
    const { rows } = await database.admin.execute(
      sql`SELECT u.id, a.password FROM auth."user" u JOIN auth.account a ON a.user_id = u.id
        WHERE u.email = ${email}`,
    );
    const { traces, log } = await exportedAfter(async () => {
      await withoutTable('session', () => post('sign-in/email', { email, password }));
      await withoutTable('verification', async () => {
        await post('sign-in/social', { provider: 'google', callbackURL: '/after-sign-in' });
        await post('email-otp/send-verification-otp', { email, type: 'sign-in' });
      });
      await withoutTable('user', () => post('sign-in/email', { email, password }));
    }, 'signed-in');
    // The statement and the error stay.
    expect(traces).toContain('Failed query: insert into "auth"."session"');
    expect(traces).toContain('"auth"."verification"');
    expect(traces).toContain('exception.type');
    expect(traces).toContain('@opentelemetry/instrumentation-pg');
    // Values the test knows, and the line that would hold all the others.
    const values = [password, String(rows[0]?.['password']), String(rows[0]?.['id'])];
    values.push('/after-sign-in', email, '\nparams: ');
    expect(values.filter((value) => traces.includes(value))).toStrictEqual([]);
    expect(values.filter((value) => log.includes(value))).toStrictEqual([]);
  }, 60_000);

  test('a failed select keeps its statement', async () => {
    const { origin, orgId, apiKey } = fixture();
    const cookie = await signIn('admin');
    const signed = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
    const token = signed.slice(0, signed.indexOf('.'));
    expect(token).toMatch(/\w{20}/u);
    const { traces, log } = await exportedAfter(async () => {
      // PostgreSQL quotes a value that does not fit its column.
      await post('organization/accept-invitation', { invitationId: 'not-a-uuid' }, cookie);
      await withoutTable('session', async () => {
        await fetch(`${origin}/api/auth/get-session`, { headers: { cookie } });
        await fetch(`${origin}/v1/me`, { headers: { cookie } });
        await fetch(
          `${origin}/v1/orgs/${orgId}/secrets/00000000-0000-4000-8000-000000000000/oauth/consent`,
          { headers: { cookie } },
        );
      });
      await withoutTable('apikey', () =>
        fetch(`${origin}/v1/me`, { headers: { authorization: `Bearer ${apiKey}` } }),
      );
    }, 'checked');
    expect(traces).toMatch(/Failed query: select [^\n]* from "auth"."session"/u);
    expect(traces).toMatch(/Failed query: select [^\n]* from "auth"."apikey"/u);
    expect(traces).toContain('invalid input syntax for type uuid');
    const values = [token, apiKey, 'not-a-uuid', '\nparams: '];
    expect(values.filter((value) => traces.includes(value))).toStrictEqual([]);
    expect(values.filter((value) => log.includes(value))).toStrictEqual([]);
  }, 60_000);
});
