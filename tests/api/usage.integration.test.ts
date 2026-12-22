import { afterAll, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { dbUrl, openDisposablePostgres } from '../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';
import { enrollOrganization } from '../support/organizations.fixture.ts';

const id = (n: number) => `63000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const org = id(1);
const other = id(2);
const thisMonth = sql`date_trunc('month', now(), 'UTC')`;
const lastMonth = sql`date_trunc('month', now(), 'UTC') - interval '1 millisecond'`;

let closeStorage: (() => Promise<void>) | undefined;
let closeDatabase: (() => Promise<void>) | undefined;
let publicApi: Awaited<ReturnType<typeof buildServers>>['publicApi'] | undefined;
afterAll(async () => {
  await publicApi?.close();
  await closeStorage?.();
  await closeDatabase?.();
});

test.skipIf(!dbUrl)(
  "usage counts this month's trials of the caller's organization once each",
  async () => {
    const database = await openDisposablePostgres('usage');
    closeDatabase = database.close;
    const s3 = await startFakeS3('usage');
    closeStorage = s3.close;
    const { admin } = database;
    for (const [n, tenant] of [org, other].entries()) {
      await enrollOrganization(admin, tenant);
      await admin.execute(sql`INSERT INTO malm.evaluations(id,org_id,config,created_by_kind,created_by_id)
        VALUES (${id(10 + n)},${tenant},'{}','api-key','test')`);
      await admin.execute(sql`INSERT INTO malm.executions(id,org_id,evaluation_id,config,selection,status,created_by_kind,created_by_id)
        VALUES (${id(20 + n)},${tenant},${id(10 + n)},'{}','{}','completed','api-key','test')`);
    }
    // [organization, trial, attempt number, created at]
    const rows = [
      [0, 'first', 1, thisMonth],
      [0, 'first', 2, thisMonth],
      [0, 'second', 1, thisMonth],
      [0, 'old', 1, lastMonth],
      [0, 'old', 2, thisMonth],
      [1, 'elsewhere', 1, thisMonth],
    ] as const;
    for (const [n, trial, number, createdAt] of rows) {
      await admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,repetition,status,released_at,created_at)
        VALUES (${[org, other][n]},${id(20 + n)},${trial},${number},${id(30)},${'a'.repeat(64)},0,0,1,'completed',now(),${createdAt})`);
    }
    ({ publicApi } = await buildServers({
      ...unusedBuiltIn,
      pool: await database.connect('malm_api'),
      storage: { store: s3.store, bucket: 'usage' },
      verifyBuiltInApiKey: () =>
        Promise.resolve({
          actor: { kind: 'api-key', id: 'fixture-key' },
          org_id: org,
          organization_name: 'Fixture',
        }),
    }));

    const response = await publicApi.inject({
      url: `/v1/orgs/${org}/usage`,
      headers: { authorization: 'Bearer malm_fixture' },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toStrictEqual({ trials_this_month: 2 });
  },
);
