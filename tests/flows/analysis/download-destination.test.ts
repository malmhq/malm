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
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import { controllerExecutionCheckpointSchema } from '@malm/eval-contracts';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type * as Client from '../../../apps/cli/src/api-client/client.ts';
import { writeDownloadReport } from '../../../apps/cli/src/api-client/evals/results/report.ts';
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
// Only on a disk that ignores letter case (macOS default) can one folder be typed two ways.
const probe = mkdtempSync(join(tmpdir(), 'malm-Case-'));
const ignoresCase = existsSync(probe.toLowerCase());
rmSync(probe, { recursive: true });

let directory = '';
let execution = '';
let beforeServing = () => {};
const served = new Map<string, string>();
const server = createServer((request, response) => {
  const body = served.get(new URL(request.url ?? '/', 'http://stub').pathname);
  if (body === undefined) {
    response.writeHead(404).end();
    return;
  }
  beforeServing();
  response.writeHead(200, {
    'content-length': String(Buffer.byteLength(body)),
    'x-content-sha256': sha256(Buffer.from(body)),
  });
  response.end(body);
});
let origin = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  expect.assert(address !== null && typeof address === 'object');
  origin = `http://127.0.0.1:${String(address.port)}`;
});
afterAll(() => {
  server.close();
});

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
  beforeServing = () => {};
  served.set('/v1/execution/artifacts/0', manifest.inline_report_html);
  boundary.context.mockResolvedValue({
    account: { origin, key: `malm_${'a'.repeat(40)}` },
    execution: { org_id: fixture.org, config_snapshot: fixture.input.config },
    root: '/v1/execution',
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

test.runIf(ignoresCase)('downloads into an empty folder typed in another letter case', async () => {
  await mkdir(join(directory, 'Report'));

  const result = await download(join(directory, 'report'));

  expect(result.output).toBe(join(directory, 'Report'));
  expect(await receiptOf(result.output)).toMatchObject({ complete: true });
});

test('says a parent that is a file is not a directory', async () => {
  const file = join(directory, 'file');
  await writeFile(file, 'mine');

  await expect(download(join(file, 'child'))).rejects.toMatchObject({
    code: 'DOWNLOAD_PATH_INVALID',
    message: `Cannot create the download directory: ${file} is not a directory.`,
  });
});

test('keeps a summary the user added while the interactive report was downloading', async () => {
  const output = join(directory, 'download');
  const report = '<!doctype html><h1>Interactive</h1>';
  served.set('/v1/execution/report/files/interactive-report.html', report);
  boundary.request.mockResolvedValue({
    file: {
      path: 'interactive-report.html',
      bytes: Buffer.byteLength(report),
      sha256: sha256(Buffer.from(report)),
    },
  });
  beforeServing = () => {
    writeFileSync(join(output, 'execution-summary.html'), 'mine');
  };

  await expect(download(output)).rejects.toMatchObject({
    code: 'DOWNLOAD_INCOMPLETE',
    message:
      'execution-summary.html already exists in the download folder, so it was not overwritten.',
  });
  expect(await readFile(join(output, 'execution-summary.html'), 'utf8')).toBe('mine');
  expect(await receiptOf(output)).toMatchObject({ complete: false });
});

test('keeps a summary that exists when the local report is written', async () => {
  await writeFile(join(directory, 'report.html'), 'ours');
  await writeFile(join(directory, 'execution-summary.html'), 'mine');

  await expect(
    writeDownloadReport(directory, { name: 'run', selection: 'trial.html', hasSummary: true }),
  ).rejects.toMatchObject({ code: 'DOWNLOAD_INCOMPLETE' });
  expect(await readFile(join(directory, 'execution-summary.html'), 'utf8')).toBe('mine');
});
