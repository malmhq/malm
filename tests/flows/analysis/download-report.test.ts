import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson, sha256, toJsonValue } from '@malm/contracts';
import {
  gradeSchema,
  controllerExecutionCheckpointSchema,
  controllerResultPageSchema,
  controllerSavedTrialCheckpointSchema,
  controllerSavedTrialHeadSchema,
  controllerTrialVerdictSchema,
} from '@malm/eval-contracts';
import { expect, test, vi } from 'vitest';
import type * as Client from '../../../apps/cli/src/api-client/client.ts';
import type * as Transfer from '../../../apps/cli/src/api-client/evals/results/transfer.ts';
import { withAnalysis } from '../../../apps/cli/src/api-client/evals/results/analysis-report.ts';
import { downloadEach } from '../../../apps/cli/src/api-client/evals/results/transfer.ts';
import { downloadEvidence } from '../../../apps/cli/src/api-client/evals/results/results.ts';
import { analysisFixture, type AnalysisFixture } from './analysis.fixture.ts';

const boundary = vi.hoisted(() => ({ context: vi.fn(), request: vi.fn(), artifact: vi.fn() }));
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
  writeArtifact: boundary.artifact,
}));

type Layout = 'single' | 'batch' | 'never started' | 'interactive batch';
type Fixture = AnalysisFixture;
type FixtureTrial = Fixture['input']['trials'][number];
type ArtifactFile = { path: string; sha256: string };

const describeFile = (path: string, content: string) => ({
  path,
  bytes: Buffer.byteLength(content),
  sha256: sha256(Buffer.from(content)),
});

const savedCheckpointObject = 'fixture/saved';

const artifactWriter =
  (content: (route: string, file: ArtifactFile) => string | Buffer | Promise<string | Buffer>) =>
  async (...[, write]: [unknown, { route: string; root: string; descriptor: ArtifactFile }]) => {
    const { route, root: output, descriptor: file } = write;
    const bytes = await content(route, file);
    expect(sha256(Buffer.from(bytes))).toBe(file.sha256);
    const destination = join(output, file.path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: 'wx' });
  };

const layoutProgress = {
  single: { total: 1, completed: 1, cancelled: 0 },
  batch: { total: 2, completed: 1, cancelled: 1 },
  'never started': { total: 1, completed: 0, cancelled: 1 },
  'interactive batch': { total: 2, completed: 1, cancelled: 1 },
} as const;

const layoutEntries = (trial: FixtureTrial, layout: Layout, native: object) => {
  const encoded = canonicalJson(toJsonValue(native));
  const first = {
    ...trial.entry,
    checkpoint: {
      ...trial.entry.checkpoint,
      sha256: encoded.hash,
      bytes: encoded.bytes.length,
    },
  };
  const unstarted = {
    ...trial.entry,
    ordinal: 1,
    trial_id: 'scenario-0-coding-agent-0-repeat-2',
    repetition: 2,
    status: 'cancelled',
    task_may_have_started: false,
    checkpoint: null,
  };
  return layout === 'single' ? [first] : [first, unstarted];
};

const layoutManifest = (
  fixture: Fixture,
  layout: Layout,
  entries: ReturnType<typeof layoutEntries>,
) => {
  const original = fixture.source.manifest;
  const page = controllerResultPageSchema.parse({
    ...JSON.parse(Buffer.from(fixture.page.bytes).toString()),
    entries,
  });
  const pageBytes = canonicalJson(toJsonValue(page));
  const notStarted = layout === 'never started';
  const manifest = controllerExecutionCheckpointSchema.parse({
    ...original,
    ...(notStarted ? { status: 'cancelled' } : {}),
    progress: { ...original.progress, ...layoutProgress[layout] },
    result_entries: notStarted ? 0 : entries.length,
    result_pages: notStarted
      ? null
      : { ...original.result_pages, sha256: pageBytes.hash, bytes: pageBytes.bytes.length },
  });
  return { page, manifest, hash: canonicalJson(toJsonValue(manifest)).hash };
};

const mockLayoutBoundary = (fixture: Fixture, trial: FixtureTrial, layout: Layout) => {
  const revision = '20000000-0000-4000-8000-000000000001';
  const reportPath = `results/revisions/${revision}/report.html`;
  const extra = new Map([
    ['results/current.json', JSON.stringify({ revision })],
    [reportPath, '<!doctype html><h1>Detailed trial report</h1>'],
  ]);
  const native = {
    ...trial.source,
    files: [
      ...trial.source.files,
      ...Array.from(extra, ([path, content]) => describeFile(path, content)),
    ],
  };
  const interactive = '<!doctype html><h1>Interactive batch report</h1>';
  const interactiveFile = describeFile('interactive-report.html', interactive);
  const { page, manifest, hash } = layoutManifest(
    fixture,
    layout,
    layoutEntries(trial, layout, native),
  );
  boundary.context.mockResolvedValue({
    account: {},
    execution: { org_id: fixture.org, config_snapshot: fixture.input.config },
    root: '/execution',
    manifest,
    hash,
  });
  boundary.request.mockImplementation(({ path }: { path: string }) => {
    if (path.includes('/report')) {
      expect(path).toBe(`/execution/report?baseline=${hash}`);
      return Promise.resolve({ file: layout === 'interactive batch' ? interactiveFile : null });
    }
    return Promise.resolve(
      path.includes('/result-pages') ? { checkpoint_sha256: hash, page } : native,
    );
  });
  boundary.artifact.mockImplementation(
    artifactWriter(async (route, file) => {
      if (route === '/execution/artifacts/0') {
        return manifest.inline_report_html;
      }
      if (route === `/execution/report/files/interactive-report.html?baseline=${hash}`) {
        return interactive;
      }
      return extra.get(file.path) ?? (await readFile(join(fixture.root, file.path)));
    }),
  );
  return { reportPath, extra, interactive, interactiveFile, hash };
};

const expectLayoutReport = async (
  layout: Layout,
  output: string,
  expected: ReturnType<typeof mockLayoutBoundary> & { summary: string },
) => {
  const root = await readFile(join(output, 'report.html'), 'utf8');
  const target = `trial-results/0/${expected.reportPath}`;
  expect(await readFile(join(output, target), 'utf8')).toBe(
    expected.extra.get(expected.reportPath),
  );
  const receipt: unknown = JSON.parse(await readFile(join(output, '.malm-download.json'), 'utf8'));
  expect(receipt).toMatchObject({
    complete: true,
    checkpoint_sha256: expected.hash,
    execution_summary_path: 'execution-summary.html',
  });
  expect(await readFile(join(output, 'execution-summary.html'), 'utf8')).toBe(expected.summary);
  if (layout === 'interactive batch') {
    expect(root).toBe(expected.interactive);
    expect(receipt).toMatchObject({
      interactive_report: { ...expected.interactiveFile, path: 'report.html' },
    });
  } else if (layout === 'single') {
    expect(root).toContain(`http-equiv="refresh" content="0;url=${target}"`);
  } else {
    expect(root).toContain(`href="${target}"`);
    expect(root).toContain('cancelled (never started)');
    expect(root).toContain('No native evidence');
  }
};

test.each(['single', 'batch', 'never started', 'interactive batch'] as const)(
  'opens the %s download report',
  async (layout) => {
    const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-report-'));
    try {
      const fixture = await analysisFixture(directory);
      const [trial] = fixture.input.trials;
      expect.assert(trial);
      const expected = mockLayoutBoundary(fixture, trial, layout);
      const linkedParent = join(directory, 'linked-parent');
      await symlink(directory, linkedParent);
      const output = join(directory, 'download');
      const result = await downloadEvidence(
        { profile: 'fixture', allowLoopbackHttp: false },
        {
          execution: fixture.execution,
          output: join(linkedParent, 'download'),
        },
      );
      expect(result.output).toBe(output);
      const summary = fixture.source.manifest.inline_report_html;
      if (layout === 'never started') {
        expect(await readFile(join(output, 'report.html'), 'utf8')).toBe(summary);
        return;
      }
      await expectLayoutReport(layout, output, { ...expected, summary });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test('creates missing output parents and names an unusable destination, not a partial download', async () => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-report-'));
  try {
    const fixture = await analysisFixture(directory);
    const [trial] = fixture.input.trials;
    expect.assert(trial);
    mockLayoutBoundary(fixture, trial, 'single');
    const download = (output: string) =>
      downloadEvidence(
        { profile: 'fixture', allowLoopbackHttp: false },
        { execution: fixture.execution, output },
      );
    const output = join(directory, 'evidence', 'first');
    expect((await download(output)).output).toBe(output);

    // Nothing is fetched or written, so this must not read as an incomplete download.
    boundary.artifact.mockClear();
    await expect(download(output)).rejects.toMatchObject({ code: 'DOWNLOAD_PATH_INVALID' });
    const file = join(output, 'report.html');
    await expect(download(join(file, 'child'))).rejects.toMatchObject({
      code: 'DOWNLOAD_PATH_INVALID',
    });
    expect(boundary.artifact).not.toHaveBeenCalled();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a transfer that fails after the folder exists is an incomplete download', async () => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-report-'));
  try {
    const fixture = await analysisFixture(directory);
    const [trial] = fixture.input.trials;
    expect.assert(trial);
    mockLayoutBoundary(fixture, trial, 'single');
    boundary.artifact.mockRejectedValue(new Error('ENOSPC: no space left on device'));
    const output = join(directory, 'download');

    await expect(
      downloadEvidence(
        { profile: 'fixture', allowLoopbackHttp: false },
        { execution: fixture.execution, output },
      ),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_INCOMPLETE' });
    const receipt: unknown = JSON.parse(
      await readFile(join(output, '.malm-download.json'), 'utf8'),
    );
    expect(receipt).toMatchObject({ complete: false });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('downloads a few items at a time and starts nothing after a failure', async () => {
  let inFlight = 0;
  let most = 0;
  const started: number[] = [];
  const work = async ({ n }: { n: number }) => {
    started.push(n);
    most = Math.max(most, ++inFlight);
    await Promise.resolve();
    inFlight--;
    if (n === 5) {
      throw new TypeError('lost');
    }
  };
  const items = Array.from({ length: 20 }, (_, n) => ({ n }));
  await expect(downloadEach(items, work)).rejects.toThrow('lost');
  expect(most).toBe(4);
  expect(started.length).toBeLessThan(10);
});

test('downloads only the current grade of a reviewed trial (#462)', async () => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-report-'));
  try {
    const fixture = await analysisFixture(directory);
    const [selected] = fixture.input.trials;
    expect.assert(selected);
    const capturedRevision = '20000000-0000-4000-8000-0000000000cc';
    const capturedReportPath = `results/revisions/${capturedRevision}/report.html`;
    const capturedReport =
      '<!doctype html><p data-grade="captured-failed">Captured grade: failed.</p>';
    const gradeId = '00000000-0000-4000-8000-0000000000aa';
    const gradePath = `grades/${selected.entry.trial_id}/${gradeId}.json`;
    const capturedGradePath = `grades/${selected.entry.trial_id}/00000000-0000-4000-8000-0000000000ab.json`;
    const verifiedGrade = gradeSchema.parse({
      grade_id: gradeId,
      execution_id: fixture.execution,
      trial_id: selected.entry.trial_id,
      created_at: '2026-11-04T08:02:00.000Z',
      grader: { name: 'fixture', version: '1' },
      grading_policy: 'independent-v1',
      checks: { requirements: [], findings: [] },
      reviews: [],
      limitations: [],
    });
    const gradeBody = JSON.stringify(verifiedGrade, null, 2);
    const extra = new Map<string, string>([
      ['results/current.json', JSON.stringify({ revision: capturedRevision })],
      [capturedReportPath, capturedReport],
      [gradePath, gradeBody],
      [capturedGradePath, '{"captured":true}'],
    ]);
    const native = {
      ...selected.source,
      attempts: selected.source.attempts.map((attempt) => ({
        ...attempt,
        grade: capturedGradePath,
      })),
      files: [
        ...selected.source.files,
        ...[capturedGradePath, 'results/current.json', capturedReportPath].map((path) => {
          const content = extra.get(path);
          expect.assert(content !== undefined);
          return { path, bytes: Buffer.byteLength(content), sha256: sha256(Buffer.from(content)) };
        }),
      ],
    };
    const nativeEncoded = canonicalJson(toJsonValue(native));
    const gradeFile = {
      path: gradePath,
      bytes: Buffer.byteLength(gradeBody),
      sha256: sha256(Buffer.from(gradeBody)),
    };
    const originalAttempt = native.attempts[0];
    expect.assert(originalAttempt);
    const savedScope = {
      org_id: fixture.org,
      evaluation_id: fixture.evaluation,
      execution_id: fixture.execution,
      request_id: '20000000-0000-4000-8000-0000000000bb',
      controller_id: fixture.controller,
      action_revision: selected.source.action_revision + 1,
    };
    const revised = controllerSavedTrialCheckpointSchema.parse({
      ...savedScope,
      protocol: 'controller_saved_trial_v1',
      action: 'grade',
      source_checkpoint: {
        key: 'fixture/source',
        sha256: nativeEncoded.hash,
        bytes: nativeEncoded.bytes.length,
      },
      source: native,
      attempt: { ...originalAttempt, grade: gradePath },
      files: [...native.files, gradeFile],
    });
    const revisedEncoded = canonicalJson(toJsonValue(revised));
    const verified = controllerSavedTrialHeadSchema.parse({
      ...savedScope,
      protocol: 'controller_saved_trial_head_v1',
      grade_id: gradeId,
      trial_id: selected.entry.trial_id,
      attempt: selected.entry.attempt,
      source_sha256: nativeEncoded.hash,
      checkpoint: {
        key: savedCheckpointObject,
        sha256: revisedEncoded.hash,
        bytes: revisedEncoded.bytes.length,
      },
      grade_sha256: gradeFile.sha256,
      verdict: 'passed',
    });
    const captured = controllerTrialVerdictSchema.parse({
      manifest_sha256: nativeEncoded.hash,
      trial_id: selected.entry.trial_id,
      attempt: selected.entry.attempt,
      grade_sha256: 'c'.repeat(64),
      verdict: 'failed',
    });
    const entryCheckpoint = selected.entry.checkpoint;
    expect.assert(entryCheckpoint);
    const page = controllerResultPageSchema.parse({
      ...savedScope,
      protocol: 'controller_result_page_v1',
      selection_sha256: fixture.source.manifest.selection_sha256,
      entries: [
        {
          ...selected.entry,
          checkpoint: {
            ...entryCheckpoint,
            sha256: nativeEncoded.hash,
            bytes: nativeEncoded.bytes.length,
          },
          grading: captured,
          grading_revision: verified,
        },
      ],
      next: null,
    });
    const pageBytes = canonicalJson(toJsonValue(page));
    const original = fixture.source.manifest;
    const resultPages = original.result_pages;
    expect.assert(resultPages);
    const manifest = controllerExecutionCheckpointSchema.parse({
      ...original,
      request_id: savedScope.request_id,
      action_revision: savedScope.action_revision,
      result_entries: 1,
      result_pages: {
        ...resultPages,
        sha256: pageBytes.hash,
        bytes: pageBytes.bytes.length,
      },
    });
    const hash = canonicalJson(toJsonValue(manifest)).hash;
    boundary.context.mockResolvedValue({
      account: { origin: 'https://fixture.invalid', key: 'fixture-key' },
      execution: { org_id: fixture.org, config_snapshot: fixture.input.config },
      root: '/execution',
      manifest,
      hash,
    });
    boundary.request.mockImplementation(({ path }: { path: string }) => {
      if (path.includes('/grades/')) {
        return Promise.resolve(revised);
      }
      if (path.includes('/report')) {
        return Promise.resolve({ file: null });
      }
      return path.includes('/result-pages')
        ? Promise.resolve({ checkpoint_sha256: hash, page })
        : Promise.resolve(native);
    });
    boundary.artifact.mockImplementation(
      artifactWriter(async (route, file) =>
        route === '/execution/artifacts/0'
          ? manifest.inline_report_html
          : (extra.get(file.path) ?? (await readFile(join(fixture.root, file.path)))),
      ),
    );
    const output = join(directory, 'download');
    await downloadEvidence(
      { profile: 'fixture', allowLoopbackHttp: false },
      { execution: fixture.execution, output },
    );
    const report = await readFile(join(output, 'report.html'), 'utf8');
    expect(report).toContain(
      `href="trial-results/0/grades/${selected.entry.trial_id}/${gradeId}.json">passed</a>`,
    );
    const trialDirectory = join(output, 'trial-results', '0');
    expect(await readdir(join(trialDirectory, 'grades', selected.entry.trial_id))).toStrictEqual([
      `${gradeId}.json`,
    ]);
    const receipt: unknown = JSON.parse(
      await readFile(join(trialDirectory, '.malm-download.json'), 'utf8'),
    );
    expect(receipt).toMatchObject({
      complete: true,
      checkpoint_sha256: revisedEncoded.hash,
      superseded_files: [capturedGradePath, 'results/current.json', capturedReportPath],
    });
    expect((await readdir(output)).sort()).toStrictEqual([
      '.malm-download.json',
      'execution-summary.html',
      'report.html',
      'result-pages',
      'trial-results',
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('copies a current analysis into the results report rendered before it (#462)', async () => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'malm-report-'));
  try {
    const render = (text: string) =>
      `<main><!--analysis-panels--><p>${text}</p><!--/analysis-panels--></main><!--analysis-sources-->${text}<!--/analysis-sources-->`;
    await mkdir(join(directory, 'analysis'));
    await writeFile(join(directory, 'analysis', 'report.html'), render('Costs $& more'));
    const before = render('Analysis has not been run.');
    const analysis = (current: boolean) => ({
      status: { status: 'completed' as const, is_source_current: current },
    });
    expect(await withAnalysis(before, analysis(true), directory)).toBe(render('Costs $& more'));
    expect(await withAnalysis(before, analysis(false), directory)).toBe(before);
    expect(await withAnalysis(before, null, directory)).toBe(before);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
