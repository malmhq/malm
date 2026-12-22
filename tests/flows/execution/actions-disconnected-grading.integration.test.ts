import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, test } from 'vitest';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { controllerModelCredential } from '../../../apps/api/src/evals/executions/controller/model.ts';
import {
  controllerModelSecret,
  type TrialClaim,
} from '../../../apps/api/src/evals/executions/controller/model-secret.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import { stagePlanLogin } from '../../../apps/api/src/evals/executions/controller/plan-login.ts';
import { secretCipher } from '../../../apps/api/src/secrets/encryption.ts';
import { changeSecret } from '../../../apps/api/src/secrets/service.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, other, trial, useActionsSuite } from './actions.fixture.ts';

const keys = { active: 'k', keys: { k: '1'.repeat(64) } };
const agent = {
  kind: 'claude' as const,
  model: 'claude-sonnet-5-5',
  auth: { kind: 'api-key' as const, key_env: 'MODEL_KEY' },
};

describe.skipIf(!dbUrl)('grading after the model key or plan login is disconnected', () => {
  const suite = useActionsSuite();

  // Every test disconnects its own secrets; an earlier test's would still count.
  afterEach(() => suite.admin.execute(sql`DELETE FROM malm.secrets`));

  const addSecret = async (secretId: string, name: string, use: 'model' | 'plan' | 'trial') => {
    const sealed = secretCipher(keys).encrypt(
      JSON.stringify({ value: `${name}-value`, history: [] }),
      { org_id: org, id: secretId, revision: 1 },
    );
    await suite.admin.execute(sql`INSERT INTO malm.secrets
      (id,org_id,name,"use",kind,auth,destinations,encrypted_token,key_id)
      VALUES (${secretId}::uuid,${org}::uuid,${name},${use},'static','{"type":"static"}','[]',
        ${sealed.encrypted_token},${sealed.key_id})`);
  };

  /** The disconnect the API runs, as its own role. */
  const disconnect = (secretId: string) =>
    suite.api.transaction(async (client) => {
      await client.execute(sql`SELECT set_config('malm.org_id', ${org}, true)`);
      await changeSecret(client, {
        orgId: org,
        id: secretId,
        input: { expected_revision: 1 },
        replacing: false,
        cipher: secretCipher(keys),
      });
    });

  const claim = async (number: number): Promise<TrialClaim> => {
    const execution = id(number);
    const request = id(number + 1);
    await suite.insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
    const owner = { execution_id: execution, request_id: request, trial_id: trial.trial_id };
    expect.assert(
      await claimTrialAttempt(suite.controllerDb, {
        ...owner,
        org_id: org,
        attempt: 1,
        controller_id: controller,
      }),
    );
    return { ...owner, attempt: 1 };
  };

  const release = (owner: TrialClaim) =>
    suite.admin
      .execute(sql`UPDATE malm.attempts SET status='completed',released_at=clock_timestamp()
      WHERE execution_id=${owner.execution_id}::uuid AND attempt=${owner.attempt}`);

  const review = (owner: TrialClaim, state = 'queued') =>
    suite.admin.execute(sql`INSERT INTO malm.trial_actions
      (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint)
      VALUES (${owner.execution_id}::uuid,${owner.request_id}::uuid,${owner.trial_id},${org}::uuid,
        ${owner.attempt},'review',${state},uuidv7(),'{"key":"k","sha256":"x","bytes":1}')
      ON CONFLICT (execution_id,request_id,trial_id) DO UPDATE SET state=EXCLUDED.state`);

  /** A later request the user starts on the same execution becomes its current one. */
  const userRequest = async (owner: TrialClaim, kind: 'rerun' | 'review', number: number) => {
    await suite.admin.execute(sql`INSERT INTO malm.execution_requests
      (id,execution_id,org_id,kind,request,resources,request_sha256,created_at)
      SELECT ${id(number)}::uuid,execution_id,org_id,${kind},request,resources,request_sha256,created_at
      FROM malm.execution_requests WHERE id=${owner.request_id}::uuid`);
    await suite.admin.execute(sql`UPDATE malm.executions SET current_request_id=${id(number)}::uuid
      WHERE id=${owner.execution_id}::uuid`);
    return { ...owner, request_id: id(number) };
  };

  /** The policy alone: what the controller role sees when it names a trial, whatever the code does. */
  const visible = (secretId: string, owner?: TrialClaim, orgId = org) =>
    suite.controllerDb.transaction(async (client) => {
      await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
      if (owner) {
        const { execution_id, request_id, trial_id, attempt } = owner;
        await client.execute(sql`SELECT set_config('malm.trial_claim',
          ${`${execution_id}/${request_id}/${trial_id}/${String(attempt)}`}, true)`);
      }
      const found = await client.execute(
        sql`SELECT 1 FROM malm.secrets WHERE id=${secretId}::uuid`,
      );
      return found.rows.length === 1;
    });

  const setup = async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'malm-grading-')));
    const keysFile = join(directory, 'keys.json');
    await writeFile(keysFile, JSON.stringify(keys), { mode: 0o600 });
    const config = {
      ...controllerConfig({ CONTROLLER_STATE_DIRECTORY: directory }),
      SECRET_KEYS_FILE: keysFile,
      CONTROLLER_REHEARSAL: '0' as const,
    };
    const read = (owner?: TrialClaim, orgId = org) =>
      controllerModelSecret({
        pool: suite.controllerDb,
        keysFile,
        orgId,
        agent,
        running: owner && { config, trial: owner },
      });
    return { directory, keysFile, config, read };
  };

  const refused = { code: 'SANDBOX_MODEL_SECRET_MISSING' };

  test('a running trial and its automatic review keep the key; nothing else does', async () => {
    const { directory, config, read } = await setup();
    const secretId = id(900);
    await addSecret(secretId, 'anthropic', 'model');
    const running = await claim(901);
    await disconnect(secretId);

    await expect(read(running)).resolves.toMatchObject({ value: 'anthropic-value' });

    // Released, with the review not yet opened, then opened.
    await release(running);
    await suite.admin.execute(sql`UPDATE malm.attempts
      SET capture='{"release_receipt_pending":true}' WHERE execution_id=${running.execution_id}::uuid`);
    await expect(read(running)).resolves.toMatchObject({ value: 'anthropic-value' });
    await suite.admin.execute(sql`UPDATE malm.attempts SET capture=NULL
      WHERE execution_id=${running.execution_id}::uuid`);
    await review(running);
    // The call that failed: the reviewer's model credential.
    await expect(
      controllerModelCredential({
        config,
        pool: suite.controllerDb,
        owner: { ...running, org_id: org, purpose: 'review' },
        agent,
        directory,
      }),
    ).resolves.toMatchObject({ base_url: 'https://api.anthropic.com' });

    expect(await visible(secretId, running)).toBe(true);
    expect(await visible(secretId)).toBe(false);
    expect(await visible(secretId, running, other)).toBe(false);
    await expect(read()).rejects.toMatchObject(refused);
    await expect(read(running, other)).rejects.toMatchObject(refused);

    const later = await claim(911);
    expect(await visible(secretId, later)).toBe(false);
    await expect(read(later)).rejects.toMatchObject(refused);

    await review(running, 'verified');
    expect(await visible(secretId, running)).toBe(false);
    await expect(read(running)).rejects.toMatchObject(refused);
    await rm(directory, { recursive: true });
  });

  test.each([
    { kind: 'rerun' as const, number: 920 },
    { kind: 'review' as const, number: 940 },
  ])('a $kind the user starts after the disconnect is refused', async ({ kind, number }) => {
    const { directory, read } = await setup();
    const secretId = id(number);
    await addSecret(secretId, 'anthropic', 'model');
    const done = await claim(number + 1);
    await release(done);
    await review(done, 'verified');
    await disconnect(secretId);

    const started = await userRequest(done, kind, number + 3);
    if (kind === 'rerun') {
      await suite.admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
         repetition,status,claimed_at)
        SELECT org_id,execution_id,trial_id,2,${started.request_id}::uuid,request_sha256,
          scenario_index,agent_index,repetition,'running',clock_timestamp()
        FROM malm.attempts WHERE execution_id=${done.execution_id}::uuid`);
    } else {
      await review(started);
    }
    const asking = { ...started, attempt: kind === 'rerun' ? 2 : 1 };
    expect(await visible(secretId, asking)).toBe(false);
    await expect(read(asking)).rejects.toMatchObject(refused);
    await rm(directory, { recursive: true });
  });

  test('a key saved after the trial was claimed stays closed', async () => {
    const { directory, read } = await setup();
    const running = await claim(990);
    const secretId = id(992);
    await addSecret(secretId, 'anthropic', 'model');
    await disconnect(secretId);
    expect(await visible(secretId, running)).toBe(false);
    await expect(read(running)).rejects.toMatchObject(refused);
    await rm(directory, { recursive: true });
  });

  test('time ends the access even when the trial never finishes', async () => {
    const { directory, read } = await setup();
    const secretId = id(960);
    await addSecret(secretId, 'anthropic', 'model');
    const stuck = await claim(961);
    await disconnect(secretId);
    const age = async (hours: number) => {
      await suite.admin.execute(sql`UPDATE malm.secrets
        SET created_at=clock_timestamp()-make_interval(hours=>${hours + 2}),
          updated_at=clock_timestamp()-make_interval(hours=>${hours}) WHERE id=${secretId}::uuid`);
      await suite.admin.execute(sql`UPDATE malm.attempts
        SET claimed_at=clock_timestamp()-make_interval(hours=>${hours + 1})
        WHERE execution_id=${stuck.execution_id}::uuid`);
    };

    // Past twice the configured timeouts the code refuses; the policy's ceiling is 50 hours.
    await age(3);
    await expect(read(stuck)).rejects.toMatchObject(refused);
    expect(await visible(secretId, stuck)).toBe(true);
    await age(51);
    expect(await visible(secretId, stuck)).toBe(false);
    await rm(directory, { recursive: true });
  });

  test('a plan login follows the same rule and a trial secret never opens', async () => {
    const { directory, keysFile, config } = await setup();
    const planId = id(980),
      trialSecretId = id(981);
    await addSecret(planId, 'claude-plan', 'plan');
    await addSecret(trialSecretId, 'stripe-key', 'trial');
    const running = await claim(982);
    await release(running);
    await review(running, 'requested');
    await disconnect(planId);
    await disconnect(trialSecretId);

    const login = (owner?: TrialClaim) =>
      stagePlanLogin({
        plan: 'claude-plan',
        pool: suite.controllerDb,
        keysFile,
        orgId: org,
        running: owner && { config, trial: owner },
        directory: join(directory, 'plan-login'),
      });
    await expect(login()).rejects.toMatchObject({ code: 'TRIAL_PLAN_SECRET_MISSING' });
    await expect(login(running)).resolves.toContain(directory);
    expect(await visible(trialSecretId, running)).toBe(false);
    await rm(directory, { recursive: true });
  });
});
