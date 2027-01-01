import {
  evaluationResultsArtifactSchema,
  executionResultsResponseSchema,
} from '@malm/eval-contracts';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect } from 'vitest';
import { openDatabase, type Database } from '../../../apps/api/src/database/connection.ts';
import { migrate } from '../../../apps/api/src/database/migrate.ts';
import { buildServers } from '../../../apps/api/src/server.ts';
import { createBuiltInAuth } from '../../../apps/api/src/auth/built-in/index.ts';
import { finishCopies } from '../../../apps/api/src/evals/publication/runtime/copy.ts';
import { pendingRowSchema } from '../../../apps/api/src/evals/publication/runtime/runtime.schema.ts';
import {
  createSuiteDatabase,
  type SuiteDatabase,
} from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { createFinishedExecution } from '../../support/finished-run.fixture.ts';

// Equal lengths: the loopback S3 fixture strips the bucket from the path by length.
export const privateBucket = 'run-private';
export const publicBucket = 'run-public1';
const password = 'publication-flow-test';
const baseUrl = 'http://127.0.0.1:3100';

const roleUrl = (databaseUrl: string, role: string) => {
  const value = new URL(databaseUrl);
  value.username = role;
  value.password = password;
  return value.href;
};

type Started = {
  admin: Database;
  controller: Database;
  api: Database;
  origin: string;
  s3: Awaited<ReturnType<typeof startFakeS3>>;
  auth: Awaited<ReturnType<typeof createBuiltInAuth>>;
};

/** One API with a real database, built-in auth and object storage; the run is made per test. */
/** `webOrigin` is where the web app would be, for links. */
export const usePublicationServer = ({ webOrigin }: { webOrigin?: string } = {}) => {
  let started: Started | undefined;
  let suite: SuiteDatabase | undefined;
  let servers: Awaited<ReturnType<typeof buildServers>> | undefined;
  const pools: Database[] = [];

  beforeAll(async () => {
    suite = await createSuiteDatabase('publication');
    const admin = openDatabase(suite.url);
    pools.push(admin);
    await admin.execute(
      sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='malm_api') THEN CREATE ROLE malm_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS; END IF; END $$`,
    );
    await migrate(suite.url);
    for (const role of ['malm_api', 'malm_auth', 'malm_controller']) {
      await admin.execute(sql.raw(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`));
    }
    const api = openDatabase(roleUrl(suite.url, 'malm_api'));
    const controller = openDatabase(roleUrl(suite.url, 'malm_controller'));
    pools.push(api, controller);
    const s3 = await startFakeS3(privateBucket);
    const auth = await createBuiltInAuth({
      databaseUrl: roleUrl(suite.url, 'malm_auth'),
      secret: 'publication-flow-secret-32-characters',
      baseUrl,
    });
    servers = await buildServers({
      pool: api,
      builtInAuth: { handler: auth.handler },
      verifyBuiltInApiKey: auth.verifyApiKey,
      builtInApiKeys: {
        create: auth.createOrganizationApiKey,
        list: auth.listOrganizationApiKeys,
        revoke: auth.revokeOrganizationApiKey,
        creator: auth.apiKeyCreatorId,
      },
      builtInCli: {
        verify: auth.verifyCliAccessToken,
        userIdentity: auth.cliIdentity,
        requireAdmin: auth.requireCliAdmin,
      },
      storage: { store: s3.store, bucket: privateBucket },
      publicationBucket: publicBucket,
      ...(webOrigin
        ? {
            webApp: { origin: webOrigin, apiOrigin: baseUrl, verifySession: auth.verifySession },
          }
        : {}),
    });
    const origin = await servers.publicApi.listen({ host: '127.0.0.1', port: 0 });
    started = { admin, api, controller, origin, s3, auth };
  }, 120000);

  afterAll(async () => {
    await servers?.publicApi.close();
    await servers?.privateApi.close();
    await servers?.telemetry.shutdown();
    await started?.auth.close();
    await started?.s3.close();
    await Promise.all(pools.map((pool) => pool.$client.end()));
    await suite?.drop();
  });

  const server = () => {
    expect.assert(started, 'The publication server did not start.');
    return started;
  };

  /** A member of a fresh organization with an API key, and a finished run in it. */
  const newExecution = async (
    options: Partial<
      Pick<
        Parameters<typeof createFinishedExecution>[0],
        'redactionChecked' | 'withResults' | 'reviews' | 'adjustTrial' | 'neverStarted'
      >
    > = {},
  ) => {
    const { auth, admin, controller, s3, origin } = server();
    const context = await auth.auth.$context;
    const user = await context.internalAdapter.createUser(
      { email: `${randomUUID()}@example.test`, name: 'Owner', emailVerified: false },
      { method: 'admin' },
    );
    const org = await auth.auth.api.createOrganization({
      body: { name: 'Publication', slug: randomUUID(), userId: user.id },
    });
    const { key } = await auth.createOrganizationApiKey(org.id, user.id, { name: 'flow test' });
    const run = await createFinishedExecution({
      admin,
      controller,
      store: s3.store,
      bucket: privateBucket,
      orgId: org.id,
      ...options,
    });
    const base = `${origin}/v1/orgs/${org.id}/executions/${run.executionId}`;
    const member = { authorization: `Bearer ${key}` };
    return {
      run,
      key,
      get: (path: string, headers: Record<string, string> = {}) =>
        fetch(`${base}/${path}`, { headers }),
      memberGet: (path: string) => fetch(`${base}/${path}`, { headers: member }),
      setVisibility: (visibility: 'public' | 'private') =>
        fetch(`${base}/visibility`, {
          method: 'PUT',
          headers: { ...member, 'content-type': 'application/json' },
          body: JSON.stringify({ visibility }),
        }),
    };
  };

  /** The real publisher pass: finish every pending copy once. */
  const publish = async (store = server().s3.store) => {
    const { admin, api } = server();
    const pending = pendingRowSchema.array().parse(
      (
        await admin.execute(sql`SELECT p.org_id,x.evaluation_id,p.execution_id,p.request_id
          FROM malm.publications p JOIN malm.executions x ON x.org_id=p.org_id AND x.id=p.execution_id
          WHERE p.visibility='public' AND p.copy_state='pending'`)
      ).rows,
    );
    return finishCopies(
      { apiPool: api, store, privateBucket, publicationBucket: publicBucket },
      pending,
    );
  };

  /**
   * A publisher pass held at its first write to the public bucket, so a request can be made
   * while the copy is known to be running. Release it with `release()`.
   */
  const publishHeld = () => {
    const { s3 } = server();
    let release = () => {};
    let reach = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const store: typeof s3.store = {
      ...s3.store,
      replace: async (...args) => {
        reach();
        await released;
        return s3.store.replace(...args);
      },
    };
    return { reached, release, result: publish(store) };
  };

  const publications = async (executionId: string) =>
    (
      await server().admin.execute(
        sql`SELECT visibility,copy_state FROM malm.publications WHERE execution_id=${executionId}::uuid`,
      )
    ).rows;

  return { server, newExecution, publish, publishHeld, publications };
};

/** A member's results response as anyone else reads it: no check lists, facts, medians or p50. */
export const withoutChecks = (value: unknown) => {
  const document = executionResultsResponseSchema.parse(value);
  delete document.execution.p50_duration_ms;
  for (const trial of document.execution.trials) {
    delete trial.checks;
    delete trial.facts;
    delete trial.medians;
    delete trial.median_deltas;
  }
  return document;
};

const without = (value: object, keys: string[]) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

/** A results response without everything the API adds: what the run stored. */
export const storedView = (value: unknown) => {
  const document = withoutChecks(value);
  const { trials, scenarios } = document.execution;
  return evaluationResultsArtifactSchema.parse({
    ...document,
    execution: {
      ...without(document.execution, ['cells']),
      trials: trials.map((trial) => without(trial, ['duration_ms'])),
      scenarios: scenarios.map((scenario) => without(scenario, ['status'])),
    },
  });
};
