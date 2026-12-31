import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { controllerExecutionCheckpointSchema } from '@malm/eval-contracts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as Client from '../../../apps/cli/src/api-client/client.ts';
import type * as Transfer from '../../../apps/cli/src/api-client/evals/results/transfer.ts';
import { downloadEvidence } from '../../../apps/cli/src/api-client/evals/results/results.ts';
import { CliError } from '../../../apps/cli/src/errors.ts';
import { analysisFixture } from './analysis.fixture.ts';

const boundary = vi.hoisted(() => ({ context: vi.fn(), request: vi.fn() }));
vi.mock('../../../apps/cli/src/api-client/evals/results/context.ts', () => ({
  loadEvidence: boundary.context,
  unchanged: vi.fn(),
}));
vi.mock('../../../apps/cli/src/api-client/client.ts', async (original) => ({
  ...(await original<typeof Client>()),
  requestApiJson: boundary.request,
}));
vi.mock('../../../apps/cli/src/api-client/evals/results/transfer.ts', async (original) => ({
  ...(await original<typeof Transfer>()),
  writeArtifact: vi.fn(() => Promise.resolve()),
}));

let directory = '';
let execution = '';

// A run cancelled before any trial started: only the run's own summary is downloaded.
beforeEach(async () => {
  directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-destination-'));
  const fixture = await analysisFixture(directory);
  execution = fixture.execution;
  const original = fixture.source.manifest;
  const manifest = controllerExecutionCheckpointSchema.parse({
    ...original,
    status: 'cancelled',
    progress: { ...original.progress, total: 1, completed: 0, cancelled: 1 },
    result_entries: 0,
    result_pages: null,
  });
  boundary.context.mockResolvedValue({
    account: {},
    execution: { org_id: fixture.org, config_snapshot: fixture.input.config },
    root: '/execution',
    manifest,
    hash: canonicalJson(toJsonValue(manifest)).hash,
  });
  boundary.request.mockResolvedValue({ file: null });
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const download = (output: string) =>
  downloadEvidence({ profile: 'fixture', allowLoopbackHttp: false }, { execution, output });

const receiptOf = async (output: string): Promise<unknown> =>
  JSON.parse(await readFile(join(output, '.malm-download.json'), 'utf8'));

test('accepts an existing empty folder without changing its permissions', async () => {
  const output = join(directory, 'empty');
  await mkdir(output);
  await chmod(output, 0o755);

  await download(output);

  expect((await stat(output)).mode & 0o777).toBe(0o755);
  expect(await receiptOf(output)).toMatchObject({ complete: true });
});

test('leaves a folder with content, a file and a link untouched', async () => {
  const full = join(directory, 'full');
  await mkdir(full);
  await writeFile(join(full, 'keep'), 'mine');
  const file = join(directory, 'file');
  await writeFile(file, 'mine');
  const target = join(directory, 'target');
  await mkdir(target);
  const link = join(directory, 'link');
  await symlink(target, link);

  for (const output of [full, file, link]) {
    await expect(download(output)).rejects.toMatchObject({ code: 'DOWNLOAD_PATH_INVALID' });
  }

  expect({
    full: await readdir(full),
    file: await readFile(file, 'utf8'),
    target: await readdir(target),
  }).toStrictEqual({ full: ['keep'], file: 'mine', target: [] });
});

test.each(['an existing empty', 'a missing'])(
  'lets only one of two downloads racing into %s folder write',
  async (folder) => {
    const output = join(directory, 'download');
    if (folder === 'an existing empty') {
      await mkdir(output);
    }

    const settled = await Promise.allSettled([download(output), download(output)]);

    const outcomes = settled.map((result) => {
      if (result.status === 'fulfilled') {
        return 'downloaded';
      }
      return result.reason instanceof CliError ? result.reason.code : 'unexpected';
    });
    expect(outcomes.toSorted()).toStrictEqual(['DOWNLOAD_PATH_INVALID', 'downloaded']);
    expect(await receiptOf(output)).toMatchObject({ complete: true });
  },
);
