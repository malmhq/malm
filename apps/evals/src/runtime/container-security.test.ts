import { afterEach, expect, test, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { readBuilderSecurityProfile, readTrialSecurityProfile } from './container-security.ts';

vi.mock('node:fs/promises', () => ({ readFile: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

test('AppArmor hosts require enforcing profiles even with the local opt-in', async () => {
  vi.stubEnv('MALM_LOCAL_INTERNAL_BUILDER', '1');
  vi.mocked(readFile)
    .mockResolvedValueOnce('Y\n')
    .mockResolvedValueOnce('malm-build-v1 (complain)\n');
  await expect(readBuilderSecurityProfile()).rejects.toThrow('enforcing malm-build-v1');
  vi.mocked(readFile)
    .mockResolvedValueOnce('Y\n')
    .mockResolvedValueOnce('malm-trial-v1 (complain)\n');
  await expect(readTrialSecurityProfile()).rejects.toThrow('enforcing malm-trial-v1');
});

test('cloud preparation and trials select their distinct enforcing profiles', async () => {
  for (const [read, profile] of [
    [readBuilderSecurityProfile, 'malm-build-v1'],
    [readTrialSecurityProfile, 'malm-trial-v1'],
  ] as const) {
    vi.mocked(readFile)
      .mockResolvedValueOnce('Y\n')
      .mockResolvedValueOnce(`${profile} (enforce)\n`);
    expect(await read()).toBe('apparmor-v1');
  }
});

test('kernels without AppArmor retain the explicit trusted local build opt-in', async () => {
  vi.mocked(readFile).mockRejectedValue(Object.assign(new Error('absent'), { code: 'ENOENT' }));
  vi.stubEnv('MALM_LOCAL_INTERNAL_BUILDER', '');
  await expect(readBuilderSecurityProfile()).rejects.toThrow('enforcing malm-build-v1');
  vi.stubEnv('MALM_LOCAL_INTERNAL_BUILDER', '1');
  expect(await readBuilderSecurityProfile()).toBe('internal-local-v1');
  expect(await readTrialSecurityProfile()).toBe('internal-local-v1');
});

test('a Linux host whose profile list is root-only still starts a trial locally', async () => {
  vi.stubEnv('MALM_LOCAL_INTERNAL_BUILDER', '');
  vi.mocked(readFile)
    .mockResolvedValueOnce('Y\n')
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
  expect(await readTrialSecurityProfile()).toBe('internal-local-v1');
  vi.mocked(readFile)
    .mockResolvedValueOnce('Y\n')
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
  await expect(readBuilderSecurityProfile()).rejects.toThrow('enforcing malm-build-v1');
});
