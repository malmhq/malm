import { storedView, withoutChecks } from './publication.fixture.ts';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { apiErrorResponseSchema, objectChunkSchema, parseJson } from '@malm/contracts';
import {
  evaluationResultsArtifactSchema,
  executionListSchema,
  executionResultsResponseSchema,
  type TrialFacts,
  evaluationTraceArtifactSchema,
  controllerExecutionCheckpointSchema,
  controllerExecutionResultHeadSchema,
} from '@malm/eval-contracts';
import { buildServers } from '../../../apps/api/src/server.ts';
import { orgAuthRequired } from '../../../apps/api/src/auth/auth-errors.ts';
import { unusedBuiltIn } from '../../../apps/api/src/auth/built-in/unused.fixture.ts';
import { finishCopies } from '../../../apps/api/src/evals/publication/runtime/copy.ts';
import { dbUrl, openDisposablePostgres } from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { enrollOrganization } from '../../support/organizations.fixture.ts';
import { createFinishedExecution } from '../../support/finished-run.fixture.ts';

// One fake S3 serves both buckets; the names have the same length so its key parsing works for each.
const privateBucket = 'flows-private';
const publicationBucket = 'flows-publics';
const memberKey = 'malm_member-key';
const outsiderKey = 'malm_outsider-key';
const orgId = randomUUID();
const otherOrgId = randomUUID();
const sessionCookie = 'session=member-session';
const outsiderSessionCookie = 'session=outsider-session';
// Signed-in users and the organization each belongs to.
const sessions = new Map([
  [sessionCookie, { id: 'user_member', org: orgId }],
  [outsiderSessionCookie, { id: 'user_outsider', org: otherOrgId }],
]);

let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
let s3: Awaited<ReturnType<typeof startFakeS3>>;
let servers: Awaited<ReturnType<typeof buildServers>>;
let apiPool: Awaited<ReturnType<typeof database.connect>>;

const principals = new Map([
  [memberKey, { actor: { kind: 'api-key' as const, id: 'key_member' }, org_id: orgId }],
  [outsiderKey, { actor: { kind: 'api-key' as const, id: 'key_outsider' }, org_id: otherOrgId }],
]);

const finishedExecution = async (settings?: { repetitions: number }) =>
  createFinishedExecution({
    admin: database.admin,
    controller: await database.connect('malm_controller'),
    store: s3.store,
    bucket: privateBucket,
    orgId,
    ...(settings ? { settings } : {}),
  });
type Run = Awaited<ReturnType<typeof finishedExecution>>;

const get = (path: string, headers: Record<string, string> = {}) =>
  servers.publicApi.inject({ method: 'GET', url: path, headers });
const asKey = (key: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${key}`,
  ...extra,
});
const resultsPath = (run: Run, org = orgId) =>
  `/v1/orgs/${org}/executions/${run.executionId}/results`;
const tracePath = (run: Run, trialId: string, org = orgId) =>
  `/v1/orgs/${org}/executions/${run.executionId}/traces/${trialId}`;
const visibilityPath = (run: Run, org = orgId) =>
  `/v1/orgs/${org}/executions/${run.executionId}/visibility`;
const switchTo = (
  run: Run,
  visibility: 'public' | 'private',
  as = { key: memberKey, org: orgId },
) =>
  servers.publicApi.inject({
    method: 'PUT',
    url: visibilityPath(run, as.org),
    headers: asKey(as.key),
    payload: { visibility },
  });

/** The stored documents of a run, read straight from the store through its manifest. */
const storedDocuments = async (run: Run) => {
  const { rows } = await database.admin.execute(
    sql`SELECT result_head FROM malm.execution_states WHERE execution_id=${run.executionId}::uuid`,
  );
  const head = controllerExecutionResultHeadSchema.parse(rows[0]?.['result_head']);
  const manifest = await s3.store.readJson(
    { bucket: privateBucket, key: head.checkpoint.key },
    controllerExecutionCheckpointSchema,
  );
  const read = async (path: string) => {
    const file = manifest.files.find((entry) => entry.path === path);
    expect.assert(file);
    const chunks: Buffer[] = [];
    for await (const chunk of await s3.store.readVerified({
      bucket: privateBucket,
      key: `${run.prefix}/objects/${file.sha256}`,
      ...file,
    })) {
      chunks.push(Buffer.from(objectChunkSchema.parse(chunk)));
    }
    return parseJson(Buffer.concat(chunks).toString('utf8'));
  };
  return {
    results: evaluationResultsArtifactSchema.parse(await read('results.json')),
    traces: await Promise.all(
      run.trialIds.map(async (trialId) =>
        evaluationTraceArtifactSchema.parse(await read(`traces/${trialId}.json`)),
      ),
    ),
  };
};

const pendingCopy = async (run: Run) => {
  const { rows } = await database.admin.execute(
    sql`SELECT p.org_id,x.evaluation_id,p.execution_id,p.request_id FROM malm.publications p
      JOIN malm.executions x ON x.org_id=p.org_id AND x.id=p.execution_id
      WHERE p.execution_id=${run.executionId}::uuid`,
  );
  return rows;
};

const expectNotFound = (
  response: Awaited<ReturnType<typeof get>>,
  code: 'EXECUTION_RESULTS_NOT_FOUND' | 'EXECUTION_TRACE_NOT_FOUND' | 'NOT_FOUND',
) => {
  expect(response.statusCode, response.body).toBe(404);
  expect(apiErrorResponseSchema.parse(response.json()).error.code).toBe(code);
};

describe.skipIf(!dbUrl)('reading a finished run', () => {
  beforeAll(async () => {
    database = await openDisposablePostgres('publication-read');
    s3 = await startFakeS3(privateBucket);
    apiPool = await database.connect('malm_api');
    await enrollOrganization(database.admin, otherOrgId);
    servers = await buildServers({
      ...unusedBuiltIn,
      pool: apiPool,
      storage: { store: s3.store, bucket: privateBucket },
      publicationBucket,
      // Stands in for Better Auth: the cookie names a user who belongs to the owner organization.
      webApp: {
        origin: 'https://app.example.test',
        apiOrigin: 'http://127.0.0.1:3100',
        verifySession: (headers, org) => {
          const user = sessions.get(headers.get('cookie') ?? '');
          // As the real check: a user who is not a member of the URL's organization is rejected.
          return user !== undefined && user.org === org
            ? Promise.resolve({
                actor: { kind: 'user' as const, id: user.id },
                org_id: user.org,
                oauth_role: 'org:member',
                member_role: 'member',
              })
            : Promise.reject(orgAuthRequired('Unknown fixture session.'));
        },
      },
      verifyBuiltInApiKey: (secret) => {
        const principal = principals.get(secret);
        return principal ? Promise.resolve(principal) : Promise.reject(new Error('Unknown key.'));
      },
    });
  }, 60000);
  afterAll(async () => {
    await Promise.all([servers.publicApi.close(), servers.privateApi.close()]);
    await servers.telemetry.shutdown();
    await s3.close();
    await database.close();
  });

  test('a member reads the results and every trace as stored, with an ETag and a 304', async () => {
    const run = await finishedExecution();
    const stored = await storedDocuments(run);

    const results = await get(resultsPath(run), asKey(memberKey));
    expect(results.statusCode, results.body).toBe(200);
    expect(results.headers['cache-control']).toBe('private, no-cache');
    expect(storedView(results.json())).toStrictEqual(stored.results);
    const etag = results.headers['etag'];
    expect.assert(typeof etag === 'string');
    const again = await get(resultsPath(run), asKey(memberKey, { 'if-none-match': etag }));
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');

    for (const [index, trialId] of run.trialIds.entries()) {
      const trace = await get(tracePath(run, trialId), asKey(memberKey));
      expect(trace.statusCode, trace.body).toBe(200);
      expect(trace.headers['cache-control']).toBe('private, no-cache');
      expect(trace.json()).toStrictEqual(stored.traces[index]);
      const traceEtag = trace.headers['etag'];
      expect.assert(typeof traceEtag === 'string');
      const cached = await get(
        tracePath(run, trialId),
        asKey(memberKey, { 'if-none-match': traceEtag }),
      );
      expect(cached.statusCode).toBe(304);
    }
  });

  /** Replaces the saved facts of one trial; null leaves it as a run from before facts. */
  const saveFacts = (run: Run, trialId: string, facts: TrialFacts | null) =>
    database.admin.execute(
      sql`UPDATE malm.attempts SET facts=${facts === null ? null : JSON.stringify(facts)}::jsonb
        WHERE execution_id=${run.executionId}::uuid AND trial_id=${trialId}`,
    );
  const factsOf = (cost_usd: number | null, turns: number): TrialFacts => ({
    input_tokens: null,
    cached_tokens: null,
    cache_write_tokens: null,
    output_tokens: null,
    turns,
    actions: null,
    duration_ms: null,
    cost_usd,
    price: null,
  });
  const readTrials = async (run: Run) => {
    const response = await get(resultsPath(run), asKey(memberKey));
    expect(response.statusCode, response.body).toBe(200);
    return executionResultsResponseSchema.parse(response.json()).execution;
  };

  test('medians and deltas use the known values of one scenario and agent', async () => {
    const run = await finishedExecution({ repetitions: 3 });
    const { trials } = await readTrials(run);
    const [first, second, third] = trials.filter((trial) => trial.model === trials[0]?.model);
    expect.assert(first && second && third);
    await saveFacts(run, first.trial_id, factsOf(1, 2));
    await saveFacts(run, second.trial_id, factsOf(4, 3));
    // Unknown cost: left out of the median, and it has no delta.
    await saveFacts(run, third.trial_id, factsOf(null, 10));

    const read = await readTrials(run);
    const own = [first, second, third].map(({ trial_id }) => {
      const trial = read.trials.find((entry) => entry.trial_id === trial_id);
      return { medians: trial?.medians, median_deltas: trial?.median_deltas };
    });
    const medians = { cost_usd: 2.5, turns: 3, actions: null, duration_ms: null };
    const none = { actions: null, duration_ms: null };
    expect(own).toStrictEqual([
      { medians, median_deltas: { cost_usd: -1.5, turns: -1, ...none } },
      { medians, median_deltas: { cost_usd: 1.5, turns: 0, ...none } },
      { medians, median_deltas: { cost_usd: null, turns: 7, ...none } },
    ]);
  });

  test('one repetition has no medians, an old run has no facts, and cells count all trials', async () => {
    const run = await finishedExecution();
    const [known, old] = (await readTrials(run)).trials;
    expect.assert(known && old);
    await saveFacts(run, known.trial_id, { ...factsOf(1, 2), duration_ms: 60_000 });
    await saveFacts(run, old.trial_id, null);

    const read = await readTrials(run);
    // The run's p50 is the list's: one known duration here.
    const listed = await get(`/v1/orgs/${orgId}/executions`, asKey(memberKey));
    const item = executionListSchema
      .parse(listed.json())
      .items.find(({ id }) => id === run.executionId);
    expect([read.p50_duration_ms, item?.p50_duration_ms]).toStrictEqual([60_000, 60_000]);
    expect(read.trials[0]?.medians).toStrictEqual({
      cost_usd: null,
      turns: null,
      actions: null,
      duration_ms: null,
    });
    expect(read.trials[1]).not.toHaveProperty('facts');
    expect(read.trials[1]).not.toHaveProperty('medians');
    expect(
      read.cells.map(({ trials_passed, trials_total, status }) => ({
        trials_passed,
        trials_total,
        status,
      })),
    ).toStrictEqual(
      read.trials.map(({ result }) => ({
        trials_passed: result === 'passed' ? 1 : 0,
        trials_total: 1,
        status: result === 'passed' ? 'passed' : 'failed',
      })),
    );
  });

  test('publishing makes the same addresses answer without sign-in with the same content', async () => {
    const run = await finishedExecution();
    const memberResults: unknown = (await get(resultsPath(run), asKey(memberKey))).json();
    const memberTraces = await Promise.all(
      run.trialIds.map(async (trialId): Promise<unknown> =>
        (await get(tracePath(run, trialId), asKey(memberKey))).json(),
      ),
    );

    const switched = await switchTo(run, 'public');
    expect(switched.statusCode, switched.body).toBe(200);
    expect(switched.json()).toStrictEqual({ visibility: 'public', copy_state: 'pending' });
    // Until the publisher has copied the run, the public address answers 404.
    expectNotFound(await get(resultsPath(run)), 'EXECUTION_RESULTS_NOT_FOUND');

    const outcome = await finishCopies(
      { apiPool, store: s3.store, privateBucket, publicationBucket },
      (await pendingCopy(run)).map((row) => ({
        org_id: String(row['org_id']),
        evaluation_id: String(row['evaluation_id']),
        execution_id: String(row['execution_id']),
        request_id: String(row['request_id']),
      })),
    );
    expect(outcome).toStrictEqual({ copied: 1, failed: 0 });

    const results = await get(resultsPath(run));
    expect(results.statusCode, results.body).toBe(200);
    expect(results.headers['cache-control']).toBe('private, no-cache');
    expect(results.json()).toStrictEqual(withoutChecks(memberResults));
    const etag = results.headers['etag'];
    expect.assert(typeof etag === 'string');
    expect((await get(resultsPath(run), { 'if-none-match': etag })).statusCode).toBe(304);
    for (const [index, trialId] of run.trialIds.entries()) {
      const trace = await get(tracePath(run, trialId));
      expect(trace.statusCode, trace.body).toBe(200);
      expect(trace.json()).toStrictEqual(memberTraces[index]);
    }
  });

  test('a signed-in member reads a private run results and trace with the session cookie alone', async () => {
    const run = await finishedExecution();
    const [trialId] = run.trialIds;
    expect.assert(trialId);
    const stored = await storedDocuments(run);
    const cookie = { cookie: sessionCookie, origin: 'https://app.example.test' };

    const results = await get(resultsPath(run), cookie);
    expect(results.statusCode, results.body).toBe(200);
    expect(storedView(results.json())).toStrictEqual(stored.results);
    const trace = await get(tracePath(run, trialId), cookie);
    expect(trace.statusCode, trace.body).toBe(200);
    expect(trace.json()).toStrictEqual(stored.traces[0]);

    expectNotFound(await get(resultsPath(run)), 'EXECUTION_RESULTS_NOT_FOUND');
    expectNotFound(await get(tracePath(run, trialId)), 'EXECUTION_TRACE_NOT_FOUND');
  });

  test('a private run is a 404 without sign-in, and another organization can neither read nor switch it', async () => {
    const run = await finishedExecution();
    const [trialId] = run.trialIds;
    expect.assert(trialId);

    expectNotFound(await get(resultsPath(run)), 'EXECUTION_RESULTS_NOT_FOUND');
    expectNotFound(await get(tracePath(run, trialId)), 'EXECUTION_TRACE_NOT_FOUND');

    // A member of another organization is treated as the public: the same 404.
    expectNotFound(await get(resultsPath(run), asKey(outsiderKey)), 'EXECUTION_RESULTS_NOT_FOUND');
    expectNotFound(
      await get(tracePath(run, trialId), asKey(outsiderKey)),
      'EXECUTION_TRACE_NOT_FOUND',
    );

    // A cookie of a non-member, and one that does not verify (expired or invalid), read as public.
    for (const cookie of [outsiderSessionCookie, 'session=expired-session']) {
      expectNotFound(await get(resultsPath(run), { cookie }), 'EXECUTION_RESULTS_NOT_FOUND');
      expectNotFound(await get(tracePath(run, trialId), { cookie }), 'EXECUTION_TRACE_NOT_FOUND');
    }
    // Without the web app's Origin even a member's cookie is not used: the read stays public.
    expectNotFound(
      await get(resultsPath(run), { cookie: sessionCookie }),
      'EXECUTION_RESULTS_NOT_FOUND',
    );

    // The outsider cannot switch it, through their own organization or the owner's.
    expectNotFound(
      await switchTo(run, 'public', { key: outsiderKey, org: otherOrgId }),
      'NOT_FOUND',
    );
    const foreign = await switchTo(run, 'public', { key: outsiderKey, org: orgId });
    expect(foreign.statusCode, foreign.body).toBeGreaterThanOrEqual(400);
    expect(await pendingCopy(run)).toStrictEqual([]);
  });
});
