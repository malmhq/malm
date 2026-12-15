import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cliPlanLoginPath } from '../plan-login.ts';
import { deliverPlanLogins } from './credentials.ts';
import { deliveredRedactionValues } from './provider-runtime.ts';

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
const authJson = JSON.stringify({
  tokens: { id_token: idToken, access_token: accessToken, refresh_token: refreshToken },
});

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(await realpath(tmpdir()), 'malm-runtime-credentials-'));
  vi.stubEnv('MALM_HOME', home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

test('a delivered ChatGPT login is redacted as a whole and as each token inside it', async () => {
  await mkdir(join(home, 'server', 'plan-secrets'), { recursive: true, mode: 0o700 });
  await writeFile(cliPlanLoginPath('chatgpt-plan', executionId), authJson, { mode: 0o600 });
  const root = join(home, 'attempt');
  await mkdir(root);
  const launchSecretValues: string[] = [];
  await deliverPlanLogins({ plans: ['chatgpt-plan'], executionId, root, launchSecretValues });
  const everyValue = [authJson, idToken, accessToken, refreshToken].sort();
  expect(launchSecretValues.toSorted()).toStrictEqual(everyValue);
  // Capture and settlement read this recorded copy, so evidence is checked for each token.
  expect((await deliveredRedactionValues(root)).toSorted()).toStrictEqual(everyValue);
});
