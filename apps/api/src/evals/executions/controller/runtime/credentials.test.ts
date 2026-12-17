import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import { checkRecordProvenance } from '../../../publication/runtime/secrets.ts';
import { cliPlanLoginPath } from '../plan-login.ts';
import { deliverPlanLogins, removeDeliveredCredentials } from './credentials.ts';
import { readDeliveredSecrets } from './provider-runtime.ts';

// Facts are root-owned in production; the test keeps their content and drops the owner check.
vi.mock('../state.ts', () => ({
  saveControllerFact: (path: string, value: unknown) => writeFile(path, JSON.stringify(value)),
  readControllerFact: async (path: string, schema: { parse: (value: unknown) => unknown }) =>
    schema.parse(JSON.parse(await readFile(path, 'utf8'))),
}));

const executionId = '00000000-0000-4000-8000-000000000001';
const idToken = 'id-token-sentinel-' + 'i'.repeat(40);
const accessToken = 'access-token-sentinel-' + 'a'.repeat(40);
const refreshToken = 'refresh-token-sentinel-' + 'r'.repeat(40);
// A realistic Codex login: the labels are short and appear in every eval record.
const authJson = JSON.stringify({
  auth_mode: 'chatgpt',
  OPENAI_API_KEY: null,
  tokens: {
    id_token: idToken,
    access_token: accessToken,
    refresh_token: refreshToken,
    account_id: 'acct-1234',
  },
  last_refresh: '2026-12-15T12:00:00.000Z',
});
const everyValue = [authJson, idToken, accessToken, refreshToken, 'acct-1234'].sort();

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(await realpath(tmpdir()), 'malm-runtime-credentials-'));
  vi.stubEnv('MALM_HOME', home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

const deliver = async () => {
  await mkdir(join(home, 'server', 'plan-secrets'), { recursive: true, mode: 0o700 });
  await writeFile(cliPlanLoginPath('chatgpt-plan', executionId), authJson, { mode: 0o600 });
  const root = join(home, 'attempt');
  await mkdir(root);
  const launchSecretValues: string[] = [];
  await deliverPlanLogins({ plans: ['chatgpt-plan'], executionId, root, launchSecretValues });
  return { root, launchSecretValues };
};

test('a delivered ChatGPT login is redacted as a whole and by credential field, not by its labels', async () => {
  const { root, launchSecretValues } = await deliver();
  expect(launchSecretValues.toSorted()).toStrictEqual(everyValue);
  // Capture and settlement read the facts recorded beside the attempt.
  expect((await readDeliveredSecrets(root)).secrets.toSorted()).toStrictEqual(everyValue);
  // Capture rejects a file containing any of these values; the frozen config names the plan.
  const frozenConfig = JSON.stringify({ agents: { trials: [{ auth: { kind: 'chatgpt-plan' } }] } });
  expect(launchSecretValues.some((secret) => frozenConfig.includes(secret))).toBe(false);
});

test('a plan run publishes: the hashes its record pins are accepted by the publisher check', async () => {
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
});

test('a delivered OpenCode Go login is redacted by value and deleted with the attempt', async () => {
  const key = 'opencode-go-sentinel-' + 'g'.repeat(40);
  await mkdir(join(home, 'server', 'plan-secrets'), { recursive: true, mode: 0o700 });
  await writeFile(cliPlanLoginPath('opencode-go-plan', executionId), key, { mode: 0o600 });
  const root = join(home, 'attempt');
  await mkdir(root);
  const launchSecretValues: string[] = [];
  await deliverPlanLogins({
    plans: ['opencode-go-plan'],
    executionId,
    root,
    launchSecretValues,
  });
  expect(launchSecretValues).toStrictEqual([key]);
  expect((await readDeliveredSecrets(root)).secrets).toStrictEqual([key]);
  await removeDeliveredCredentials(root);
  expect((await readDeliveredSecrets(root)).secrets).toStrictEqual([]);
});
