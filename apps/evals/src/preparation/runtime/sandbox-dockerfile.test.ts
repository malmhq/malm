import { appendFile, cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

import { providerRuntime, sandboxEnvironmentDefinition } from './build-image.ts';

const source = join(import.meta.dirname, '../..');

test('the provider Dockerfile replays only copy, run and environment instructions, and the identity hashes the scripts', async () => {
  const copy = await mkdtemp(join(tmpdir(), 'malm-runtime-'));
  await cp(join(source, 'preparation'), join(copy, 'preparation'), { recursive: true });
  // The recorder is a built asset, absent from a source checkout.
  await mkdir(join(copy, 'evidence/cli-recorder'), { recursive: true });
  await writeFile(join(copy, 'evidence/cli-recorder/cli-recorder.mjs'), '//');
  vi.stubEnv('MALM_EVAL_RUNTIME_DIR', copy);
  const { dockerfile } = await sandboxEnvironmentDefinition();
  const instructions = dockerfile
    .split('\n')
    .filter((line) => /^[A-Z]+ /u.test(line))
    .map((line) => line.split(' ')[0]);
  expect(instructions.filter((word) => word === 'FROM')).toHaveLength(1);
  expect(
    instructions.every((word) =>
      ['FROM', 'COPY', 'RUN', 'ENV', 'WORKDIR', 'USER'].includes(word ?? ''),
    ),
  ).toBe(true);

  const before = await providerRuntime();
  await appendFile(join(copy, 'preparation/runtime/runtime-base.sh'), '\n# changed\n');
  expect((await providerRuntime()).runtime_digest).not.toBe(before.runtime_digest);
  vi.unstubAllEnvs();
});
