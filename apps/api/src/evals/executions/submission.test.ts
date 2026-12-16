import { expect, test, vi } from 'vitest';
import { NodePgSession, NodePgTransaction } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { ApiError, actorSchema, organizationSchema } from '@malm/contracts';
import { hostedEvalConfigSchema } from '@malm/eval-contracts';
import { openDatabase } from '../../database/connection.ts';
import type { Transaction } from '../../database/connection.ts';
import type { TenantTransaction } from '../database/client.ts';
import { submitExecution } from './submission.ts';

const selection = vi.hoisted(() => ({ provider: 'docker' }));

vi.mock('../../sandboxes/service.ts', () => ({
  readSandboxSelection: () => Promise.resolve({ provider: selection.provider }),
}));
vi.mock('./admission.ts', () => ({
  requireSupportedProfile: () => undefined,
  executionCredentialReadiness: () => Promise.resolve({ blockers: [] }),
}));
vi.mock('./history/replay.ts', () => ({
  readInitialSubmissionReplay: () => Promise.resolve(null),
}));
vi.mock('./records.schema.ts', () => ({
  definitionRowSchema: { parse: (row: unknown) => row },
}));

const sha = 'a'.repeat(64);
const manifest = { key: 'inputs', revision: 1, sha256: sha, bytes: 1 };
const config = hostedEvalConfigSchema.parse({
  name: 'Fixture evaluation',
  evaluation_id: 'fixture-evaluation',
  company: {
    id: 'malm',
    name: 'Malm',
    logo_url: 'https://example.invalid/logo.svg',
    product: { id: 'mtest', name: 'MTEST' },
  },
  source: { kind: 'npm', package: 'docs', version: '1.0.0' },
  interface: { kind: 'plugin', commands: ['example'] },
  env: {
    MODEL_KEY: { kind: 'env', from_env: 'MODEL_KEY' },
    VERCEL_TOKEN: { kind: 'env', from_env: 'VERCEL_TOKEN' },
  },
  agents: {
    trials: [{ kind: 'codex', model: 'gpt-5.5', auth: { kind: 'api-key', key_env: 'MODEL_KEY' } }],
  },
  settings: { repetitions: 1, concurrency: 1 },
  scenarios: [
    {
      id: 'one',
      prompt: 'Do the task.',
      requirements: [
        {
          id: 'help',
          kind: 'cli',
          match: { any_of: [{ prefix: ['example', '--help'] }] },
          expect: { exit_code: 0 },
        },
      ],
    },
  ],
});

const tenant: TenantTransaction = (work) => {
  const database = openDatabase('postgresql://fixture@127.0.0.1:1/malm');
  const dialect = new PgDialect();
  // The definition query selects the config, revision and input manifest, as arrays.
  Object.defineProperty(database.$client, 'query', {
    value: () => Promise.resolve({ rows: [[config, 1, manifest]] }),
  });
  const client: Transaction = new NodePgTransaction(
    dialect,
    new NodePgSession(database.$client, dialect, undefined),
    undefined,
  );
  return work(
    client,
    organizationSchema.parse({ id: '00000000-0000-4000-8000-000000000001', status: 'active' }),
    actorSchema.parse({ kind: 'user', id: 'user' }),
  ).finally(() => database.$client.end());
};

test('submission refuses an env named after the selected provider credential', async () => {
  selection.provider = 'vercel';
  const refused = await submitExecution({
    tenant,
    store: { verify: vi.fn(), readJson: vi.fn() },
    bucket: 'bucket',
    orgId: '00000000-0000-4000-8000-000000000001',
    evaluationId: '00000000-0000-4000-8000-000000000004',
    body: {
      evaluation_id: '00000000-0000-4000-8000-000000000004',
      request_id: '00000000-0000-4000-8000-000000000003',
      expected_revision: 1,
      input_sha256: sha,
    },
  }).catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(ApiError);
  expect(refused).toMatchObject({ status: 409, code: 'SANDBOX_ENV_RESERVED' });
});
