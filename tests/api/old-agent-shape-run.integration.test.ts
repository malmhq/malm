import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { buildServers } from '../../apps/api/src/server.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { dbUrl, openDisposablePostgres, runCli } from '../support/disposable-postgres.fixture.ts';
import { createFinishedExecution } from '../support/finished-run.fixture.ts';
import { startFakeS3 } from '../support/object-storage.fixture.ts';

describe.skipIf(!dbUrl)('a run sealed before the harness, model and host migration', () => {
  const org = randomUUID();
  let database: Awaited<ReturnType<typeof openDisposablePostgres>>;
  let servers: Awaited<ReturnType<typeof buildServers>>;
  let storage: Awaited<ReturnType<typeof startFakeS3>>;
  let run: Awaited<ReturnType<typeof createFinishedExecution>>;
  let origin: string;
  let home: string;

  const cli = (args: string[]) =>
    runCli(origin, args, {
      env: { PATH: process.env['PATH'], HOME: home, MALM_HOME: home, MALM_API_KEY: 'malm_key' },
      cwd: home,
    });

  beforeAll(async () => {
    database = await openDisposablePostgres('old_shape_run');
    storage = await startFakeS3('old-shape-run');
    run = await createFinishedExecution({
      admin: database.admin,
      controller: await database.connect('malm_controller'),
      store: storage.store,
      bucket: 'old-shape-run',
      orgId: org,
    });
    // As the migration leaves it: the config changed, the sealed evidence names the old hash.
    await database.admin.execute(sql`UPDATE malm.executions SET
      sealed_config_sha256=selection->'manifest'->>'config_sha256',
      config=jsonb_set(config,'{name}','"Rewritten"') WHERE id=${run.executionId}`);
    servers = await buildServers({
      storage: { store: storage.store, bucket: 'old-shape-run' },
      ...unusedBuiltIn,
      pool: await database.connect('malm_api'),
      verifyBuiltInApiKey: () =>
        Promise.resolve({
          actor: { kind: 'api-key', id: 'fixture-key' },
          org_id: org,
          organization_name: 'Old shape',
        }),
    });
    origin = await servers.publicApi.listen({ host: '127.0.0.1', port: 0 });
    home = await mkdtemp(join(tmpdir(), 'malm-old-shape-'));
  }, 120000);

  afterAll(async () => {
    await servers.publicApi.close();
    await servers.privateApi.close();
    await servers.telemetry.shutdown();
    await storage.close();
    await database.close();
    await rm(home, { recursive: true, force: true });
  });

  test('still opens its status, results and download', async () => {
    const id = run.executionId;
    for (const args of [
      ['execution', 'show', id],
      ['execution', 'results', id],
      ['execution', 'download', id, '--output', join(home, 'out')],
    ]) {
      expect(await cli(args)).toMatchObject({ code: 0 });
    }
  }, 60000);

  test('refuses a regrade and says to run it again', async () => {
    const result = await cli([
      'execution',
      'grade',
      '--evaluation',
      run.evaluationId,
      '--execution',
      run.executionId,
    ]);
    expect(result.code).toBe(1);
    expect(result.stdout + result.stderr).toContain('EXECUTION_PREDATES_AGENT_SHAPE');
  }, 60000);
});
