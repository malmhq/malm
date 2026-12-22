import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { apiErrorResponseSchema } from '@malm/contracts';
import {
  evaluationResultsArtifactSchema,
  evaluationTraceArtifactSchema,
} from '@malm/eval-contracts';
import { buildServers } from '../../../apps/api/src/server.ts';
import { createBuiltInAuth } from '../../../apps/api/src/auth/built-in/index.ts';
import { unusedBuiltIn } from '../../../apps/api/src/auth/built-in/unused.fixture.ts';
import { dbUrl, openDisposablePostgres } from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { createFinishedExecution } from '../../support/finished-run.fixture.ts';

const bucket = 'flows-session';
const email = 'member@example.test';

let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
let s3: Awaited<ReturnType<typeof startFakeS3>>;
let auth: Awaited<ReturnType<typeof createBuiltInAuth>>;
let servers: Awaited<ReturnType<typeof buildServers>>;

const get = (url: string, cookie?: string) =>
  servers.publicApi.inject({
    method: 'GET',
    url,
    headers: cookie ? { cookie, origin: 'https://app.example.test' } : {},
  });

describe.skipIf(!dbUrl)('reading a private run with a web app session', () => {
  beforeAll(async () => {
    database = await openDisposablePostgres('publication-read-session');
    s3 = await startFakeS3(bucket);
    await database.admin.execute(sql`ALTER ROLE malm_auth LOGIN PASSWORD 'integration-test'`);
    const authUrl = new URL(database.url);
    authUrl.username = 'malm_auth';
    authUrl.password = 'integration-test';
    auth = await createBuiltInAuth({
      databaseUrl: authUrl.href,
      secret: 'read-session-integration-secret-32-chars',
      baseUrl: 'http://127.0.0.1:3100',
      webAppOrigin: 'https://app.example.test',
    });
    servers = await buildServers({
      ...unusedBuiltIn,
      pool: await database.connect('malm_api'),
      storage: { store: s3.store, bucket },
      publicationBucket: 'flows-publics',
      webApp: {
        origin: 'https://app.example.test',
        apiOrigin: 'http://127.0.0.1:3100',
        verifySession: auth.verifySession,
      },
    });
  }, 60000);
  afterAll(async () => {
    await Promise.all([servers.publicApi.close(), servers.privateApi.close()]);
    await servers.telemetry.shutdown();
    await auth.close();
    await s3.close();
    await database.close();
  });

  test('a signed-in member reads results and trace with the cookie alone; signed out gets 404', async () => {
    const context = await auth.auth.$context;
    const user = await context.internalAdapter.createUser(
      { email, name: 'Member', emailVerified: false },
      { method: 'admin' },
    );
    await context.internalAdapter.linkAccount({
      userId: user.id,
      providerId: 'credential',
      accountId: user.id,
      password: await context.password.hash('correct horse battery staple'),
    });
    const organization = await auth.auth.api.createOrganization({
      body: { name: 'Session Org', slug: 'session-org', userId: user.id },
    });
    const run = await createFinishedExecution({
      admin: database.admin,
      controller: await database.connect('malm_controller'),
      store: s3.store,
      bucket,
      orgId: organization.id,
    });
    const signedIn = await auth.auth.api.signInEmail({
      body: { email, password: 'correct horse battery staple' },
      asResponse: true,
    });
    const cookie = signedIn.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    const [trialId] = run.trialIds;
    expect.assert(trialId);
    const base = `/v1/orgs/${organization.id}/executions/${run.executionId}`;

    const results = await get(`${base}/results`, cookie);
    expect(results.statusCode, results.body).toBe(200);
    expect(evaluationResultsArtifactSchema.parse(results.json()).execution.execution_id).toBe(
      run.executionId,
    );
    const trace = await get(`${base}/traces/${trialId}`, cookie);
    expect(trace.statusCode, trace.body).toBe(200);
    expect(evaluationTraceArtifactSchema.parse(trace.json()).trial_id).toBe(trialId);

    for (const [path, code] of [
      ['results', 'EXECUTION_RESULTS_NOT_FOUND'],
      [`traces/${trialId}`, 'EXECUTION_TRACE_NOT_FOUND'],
    ] as const) {
      const anonymous = await get(`${base}/${path}`);
      expect(anonymous.statusCode, anonymous.body).toBe(404);
      expect(apiErrorResponseSchema.parse(anonymous.json()).error.code).toBe(code);
    }
  });
});
