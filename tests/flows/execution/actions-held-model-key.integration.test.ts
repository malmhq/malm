import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import type { ExecutionControllerConfig } from '../../../apps/api/src/evals/executions/controller/config.schema.ts';
import {
  controllerModelSecret,
  modelKeyNeeded,
} from '../../../apps/api/src/evals/executions/controller/model-secret.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import {
  deleteHeldProviderSecrets,
  ensureProviderModelSecret,
} from '../../../apps/api/src/evals/executions/controller/sandbox/model-secret.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';

/** Stands in for the provider's secret store: the sealed helper, logging every request. */
const fakeProvider = `
const fs = require('node:fs');
const request = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(__dirname + '/requests.log', request.action + '\\n');
process.stdout.write(JSON.stringify({ action: request.action }));
`;

describe.skipIf(!dbUrl)('a disconnected model key at the sandbox provider', () => {
  const suite = useActionsSuite();

  /** A saved model key already copied to the provider, then used by one running trial. */
  const setup = async (number: number, overrides: Partial<ExecutionControllerConfig> = {}) => {
    const directory = await mkdtemp(join(tmpdir(), 'malm-held-'));
    const helper = join(directory, 'dist/eval-runtime/execution/harbor/harbor-model-secret.py');
    await mkdir(dirname(helper), { recursive: true });
    await writeFile(helper, fakeProvider);
    const config = {
      ...controllerConfig({ CONTROLLER_STATE_DIRECTORY: directory }),
      CONTROLLER_PYTHON: process.execPath,
      CONTROLLER_RUNTIME_DIRECTORY: directory,
      ...overrides,
    };
    const secretId = id(number);
    await suite.admin.execute(sql`INSERT INTO malm.secrets
      (id,org_id,name,"use",kind,auth,destinations,encrypted_token,key_id)
      VALUES (${secretId}::uuid,${org}::uuid,'anthropic','model','static','{"type":"static"}','[]','x','k')`);
    const push = () =>
      ensureProviderModelSecret({
        config,
        orgId: org,
        sandbox: { provider: 'e2b', secret: 'e2b' },
        secret: { id: secretId, revision: 1, name: 'anthropic', provider: 'anthropic', value: 'v' },
        providerCredentials: { E2B_API_KEY: 'fake' },
        run: (request) =>
          Promise.resolve(
            'value' in request
              ? { action: 'write', secret_id: 's', version: 1 }
              : { action: 'get', found: false },
          ),
      });
    await push();

    const start = async (offset: number) => {
      const execution = id(number + offset);
      const request = id(number + offset + 100);
      await suite.insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
      expect.assert(
        await claimTrialAttempt(suite.controllerDb, {
          org_id: org,
          execution_id: execution,
          trial_id: trial.trial_id,
          attempt: 1,
          request_id: request,
          controller_id: controller,
        }),
      );
      const end = (status: 'completed' | 'failed' | 'cancelled') =>
        suite.admin.execute(sql`UPDATE malm.attempts SET status=${status},
          released_at=clock_timestamp() WHERE execution_id=${execution}::uuid`);
      const review = (state: 'queued' | 'requested' | 'verified' | 'failed') =>
        suite.admin.execute(sql`INSERT INTO malm.trial_actions
          (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint)
          VALUES (${execution}::uuid,${request}::uuid,${trial.trial_id},${org}::uuid,1,'review',
            ${state},uuidv7(),'{"key":"k","sha256":"x","bytes":1}')
          ON CONFLICT (execution_id,request_id,trial_id) DO UPDATE SET state=EXCLUDED.state`);
      const cancel = () =>
        suite.admin.execute(sql`UPDATE malm.executions SET cancel_requested_at=clock_timestamp(),
          cancel_requested_by_kind='api-key',cancel_requested_by_id='key_test'
          WHERE id=${execution}::uuid`);
      return Object.assign(end, { review, cancel });
    };
    const end = await start(1);

    /** One cleanup pass; answers whether the provider copy has been deleted. */
    const pass = async () => {
      await deleteHeldProviderSecrets({
        config,
        providerCredentialsOf: () => Promise.resolve({}),
        report: (error) => Promise.reject(new Error(String(error))),
        stillNeeded: (held) => modelKeyNeeded({ config, pool: suite.controllerDb, ...held }),
      });
      const log = await readFile(join(dirname(helper), 'requests.log'), 'utf8').catch(() => '');
      return log.includes('delete');
    };
    const disconnect = () =>
      suite.admin.execute(
        sql`UPDATE malm.secrets SET status='disabled', updated_at=clock_timestamp()
          WHERE id=${secretId}::uuid`,
      );
    const reconnect = async () => {
      await suite.admin.execute(
        sql`UPDATE malm.secrets SET status='active' WHERE id=${secretId}::uuid`,
      );
      await push();
    };
    return {
      start,
      end,
      pass,
      disconnect,
      reconnect,
      close: () => rm(directory, { recursive: true }),
    };
  };

  // A timed-out trial ends as `failed`.
  test.each([
    { status: 'completed' as const, number: 700 },
    { status: 'failed' as const, number: 710 },
    { status: 'cancelled' as const, number: 720 },
  ])('stays while a trial runs and goes once it is $status', async ({ status, number }) => {
    const key = await setup(number);
    expect(await key.pass()).toBe(false);
    await key.disconnect();
    expect(await key.pass()).toBe(false);

    // A new trial is refused the key and does not keep the copy.
    await expect(
      controllerModelSecret({
        pool: suite.controllerDb,
        keysFile: undefined,
        orgId: org,
        agent: {
          kind: 'claude',
          model: 'claude-sonnet-5-5',
          auth: { kind: 'api-key', key_env: 'MODEL_KEY' },
        },
      }),
    ).rejects.toMatchObject({ code: 'SANDBOX_MODEL_SECRET_MISSING' });
    const endLater = await key.start(2);

    await key.end(status);
    expect(await key.pass()).toBe(true);
    await endLater('cancelled');
    await key.close();
  });

  test.each([
    { state: 'verified' as const, number: 750 },
    { state: 'failed' as const, number: 760 },
  ])('stays while the automatic review runs and goes once it is $state', async (done) => {
    const key = await setup(done.number);
    const running = await key.start(2);
    await key.end('completed');
    await key.disconnect();
    await running.review('queued');
    await running('completed');
    expect(await key.pass()).toBe(false);
    await running.review('requested');
    expect(await key.pass()).toBe(false);
    await running.review(done.state);
    expect(await key.pass()).toBe(true);
    await key.close();
  });

  test('goes once a cancelled execution only has a queued review left', async () => {
    const key = await setup(770);
    const running = await key.start(2);
    await key.end('completed');
    await key.disconnect();
    await running.review('queued');
    await running('completed');
    expect(await key.pass()).toBe(false);
    await running.cancel();
    expect(await key.pass()).toBe(true);
    await key.close();
  });

  test('a second disconnect counts the trials started after a reconnect', async () => {
    const key = await setup(740);
    await key.disconnect();
    expect(await key.pass()).toBe(false);
    // No cleanup pass runs between the reconnect and the second disconnect.
    await key.reconnect();
    const endLater = await key.start(2);
    await key.end('completed');
    await key.disconnect();
    expect(await key.pass()).toBe(false);
    await endLater('completed');
    expect(await key.pass()).toBe(true);
    await key.close();
  });

  test('a stuck trial keeps it no longer than the sandbox timeouts', async () => {
    const key = await setup(730, {
      CONTROLLER_PROVIDER_START_TIMEOUT_SEC: 0,
      CONTROLLER_SANDBOX_TIMEOUT_SEC: 1,
    });
    await key.disconnect();
    expect(await key.pass()).toBe(false);
    await delay(2100);
    expect(await key.pass()).toBe(true);
    await key.close();
  });
});
