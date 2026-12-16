import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readPlanSecretRecord } from './plan-secret.ts';

const executionId = '11111111-1111-4111-8111-111111111111';
let home: string;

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
  await expect(readPlanSecretRecord(executionId)).rejects.toMatchObject({ code: 'ENOTDIR' });
});
