import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test, vi } from 'vitest';
import { evalConfigSchema } from '@malm/eval-contracts';
import { config } from '../../../execution/rerun.fixture.ts';
import { packNpmPackage } from './npm-package.ts';

const pack = async (npm?: string) => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-npm-pack-'));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });
  if (npm) {
    await writeFile(join(directory, 'npm'), npm);
    await chmod(join(directory, 'npm'), 0o755);
  }
  vi.stubEnv('PATH', directory);
  return packNpmPackage({
    preparationDirectory: directory,
    config: evalConfigSchema.parse({
      ...config,
      source: { kind: 'npm', package: 'example-plugin', version: '1.0.0' },
    }),
  });
};

// A stand-in `npm` needs a shebang, which Windows cannot run.
test.skipIf(process.platform === 'win32').each([
  ['a missing npm', undefined, 'npm is not installed where Malm prepares the eval.'],
  [
    "npm's own reason",
    '#!/bin/sh\necho \'{"error":{"code":"ETARGET","summary":"No matching version found."}}\'\nexit 1\n',
    'No matching version found.',
  ],
])('a failed npm download names %s', async (_name, npm, cause) => {
  await expect(pack(npm)).rejects.toThrow(
    `Could not download public npm package example-plugin@1.0.0. Cause: ${cause} Check the package name`,
  );
});
