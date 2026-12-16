import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readPlanSecretRecord, sweepTerminalPlanSecrets } from './plan-secret.ts';

const executionId = '11111111-1111-4111-8111-111111111111';
let home: string;
const accountOptions = { profile: 'default', allowLoopbackHttp: false };

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-plan-secret-'));
  vi.stubEnv('MALM_HOME', home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

test('a missing or malformed record reads as no record', async () => {
  expect(await readPlanSecretRecord(executionId)).toBeUndefined();
  await mkdir(join(home, 'server', 'plan-secrets'), { recursive: true });
  await writeFile(join(home, 'server', 'plan-secrets', `${executionId}.json`), '{not json');
  expect(await readPlanSecretRecord(executionId)).toBeUndefined();
});

test('an unreadable record location surfaces instead of reading as no record', async () => {
  await writeFile(join(home, 'server'), 'not a directory');
  await expect(readPlanSecretRecord(executionId)).rejects.toMatchObject({
    code: 'AI_PROVIDER_SECRET_FAILED',
  });
});

test('the sweep finds nothing when no record directory exists', async () => {
  expect(await sweepTerminalPlanSecrets(accountOptions)).toStrictEqual({ deleted: 0 });
});

test('the sweep surfaces an unreadable record directory', async () => {
  await writeFile(join(home, 'server'), 'not a directory');
  await expect(sweepTerminalPlanSecrets(accountOptions)).rejects.toMatchObject({
    code: 'AI_PROVIDER_SECRET_FAILED',
  });
});

test('the sweep skips a record it cannot read instead of failing', async () => {
  await mkdir(join(home, 'server', 'plan-secrets', `${executionId}.json`), { recursive: true });
  expect(await sweepTerminalPlanSecrets(accountOptions)).toStrictEqual({ deleted: 0 });
});
