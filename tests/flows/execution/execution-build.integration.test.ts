import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import {
  evaluationSchema,
  executionListSchema,
  executionSchema,
  inputReferenceSchema,
  inputUploadPlanSchema,
} from '@malm/eval-contracts';
import { eq } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { unusedBuiltIn } from '../../../apps/api/src/auth/built-in/unused.fixture.ts';
import { evaluations } from '../../../apps/api/src/evals/database/tables/evaluations.ts';
import { executions } from '../../../apps/api/src/evals/database/tables/executions.ts';
import { secretCipher } from '../../../apps/api/src/secrets/encryption.ts';
import { buildServers } from '../../../apps/api/src/server.ts';
import {
  dbUrl,
  openDisposablePostgres,
  runCli,
} from '../../support/disposable-postgres.fixture.ts';
import { startFakeS3 } from '../../support/object-storage.fixture.ts';
import { enrollOrganization } from '../../support/organizations.fixture.ts';

const org = '75800000-0000-4000-8000-000000000001';
const bucket = 'run-builds';
const headers = { authorization: 'Bearer malm_run-build' };
const shared = {
  company: { id: 'acme', name: 'Acme', product: { id: 'acme', name: 'Acme' } },
  agents: {
    trials: [
      {
        kind: 'opencode',
        model: 'deepseek/deepseek-flash',
        auth: { kind: 'api-key', key_env: 'MODEL_KEY' },
      },
    ],
  },
  settings: { repetitions: 1, concurrency: 1 },
  scenarios: [
    {
      id: 'list',
      prompt: 'List items.',
      requirements: [
        { id: 'output', kind: 'file', path: '/workspace/result', expect: { exists: true } },
      ],
    },
  ],
};
const modelEnv = { MODEL_KEY: { kind: 'env', from_env: 'MODEL_KEY' } };
const savedSource = { kind: 'npm', package: '@acme/cli', version: '1.0.0' };

describe.skipIf(!dbUrl)('a build given for one run', () => {
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  let servers: Awaited<ReturnType<typeof buildServers>>;
  let origin: string;
  let directory: string;
  let cliEvaluation: string;
  let mcpEvaluation: string;

  const api = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const response = await fetch(`${origin}/v1/orgs/${org}${path}`, {
      method,
      headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json: unknown = await response.json();
    expect(response.ok, JSON.stringify(json)).toBe(true);
    return json;
  };

  const cli = async (args: string[]) => {
    const result = await runCli(origin, args, {
      cwd: directory,
      env: {
        PATH: process.env['PATH'],
        HOME: directory,
        MALM_HOME: directory,
        MALM_API_KEY: 'malm_run-build',
      },
    });
    return { code: result.code, output: jsonObjectSchema.parse(parseJson(result.stdout)) };
  };

  /** Saves an evaluation with its secrets pinned and seals its empty input set. */
  const save = async (config: object) => {
    const evaluation = evaluationSchema.parse(await api('POST', '/evaluations', { config }));
    const plan = inputUploadPlanSchema.parse(
      await api('POST', `/evaluations/${evaluation.id}/uploads`, {
        expected_revision: evaluation.revision,
        files: [],
      }),
    );
    await api('POST', `/uploads/${plan.id}/complete`);
    return evaluation.id;
  };

  const addSecret = async (name: string, use: 'model' | 'trial', destinations: string[]) => {
    const id = uuid();
    await api('POST', '/secrets', {
      id,
      name,
      use,
      auth: { type: 'static' },
      destinations,
      value: 'synthetic-value-never-real',
    });
    return id;
  };

  const savedRow = async (id: string) => {
    const [row] = await database.admin.select().from(evaluations).where(eq(evaluations.id, id));
    return row;
  };

  const frozen = async (executionId: string) => {
    const [row] = await database.admin
      .select({ config: executions.config })
      .from(executions)
      .where(eq(executions.id, executionId));
    expect.assert(row);
    return row.config;
  };

  const submitted = (result: Awaited<ReturnType<typeof cli>>) => {
    expect(result.code, JSON.stringify(result)).toBe(0);
    const data = jsonObjectSchema.parse(result.output['data']);
    const id = jsonObjectSchema.parse(data['execution'])['execution_id'];
    expect.assert(typeof id === 'string');
    return id;
  };

  beforeAll(async () => {
    database = await openDisposablePostgres('run-build');
    await enrollOrganization(database.admin, org, 'Run build');
    storage = await startFakeS3(bucket);
    servers = await buildServers({
      ...unusedBuiltIn,
      pool: await database.connect('malm_api'),
      storage: { store: storage.store, bucket },
      secrets: secretCipher({ active: 'test', keys: { test: 'ab'.repeat(32) } }),
      verifyBuiltInApiKey: () =>
        Promise.resolve({ actor: { kind: 'api-key', id: 'key_run_build' }, org_id: org }),
    });
    origin = await servers.publicApi.listen({ host: '127.0.0.1', port: 0 });
    directory = await realpath(await mkdtemp(join(tmpdir(), 'malm-run-build-')));
    await addSecret('deepseek', 'model', []);
    const staging = await addSecret('staging', 'trial', ['https://staging.example.invalid']);
    cliEvaluation = await save({
      ...shared,
      name: 'Acme CLI',
      source: savedSource,
      interface: { kind: 'cli', command: 'acme' },
      env: modelEnv,
    });
    mcpEvaluation = await save({
      ...shared,
      name: 'Acme MCP',
      interface: {
        kind: 'mcp-http',
        server_name: 'acme',
        url: 'https://staging.example.invalid/mcp',
        auth: { header: 'Authorization', key_env: 'ACME_TOKEN', prefix: 'Bearer ' },
      },
      env: { ...modelEnv, ACME_TOKEN: { id: staging, secret: 'staging', revision: 1 } },
    });
  });

  afterAll(async () => {
    await Promise.all([servers.publicApi.close(), servers.privateApi.close()]);
    await servers.telemetry.shutdown();
    await storage.close();
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });

  test('two runs at the same time each freeze their own build and leave the evaluation alone', async () => {
    const before = await savedRow(cliEvaluation);
    const execute = (spec: string) =>
      cli(['eval', 'execute', '--evaluation', cliEvaluation, '--package', spec]);
    const [first, second] = await Promise.all([
      execute('npm:@acme/cli@2.0.0-rc.1'),
      execute('pypi:acme==2.0.0rc2'),
    ]);
    const ids = [submitted(first), submitted(second)];

    expect((await Promise.all(ids.map(frozen))).map((config) => config.source)).toStrictEqual([
      { kind: 'npm', package: '@acme/cli', version: '2.0.0-rc.1' },
      { kind: 'pypi', package: 'acme', version: '2.0.0rc2' },
    ]);
    expect(await savedRow(cliEvaluation)).toStrictEqual(before);
    const list = executionListSchema.parse(await api('GET', '/executions'));
    expect(
      list.items
        .filter(({ id }) => ids.includes(id))
        .map((item) => item.product_version)
        .sort(),
    ).toStrictEqual(['2.0.0-rc.1', '2.0.0rc2']);
  });

  test('a run without a build keeps the saved one and loads', async () => {
    const id = submitted(await cli(['eval', 'execute', '--evaluation', cliEvaluation]));
    const loaded = executionSchema.parse(await api('GET', `/executions/${id}`));
    expect(loaded.config_snapshot.source).toStrictEqual(savedSource);
  });

  test('an MCP address the secret lists is used for that run only', async () => {
    const before = await savedRow(mcpEvaluation);
    const url = 'https://staging.example.invalid/pr-7/mcp';
    const id = submitted(
      await cli(['eval', 'execute', '--evaluation', mcpEvaluation, '--mcp-url', url]),
    );
    expect((await frozen(id)).interface).toMatchObject({ url });
    expect(await savedRow(mcpEvaluation)).toStrictEqual(before);
  });

  test.each([
    { name: 'a run', flags: [], code: 'EXECUTION_REJECTED' },
    { name: 'a dry run', flags: ['--dry-run'], code: 'SECRET_NOT_READY' },
  ])('$name refuses an MCP address outside the secret destinations', async ({ flags, code }) => {
    const count = (await database.admin.select({ id: executions.id }).from(executions)).length;
    const refused = await cli([
      'eval',
      'execute',
      '--evaluation',
      mcpEvaluation,
      '--mcp-url',
      'https://attacker.example.invalid/mcp',
      ...flags,
    ]);
    expect(refused.code).not.toBe(0);
    expect(refused.output['error']).toMatchObject({
      code,
      message:
        'Secret staging cannot be sent to https://attacker.example.invalid: it is not one of its listed destinations.',
    });
    expect((await database.admin.select({ id: executions.id }).from(executions)).length).toBe(
      count,
    );
  });

  test.each([
    { evaluation: () => mcpEvaluation, flags: ['--package', 'npm:@acme/cli@2.0.0'] },
    { evaluation: () => cliEvaluation, flags: ['--mcp-url', 'https://a.example.invalid/mcp'] },
  ])('a build that does not fit the evaluation is refused: $flags', async (entry) => {
    const refused = await cli([
      'eval',
      'execute',
      '--evaluation',
      entry.evaluation(),
      ...entry.flags,
      '--dry-run',
    ]);
    expect(refused.output['error']).toMatchObject({ code: 'EXECUTION_BUILD_INVALID' });
  });

  const submit = async (evaluationId: string, requestId: string, build: object) => {
    const inputs = inputReferenceSchema.parse(
      await api('GET', `/evaluations/${evaluationId}/inputs`),
    );
    const response = await fetch(`${origin}/v1/orgs/${org}/executions`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        evaluation_id: evaluationId,
        request_id: requestId,
        expected_revision: inputs.revision,
        input_sha256: inputs.sha256,
        build,
      }),
    });
    const json: unknown = await response.json();
    return { status: response.status, body: jsonObjectSchema.parse(json) };
  };

  const release = (version: string) => ({ kind: 'npm', package: '@acme/cli', version });

  test('the same request with a different build conflicts', async () => {
    const requestId = uuid();
    expect((await submit(cliEvaluation, requestId, release('3.0.0'))).status).toBe(202);
    const second = await submit(cliEvaluation, requestId, release('3.0.1'));
    expect(second.status).toBe(409);
    expect(second.body['error']).toMatchObject({ code: 'EXECUTION_REQUEST_CONFLICT' });
  });

  test('a submit with a build that does not fit the evaluation is refused', async () => {
    const count = (await database.admin.select({ id: executions.id }).from(executions)).length;
    const refused = await submit(mcpEvaluation, uuid(), release('3.0.0'));
    expect(refused.status).toBe(400);
    expect(refused.body['error']).toMatchObject({ code: 'EXECUTION_BUILD_INVALID' });
    expect((await database.admin.select({ id: executions.id }).from(executions)).length).toBe(
      count,
    );
  });
});
