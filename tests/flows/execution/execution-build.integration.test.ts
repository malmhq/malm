import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { jsonObjectSchema, parseJson } from '@malm/contracts';
import {
  evaluationSchema,
  executionBuildSchema,
  executionListSchema,
  executionSchema,
  inputManifestSchema,
  inputReferenceSchema,
  inputUploadPlanSchema,
} from '@malm/eval-contracts';
import { eq } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { unusedBuiltIn } from '../../../apps/api/src/auth/built-in/unused.fixture.ts';
import { readBuildUpload } from '../../../apps/api/src/evals/executions/execution-build.ts';
import { evaluations } from '../../../apps/api/src/evals/database/tables/evaluations.ts';
import { executions } from '../../../apps/api/src/evals/database/tables/executions.ts';
import { uploads } from '../../../apps/api/src/evals/database/tables/uploads.ts';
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
        harness: 'opencode',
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
    { name: 'a dry run', flags: ['--dry-run'], code: 'EXECUTION_BLOCKED' },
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
    const error = jsonObjectSchema.parse(refused.output['error']);
    expect(error['code']).toBe(code);
    expect(error['message']).toContain(
      'Secret staging cannot be sent to https://attacker.example.invalid: it is not one of its listed destinations.',
    );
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
    expect(refused.output['error']).toMatchObject({
      code: 'EXECUTION_BLOCKED',
      details: { blockers: [expect.objectContaining({ code: 'EXECUTION_BUILD_INVALID' })] },
    });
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

  /** A real npm tarball, packed by npm itself. */
  const tarball = async (version: string) => {
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({ name: 'acme-auth-cli', version }),
    );
    await promisify(execFile)('npm', ['pack', '--silent'], { cwd: directory });
    return `./acme-auth-cli-${version}.tgz`;
  };

  const wheel = async (version: string) => {
    const name = `acme-${version}-py3-none-any.whl`;
    await writeFile(join(directory, name), 'wheel bytes');
    return name;
  };

  const executeFile = (evaluationId: string, file: string, ...flags: string[]) =>
    cli(['eval', 'execute', '--evaluation', evaluationId, '--package-file', file, ...flags]);

  const runInputs = async (executionId: string) => {
    const [row] = await database.admin
      .select({ inputs: executions.inputs })
      .from(executions)
      .where(eq(executions.id, executionId));
    expect.assert(row?.inputs);
    return inputManifestSchema.parse(
      await storage.store.readJson({ bucket, key: row.inputs.key }, inputManifestSchema),
    );
  };

  test('an uploaded tarball and wheel each run once and never become the saved inputs', async () => {
    const before = await savedRow(cliEvaluation);
    // A setup upload left open must neither block a build upload nor be blocked by one.
    const open = inputUploadPlanSchema.parse(
      await api('POST', `/evaluations/${cliEvaluation}/uploads`, {
        expected_revision: before?.revision,
        files: [],
      }),
    );
    const files = [await tarball('2.1.0-rc.1'), await wheel('2.1.0+local.1')];
    const results = await Promise.all(files.map((file) => executeFile(cliEvaluation, file)));
    const ids = results.map((result) => submitted(result));

    expect((await Promise.all(ids.map(frozen))).map((config) => config.source)).toStrictEqual([
      { kind: 'package', path: 'acme-auth-cli-2.1.0-rc.1.tgz', version: '2.1.0-rc.1' },
      { kind: 'package', path: 'acme-2.1.0+local.1-py3-none-any.whl', version: '2.1.0+local.1' },
    ]);
    expect(
      (await Promise.all(ids.map(runInputs))).map((manifest) => manifest.files.map((f) => f.path)),
    ).toStrictEqual([['acme-auth-cli-2.1.0-rc.1.tgz'], ['acme-2.1.0+local.1-py3-none-any.whl']]);
    expect(await savedRow(cliEvaluation)).toStrictEqual(before);
    await api('POST', `/uploads/${open.id}/complete`);
  });

  test('a build upload is accepted only by the organization and evaluation that sealed it', async () => {
    const other = await save({
      ...shared,
      name: 'Acme other CLI',
      interface: { kind: 'cli', command: 'acme' },
      source: savedSource,
      env: modelEnv,
    });
    const executionId = submitted(await executeFile(other, await tarball('4.0.0')));
    const [, , , , , uploadId] = (await runInputs(executionId)).files[0]?.key.split('/') ?? [];
    expect.assert(uploadId);
    const build = { kind: 'upload', upload_id: uploadId, version: '4.0.0' };

    const elsewhere = await submit(cliEvaluation, uuid(), build);
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.body['error']).toMatchObject({ code: 'EXECUTION_BUILD_INVALID' });

    // Row security hides another organization's rows over HTTP, so read with a connection that sees
    // them all: each call differs from the accepted one in exactly one thing.
    const read = (orgId: string, evaluationId: string) =>
      database.admin.transaction((client) =>
        readBuildUpload(client, { orgId, evaluationId }, executionBuildSchema.parse(build)),
      );
    expect({
      own: (await read(org, other))?.path,
      otherOrganization: await read(uuid(), other),
      otherEvaluation: await read(org, cliEvaluation),
    }).toStrictEqual({
      own: 'acme-auth-cli-4.0.0.tgz',
      otherOrganization: undefined,
      otherEvaluation: undefined,
    });
  });

  /** A CLI evaluation of its own, so a test may change its saved inputs. */
  const cliCopy = (name: string, source: object = savedSource) =>
    save({
      ...shared,
      name,
      interface: { kind: 'cli', command: 'acme' },
      source,
      env: modelEnv,
    });

  /** One-file upload through the API, as setup does it or marked as a build. */
  const uploadFile = async (
    evaluationId: string,
    path: string,
    { build, seal }: { build?: true; seal: boolean },
  ) => {
    const body = Buffer.from('packed');
    const sha256 = createHash('sha256').update(body).digest('hex');
    const plan = inputUploadPlanSchema.parse(
      await api('POST', `/evaluations/${evaluationId}/uploads`, {
        expected_revision: (await savedRow(evaluationId))?.revision,
        files: [{ path, bytes: body.length, sha256 }],
        ...(build ? { build } : {}),
      }),
    );
    const put = await fetch(`${origin}/v1/orgs/${org}/uploads/${plan.id}/files/0`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/octet-stream' },
      body,
    });
    expect(put.status).toBe(200);
    if (seal) {
      await api('POST', `/uploads/${plan.id}/complete`);
    }
    return plan.id;
  };

  test.each([
    { name: 'a setup upload', options: { seal: true } },
    { name: 'an unsealed build upload', options: { build: true as const, seal: false } },
  ])('$name is refused as a build', async ({ options }) => {
    const evaluationId = await cliCopy('Acme refused upload');
    const uploadId = await uploadFile(evaluationId, 'acme-5.0.0.tgz', options);
    const build = { kind: 'upload', upload_id: uploadId, version: '5.0.0' };
    const refused = await submit(evaluationId, uuid(), build);
    expect(refused.status).toBe(400);
    expect(refused.body['error']).toMatchObject({
      code: 'EXECUTION_BUILD_INVALID',
      message: 'This upload is not a sealed build upload of this evaluation.',
    });
  });

  test('an uploaded package replaces the saved package file of the same name', async () => {
    const file = await tarball('6.0.0');
    const path = file.slice('./'.length);
    const evaluationId = await cliCopy('Acme packed', { kind: 'package', path, version: '6.0.0' });
    await uploadFile(evaluationId, path, { seal: true });
    const id = submitted(await executeFile(evaluationId, file));
    const files = (await runInputs(id)).files;
    expect(files.map((item) => [item.path, item.bytes > 'packed'.length])).toStrictEqual([
      [path, true],
    ]);
  });

  test('an uploaded package never replaces an unrelated input of the same name', async () => {
    const file = await tarball('6.1.0');
    const evaluationId = await cliCopy('Acme clash');
    await uploadFile(evaluationId, file.slice('./'.length), { seal: true });
    const refused = await executeFile(evaluationId, file);
    expect(refused.output['error']).toMatchObject({
      message: 'The evaluation already has another input named acme-auth-cli-6.1.0.tgz.',
    });
  });

  const uploadCount = async () =>
    (await database.admin.select({ id: uploads.id }).from(uploads)).length;

  test.each([
    {
      name: 'whose version is not valid',
      evaluation: () => cliEvaluation,
      file: () => wheel('1'.repeat(129)),
      message: `the package's version "${'1'.repeat(129)}" is not valid`,
    },
    {
      name: 'for a remote MCP evaluation',
      evaluation: () => mcpEvaluation,
      file: () => wheel('7.0.0'),
      message: 'this evaluation tests a mcp-http interface',
    },
    {
      name: 'that unpacks past the limit',
      evaluation: () => cliEvaluation,
      file: async () => {
        const block = Buffer.alloc(1024 ** 2);
        const blocks = Readable.from(Array.from({ length: 513 }, () => block));
        await pipeline(blocks, createGzip(), createWriteStream(join(directory, 'huge.tgz')));
        return './huge.tgz';
      },
      message: 'the tarball is too large: it unpacks to more than 512 MiB.',
    },
  ])('a package $name is refused before anything is uploaded', async (entry) => {
    const before = await uploadCount();
    const refused = await executeFile(entry.evaluation(), await entry.file());
    const message: unknown = expect.stringContaining(entry.message);
    expect(refused.output['error']).toMatchObject({
      code: 'INVALID_ARGUMENTS',
      message,
    });
    expect(await uploadCount()).toBe(before);
  });

  test.each([
    { name: 'with --dry-run', file: 'acme-1.0.0-py3-none-any.whl', flags: ['--dry-run'] },
    { name: 'that is not a package', file: 'package.json', flags: [] },
    { name: 'that does not exist', file: 'missing.tgz', flags: [] },
  ])('--package-file is refused $name', async ({ file, flags }) => {
    const refused = await executeFile(cliEvaluation, file, ...flags);
    expect(refused.output['error']).toMatchObject({ code: 'INVALID_ARGUMENTS' });
  });
});
