import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evalConfigSchema } from '@malm/eval-contracts';
import { expect, test, vi } from 'vitest';
import { candidate, config } from '../../../execution/rerun.fixture.ts';
import { executePreparationDocker } from '../../docker/runner.ts';
import { checkInstallPlan } from '../install-check.ts';

vi.mock('../../docker/runner.ts', () => ({ executePreparationDocker: vi.fn() }));
vi.mock('../../docker/context.ts', () => ({ currentPreparationDocker: () => undefined }));

const checkLog = async (secrets: Record<string, string>, log: string) => {
  vi.mocked(executePreparationDocker).mockResolvedValue({ stdout: log, stderr: '' });
  const directory = await mkdtemp(join(tmpdir(), 'install-check-'));
  await checkInstallPlan({
    config: evalConfigSchema.parse({
      ...config,
      env: {
        ...config.env,
        ...Object.fromEntries(Object.keys(secrets).map((name) => [name, { secret: 'customer' }])),
      },
    }),
    runtime: candidate.runtime,
    plan: { script: 'true', sha256: 'a'.repeat(64), checked: false, commands: [], uploads: [] },
    directory,
    environment: secrets,
  });
  return readFile(join(directory, 'install-check.log'), 'utf8');
};

test('the install log drops every encoded form of a setup secret', async () => {
  const secret = 'syn/thetic+secret"value=';
  // Hand-written raw, JSON, URL, Base64 and Base64url forms of the secret.
  const forms = [
    secret,
    String.raw`syn/thetic+secret\"value=`,
    'syn%2Fthetic%2Bsecret%22value%3D',
    'c3luL3RoZXRpYytzZWNyZXQidmFsdWU9',
    'c3luL3RoZXRpYytzZWNyZXQidmFsdWU9',
  ];
  expect(
    await checkLog({ SETUP_SECRET: secret }, forms.map((form) => `saw ${form}`).join('\n')),
  ).toBe(Array(5).fill('saw [redacted]').join('\n'));
});

test('a secret that prefixes another is fully removed', async () => {
  const short = 'synthetic-key';
  const long = `${short}-extended`;
  expect(await checkLog({ SHORT_SECRET: short, LONG_SECRET: long }, `a ${long} b ${short}`)).toBe(
    'a [redacted] b [redacted]',
  );
});
