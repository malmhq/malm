import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { v4 as uuid } from 'uuid';
import { canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import { checkRecordProvenance } from '../../apps/api/src/evals/publication/runtime/secrets.ts';
import { ControllerOperationError } from '../../apps/api/src/evals/executions/controller/diagnostics.ts';
import {
  deliveredPlanLogin,
  stagePlanLogin,
} from '../../apps/api/src/evals/executions/controller/plan-login.ts';
import { deliverPlanLogins } from '../../apps/api/src/evals/executions/controller/runtime/credentials.ts';
import { readDeliveredSecrets } from '../../apps/api/src/evals/executions/controller/runtime/provider-runtime.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { fixture, headers, orgA, orgB, useSecretSuite } from './secret-suite.fixture.ts';

// Facts are root-owned in production; the test keeps their content and drops the owner check.
vi.mock('../../apps/api/src/evals/executions/controller/state.ts', () => ({
  saveControllerFact: (path: string, value: unknown) => writeFile(path, JSON.stringify(value)),
  readControllerFact: async (path: string, schema: { parse: (value: unknown) => unknown }) =>
    schema.parse(JSON.parse(await readFile(path, 'utf8'))),
}));

useSecretSuite();

const executionId = '00000000-0000-4000-8000-000000000001';
const claudeToken = `sk-ant-oat01-${'a'.repeat(80)}-plan-token-sentinel`;
const idToken = 'id-token-sentinel-' + 'i'.repeat(40);
const accessToken = 'access-token-sentinel-' + 'a'.repeat(40);
// The login the CLI uploads: the refresh token is always empty.
const authJson = JSON.stringify({
  auth_mode: 'chatgpt',
  OPENAI_API_KEY: null,
  tokens: {
    id_token: idToken,
    access_token: accessToken,
    refresh_token: '',
    account_id: 'acct-1234',
  },
  last_refresh: '2026-12-15T12:00:00.000Z',
});
const everyValue = [authJson, idToken, accessToken, 'acct-1234'].sort();

let home: string;
let keysFile: string;

beforeAll(async () => {
  home = await mkdtemp(join(await realpath(tmpdir()), 'malm-plan-login-'));
  keysFile = join(home, 'keys.json');
  await writeFile(keysFile, JSON.stringify({ active: 'test', keys: { test: 'ab'.repeat(32) } }));
  await chmod(keysFile, 0o600);
});

afterAll(async () => {
  await rm(home, { recursive: true, force: true });
});

const savePlan = async (name: string, value: string) => {
  const response = await fixture().servers.publicApi.inject({
    method: 'POST',
    url: `/v1/orgs/${orgA}/secrets`,
    headers,
    payload: { id: uuid(), name, use: 'plan', auth: { type: 'static' }, destinations: [], value },
  });
  expect(response.statusCode).toBe(201);
};

const source = (orgId = orgA) => {
  const { controller } = fixture();
  expect.assert(controller);
  return { pool: controller, keysFile, orgId };
};

const code = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ControllerOperationError ? error.code : 'not-a-controller-error';
  }
  return undefined;
};

test.skipIf(!dbUrl)(
  "the controller stages the organization's plan login as a private copy",
  async () => {
    await savePlan('claude-plan', claudeToken);
    const directory = join(home, 'run-1');
    const staged = await stagePlanLogin({ plan: 'claude-plan', directory, ...source() });
    expect(staged).toStrictEqual(join(directory, 'claude-token'));
    expect(await readFile(staged, 'utf8')).toStrictEqual(claudeToken);
    expect((await stat(staged)).mode & 0o777).toStrictEqual(0o600);
  },
);

test.skipIf(!dbUrl)(
  'a login the organization never saved, or saved in another organization, fails before any sandbox starts',
  async () => {
    const directory = join(home, 'run-2');
    expect(
      await code(() => stagePlanLogin({ plan: 'chatgpt-plan', directory, ...source() })),
    ).toStrictEqual('TRIAL_PLAN_SECRET_MISSING');
    expect(
      await code(() => stagePlanLogin({ plan: 'claude-plan', directory, ...source(orgB) })),
    ).toStrictEqual('TRIAL_PLAN_SECRET_MISSING');
  },
);

test.skipIf(!dbUrl)('a plan login is delivered whichever sandbox runs the trial', async () => {
  const directory = join(home, 'run-3');
  expect(await deliveredPlanLogin({ plan: 'claude-plan', directory, ...source() })).toStrictEqual({
    plan: 'claude-plan',
    file: join(directory, 'claude-token'),
  });
});

const deliver = async () => {
  const root = join(home, `attempt-${uuid()}`);
  await mkdir(root);
  const launchSecretValues: string[] = [];
  await deliverPlanLogins({
    plans: ['chatgpt-plan'],
    source: source(),
    root,
    launchSecretValues,
  });
  return { root, launchSecretValues };
};

test.skipIf(!dbUrl)(
  'a delivered ChatGPT login is redacted as a whole and by credential field, not by its labels',
  async () => {
    await savePlan('chatgpt-plan', authJson);
    const { root, launchSecretValues } = await deliver();
    expect(launchSecretValues.toSorted()).toStrictEqual(everyValue);
    // Capture and settlement read the facts recorded beside the attempt.
    expect((await readDeliveredSecrets(root)).secrets.toSorted()).toStrictEqual(everyValue);
    // Capture rejects a file containing any of these values; the frozen config names the plan.
    const frozenConfig = JSON.stringify({
      agents: { trials: [{ auth: { kind: 'chatgpt-plan' } }] },
    });
    expect(launchSecretValues.some((secret) => frozenConfig.includes(secret))).toBe(false);
  },
);

test.skipIf(!dbUrl)(
  'a plan run publishes: the hashes its record pins are accepted by the publisher check',
  async () => {
    const { root } = await deliver();
    const { secrets, ephemeral } = await readDeliveredSecrets(root);
    const hash = (value: string) => sha256(Buffer.from(value));
    const config = { plan: 'chatgpt-plan' };
    const record = {
      execution_id: executionId,
      evaluation_id: 'evaluation-1',
      config,
      redaction_sha256: secrets.map(hash).sort(),
    };
    // The collector lists the record's hashes that the controller declared ephemeral.
    const manifest = {
      config_sha256: canonicalJson(toJsonValue(config)).hash,
      ephemeral_redaction_sha256: record.redaction_sha256.filter((value) =>
        ephemeral.map(hash).includes(value),
      ),
    };
    const scope = { executionId, evaluationId: 'evaluation-1' };
    expect(() => {
      checkRecordProvenance(scope, { manifest, record }, []);
    }).not.toThrow();
  },
);
