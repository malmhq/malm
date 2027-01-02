import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { sandboxIntentLabel } from '@malm/eval-contracts';
import { withDatabaseSession } from '../../../apps/api/src/database/connection.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import { endReplacedReleaseExecutions } from '../../../apps/api/src/evals/executions/controller/release-replaced.ts';
import {
  requeueOwnAttempts,
  requeueStaleJobs,
  retryWaitingJobs,
} from '../../../apps/api/src/evals/executions/controller/requeue-pass.ts';
import { requeueAttempt } from '../../../apps/api/src/evals/executions/controller/requeue.ts';
import { prepareProviderLaunch } from '../../../apps/api/src/evals/executions/controller/runtime/provider.ts';
import { secretCipher } from '../../../apps/api/src/secrets/encryption.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, evaluation, id, org, trial, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

/** A provider account in `machines.json`; it records each key it was sent, and fails while `down` exists. */
const helper = `
const fs = require('node:fs');
const request = JSON.parse(fs.readFileSync(0, 'utf8'));
const root = process.argv[1].split('/dist/')[0];
fs.appendFileSync(root + '/keys.log', fs.readFileSync(request.key_file, 'utf8') + '\\n');
if (fs.existsSync(root + '/down')) process.exit(1);
const machines = JSON.parse(fs.readFileSync(root + '/machines.json', 'utf8'));
const carries = ({ labels }) => Object.entries(request.labels).every(([name, value]) => labels[name] === value);
if (request.action === 'find') {
  const found = machines.find(carries);
  process.stdout.write(JSON.stringify(found ? { found: true, ...found } : { found: false }));
} else {
  const left = machines.filter((machine) => machine.sandbox_id !== request.sandbox_id || !carries(machine));
  fs.writeFileSync(root + '/machines.json', JSON.stringify(left));
  process.stdout.write(JSON.stringify({ stopped: true }));
}
`;
const neighbour = id(6);
const keys = { active: 'k', keys: { k: '1'.repeat(64) } };

describe.skipIf(!dbUrl)('a controller that restarts without its disk', () => {
  const suite = useActionsSuite();
  let runtime: string;
  let state: string;

  beforeAll(async () => {
    const sealed = secretCipher(keys).encrypt(
      JSON.stringify({ value: 'fixture-provider-key', history: [] }),
      { org_id: org, id: id(360), revision: 1 },
    );
    await suite.admin.execute(sql`INSERT INTO malm.secrets
      (id,org_id,name,"use",kind,auth,destinations,encrypted_token,key_id)
      VALUES (${id(360)}::uuid,${org}::uuid,'e2b','sandbox','static','{"type":"static"}','[]',
        ${sealed.encrypted_token},${sealed.key_id})`);
    await suite.admin.execute(sql`INSERT INTO malm.sandbox_selections(org_id,provider,secret_id)
      VALUES (${org}::uuid,'e2b',${id(360)}::uuid)`);
  });
  beforeEach(async () => {
    runtime = await mkdtemp(join(await realpath(tmpdir()), 'malm-lost-disk-'));
    state = join(runtime, 'state');
    const script = join(runtime, 'dist/eval-runtime/execution/harbor/harbor-sandbox-control.py');
    await mkdir(dirname(script), { recursive: true });
    await writeFile(script, helper);
    await writeFile(join(runtime, 'keys.json'), JSON.stringify(keys), { mode: 0o600 });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await suite.admin.execute(sql`DELETE FROM malm.executions`);
    await rm(runtime, { recursive: true, force: true });
  });

  const configOf = (owner: string) => ({
    ...controllerConfig({
      CONTROLLER_ID: owner,
      CONTROLLER_STATE_DIRECTORY: state,
      CONTROLLER_RUNTIME_DIRECTORY: runtime,
      CONTROLLER_PYTHON: process.execPath,
    }),
    SECRET_KEYS_FILE: join(runtime, 'keys.json'),
  });

  const machines = async () =>
    [
      ...(await readFile(join(runtime, 'machines.json'), 'utf8')).matchAll(
        /"sandbox_id":"([^"]+)"/gu,
      ),
    ].map(([, name]) => name);
  const keyFiles = async () =>
    (await readdir(state, { recursive: true }).catch(() => [])).filter((name) =>
      name.endsWith('provider-key'),
    );
  /** The attempts whose leftover machine could not be checked. */
  const unchecked = async () =>
    (await readdir(state, { recursive: true }).catch(() => [])).filter((name) =>
      name.endsWith('.unchecked-start'),
    ).length;
  const retry = async (loop: ReturnType<typeof controllerLoop>) => {
    loop.retryAfter.clear();
    retryWaitingJobs(loop);
    await Promise.all(loop.parentJobs.values());
  };
  const sentKeys = async () =>
    (await readFile(join(runtime, 'keys.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
  const attempt = async (number: number) =>
    (
      await suite.admin.execute(sql`SELECT status,controller_id FROM malm.attempts
        WHERE execution_id=${id(number)}::uuid`)
    ).rows;

  /** A launched trial whose machine still runs beside others, and whose controller lost its disk. */
  const launchedThenLost = async (
    number: number,
    { holder = controller, provider = 'e2b' } = {},
  ) => {
    const execution = id(number);
    await suite.insertExecution({
      execution,
      request: id(number + 100),
      status: 'queued',
      queuedAttempt: true,
      preparation: true,
    });
    const scope = await claimTrialAttempt(suite.controllerDb, {
      org_id: org,
      execution_id: execution,
      trial_id: trial.trial_id,
      attempt: 1,
      request_id: id(number + 100),
      controller_id: holder,
    });
    expect.assert(scope);
    const root = join(state, 'launch');
    await mkdir(root, { recursive: true });
    const { intent } = await prepareProviderLaunch({
      config: configOf(holder),
      pool: suite.controllerDb,
      scope,
      root,
      signal: new AbortController().signal,
      provider,
      keyFile: join(root, 'control/provider-key'),
    });
    await rm(state, { recursive: true });
    const other = (labels: Record<string, string>) => ({ ...intent.labels, ...labels });
    await writeFile(
      join(runtime, 'machines.json'),
      JSON.stringify([
        { sandbox_id: 'rerun', labels: other({ [sandboxIntentLabel]: id(900) }) },
        { sandbox_id: 'another-attempt', labels: other({ 'malm.io/attempt': '2' }) },
        { sandbox_id: 'another-execution', labels: other({ 'malm.io/execution': id(901) }) },
        { sandbox_id: 'another-organization', labels: other({ 'malm.io/org': id(902) }) },
        { sandbox_id: 'not-malm', labels: {} },
        { sandbox_id: 'own', labels: intent.labels },
      ]),
    );
    return scope;
  };
  const others = [
    'rerun',
    'another-attempt',
    'another-execution',
    'another-organization',
    'not-malm',
  ];
  const loopWith = (errors: unknown[] = []) =>
    controllerLoop(
      { config: configOf(controller), pool: suite.controllerDb, store: suite.store },
      (error) => errors.push(error),
    );

  test('stops the machine of its trial, and no other, before the trial runs again', async () => {
    await launchedThenLost(600);
    await requeueOwnAttempts(loopWith());
    expect({
      machines: await machines(),
      attempt: await attempt(600),
      keyFiles: await keyFiles(),
      sentKeys: [...new Set(await sentKeys())],
    }).toStrictEqual({
      machines: others,
      attempt: [{ status: 'queued', controller_id: null }],
      keyFiles: [],
      sentKeys: ['{"E2B_API_KEY":"fixture-provider-key"}'],
    });
  });

  test('a provider that stays down delays the trial by one retry and leaves no key file', async () => {
    await launchedThenLost(610);
    await writeFile(join(runtime, 'down'), '');
    const errors: unknown[] = [];
    const loop = loopWith(errors);
    await requeueOwnAttempts(loop);
    expect({
      errors,
      waiting: loop.waitingJobs.size,
      attempt: await attempt(610),
      keyFiles: await keyFiles(),
    }).toStrictEqual({
      errors: [expect.objectContaining({ code: 'SANDBOX_PROVIDER_UNREACHABLE' })],
      waiting: 1,
      attempt: [{ status: 'preparing', controller_id: controller }],
      keyFiles: [],
    });
    await retry(loop);
    expect({
      errors: errors.length,
      unchecked: await unchecked(),
      waiting: loop.waitingJobs.size,
      attempt: await attempt(610),
      keyFiles: await keyFiles(),
      calls: (await sentKeys()).length,
    }).toStrictEqual({
      errors: 1,
      unchecked: 1,
      waiting: 0,
      attempt: [{ status: 'queued', controller_id: null }],
      keyFiles: [],
      calls: 2,
    });
  });

  test('requeues the trial at once when the sandbox key is gone', async () => {
    await launchedThenLost(615);
    const use = (status: string) =>
      suite.admin.execute(sql`UPDATE malm.secrets SET status=${status} WHERE id=${id(360)}::uuid`);
    await use('disabled');
    const errors: unknown[] = [];
    try {
      await requeueOwnAttempts(loopWith(errors));
    } finally {
      await use('active');
    }
    expect({
      errors,
      attempt: await attempt(615),
      calls: await sentKeys(),
      unchecked: await unchecked(),
    }).toStrictEqual({
      errors: [],
      attempt: [{ status: 'queued', controller_id: null }],
      calls: [],
      unchecked: 1,
    });
  });

  test('never sends the key of the chosen provider to the one the trial ran on', async () => {
    await launchedThenLost(616, { provider: 'slashinfra' });
    await requeueOwnAttempts(loopWith());
    expect({
      attempt: await attempt(616),
      calls: await sentKeys(),
      unchecked: await unchecked(),
    }).toStrictEqual({
      attempt: [{ status: 'queued', controller_id: null }],
      calls: [],
      unchecked: 1,
    });
  });

  test('a key file that cannot be read delays the trial, and its machine is stopped later', async () => {
    await launchedThenLost(617);
    const keysFile = join(runtime, 'keys.json');
    await writeFile(keysFile, 'unreadable');
    const errors: unknown[] = [];
    const loop = loopWith(errors);
    await requeueOwnAttempts(loop);
    expect({
      errors: errors.length,
      waiting: loop.waitingJobs.size,
      machines: await machines(),
      attempt: await attempt(617),
    }).toStrictEqual({
      errors: 1,
      waiting: 1,
      machines: [...others, 'own'],
      attempt: [{ status: 'preparing', controller_id: controller }],
    });
    await writeFile(keysFile, JSON.stringify(keys));
    await retry(loop);
    expect({ machines: await machines(), attempt: await attempt(617) }).toStrictEqual({
      machines: others,
      attempt: [{ status: 'queued', controller_id: null }],
    });
  });

  test('requeues the trial of a gone controller without asking the provider', async () => {
    await launchedThenLost(625, { holder: neighbour });
    await writeFile(join(runtime, 'down'), '');
    const errors: unknown[] = [];
    await requeueStaleJobs(loopWith(errors));
    expect({ errors, attempt: await attempt(625), calls: await sentKeys() }).toStrictEqual({
      errors: [],
      attempt: [{ status: 'queued', controller_id: null }],
      calls: [],
    });
  });

  test('leaves the machine of a trial another live controller holds', async () => {
    const scope = await launchedThenLost(620, { holder: neighbour });
    await withDatabaseSession(suite.controllerDb, async (session) => {
      const lock = sql`hashtextextended(${'malm-controller:' + neighbour},0)`;
      await session.execute(sql`SELECT pg_advisory_lock(${lock})`);
      await requeueAttempt(configOf(controller), suite.controllerDb, scope);
      await session.execute(sql`SELECT pg_advisory_unlock(${lock})`);
    });
    expect({ machines: await machines(), calls: await sentKeys() }).toStrictEqual({
      machines: [...others, 'own'],
      calls: [],
    });
    expect(await attempt(620)).toMatchObject([{ controller_id: neighbour }]);
  });

  test('requeues a modal trial without asking the provider', async () => {
    await launchedThenLost(630, { provider: 'modal' });
    await requeueOwnAttempts(loopWith());
    expect({
      attempt: await attempt(630),
      calls: await sentKeys(),
      unchecked: await unchecked(),
    }).toStrictEqual({
      attempt: [{ status: 'queued', controller_id: null }],
      calls: [],
      unchecked: 0,
    });
  });

  /** A lost trial whose evidence is saved, in a run pinned to a release this controller lacks. */
  const savedInReplacedExecution = async (number: number) => {
    await launchedThenLost(number);
    const action = {
      protocol: 'controller_execution_action_v1',
      scope: {
        org_id: org,
        evaluation_id: evaluation,
        execution_id: id(number),
        request_id: id(number + 100),
        controller_id: controller,
        action_revision: 1,
      },
      phase: 'trials',
      state: 'claimed',
      artifact_sha256: 'c'.repeat(64),
      resources: {
        concurrency: 1,
        cpu_millis: 500,
        memory_mib: 768,
        disk_mib: 128,
        pids: 192,
        timeout_seconds: 0,
      },
    };
    await suite.admin.execute(sql`UPDATE malm.execution_states
      SET action=${JSON.stringify(action)}::jsonb WHERE execution_id=${id(number)}::uuid`);
    // Its evidence is saved, so the trial is not requeued: ending the run releases it.
    await suite.admin.execute(sql`UPDATE malm.attempts SET capture='{"state":"applied"}'::jsonb
      WHERE execution_id=${id(number)}::uuid`);
  };

  test('stops the machine of a trial that ends because an upgrade replaced its release', async () => {
    await savedInReplacedExecution(640);
    const loop = loopWith();
    await requeueOwnAttempts(loop);
    expect(await machines()).toContain('own');
    await endReplacedReleaseExecutions(loop);
    expect({
      machines: await machines(),
      keyFiles: await keyFiles(),
      status: (await attempt(640))[0]?.['status'],
    }).toStrictEqual({ machines: others, keyFiles: [], status: 'failed' });
  });

  test('a replaced run with several saved trials waits once for each while the provider is down', async () => {
    await savedInReplacedExecution(650);
    for (const repeat of ['2', '3', '4']) {
      const trialId = trial.trial_id.replace(/repeat-1$/u, `repeat-${repeat}`);
      await suite.admin.execute(sql`INSERT INTO malm.attempts
        SELECT (jsonb_populate_record(a,jsonb_build_object('trial_id',${trialId}::text))).*
        FROM malm.attempts a WHERE execution_id=${id(650)}::uuid AND trial_id=${trial.trial_id}`);
    }
    await writeFile(join(runtime, 'down'), '');
    const errors: unknown[] = [];
    const loop = loopWith(errors);
    await endReplacedReleaseExecutions(loop);
    for (let tries = 0; tries < 6 && loop.waitingJobs.size; tries += 1) {
      await retry(loop);
    }
    expect({
      errors,
      waiting: loop.waitingJobs.size,
      statuses: (await attempt(650)).map(({ status }) => status),
    }).toStrictEqual({
      errors: Array.from({ length: 4 }, (): unknown =>
        expect.objectContaining({ code: 'SANDBOX_PROVIDER_UNREACHABLE' }),
      ),
      waiting: 0,
      statuses: ['failed', 'failed', 'failed', 'failed'],
    });
  });
});
