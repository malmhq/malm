import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test, vi } from 'vitest';
import type { SavedAnalysis } from '@malm/eval-contracts';
import { createReviewFixture } from '../../../review/review.fixture.ts';
import { readResults } from '../../read-results.ts';
import { loadAnalystSettings } from '../settings.ts';
import { readAnalysisView, saveAnalysisRecord } from '../storage.ts';

const reviewer = {
  harness: 'claude' as const,
  model: 'anthropic/fixture-model',
  host: 'anthropic',
};
const settings = loadAnalystSettings(reviewer, null);
const source = 'a'.repeat(64);

const output = {
  findings: [
    {
      id: 'f1',
      title: 'Invoice retrieval',
      observation: 'The agent retrieved invoice data.',
      significance: 'The recorded response supports further investigation.',
      support: 'interaction' as const,
      attribution: 'unknown' as const,
      trial_ids: ['trial-1'],
      evidence_ids: ['interaction-1'],
      fact_ids: [],
      limitations: ['Grade unavailable.'],
    },
  ],
  recommendations: [],
};

const record = (
  status: SavedAnalysis['status'],
  patch: Partial<SavedAnalysis> = {},
): SavedAnalysis => ({
  analysis_id: randomUUID(),
  generated_at: '2026-11-04T08:00:00.000Z',
  finished_at: status === 'running' ? null : '2026-11-04T08:01:00.000Z',
  duration_seconds: status === 'running' ? null : 60,
  source_sha256: source,
  settings_sha256: settings.sha256,
  reviewer: { coding_agent: reviewer.harness, model: reviewer.model },
  status,
  message: null,
  usage: {},
  facts: [],
  evidence: [],
  output: status === 'completed' ? output : null,
  ...patch,
});

test('saved analysis views retain the last matching success and expose recovery, failure and staleness', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-analysis-view-'));
  try {
    expect(await readAnalysisView(directory, source)).toStrictEqual({
      status: 'unavailable',
      reason: 'Analysis has not been run.',
      result: null,
      last_attempt: null,
    });

    const running = record('running');
    await saveAnalysisRecord(directory, running);
    expect(await readAnalysisView(directory, source)).toStrictEqual({
      status: 'unavailable',
      reason: 'Analysis is unfinished. Check its owner before retrying.',
      result: null,
      last_attempt: { analysis_id: running.analysis_id, status: 'running' },
    });

    const successful = record('completed');
    await saveAnalysisRecord(directory, successful);
    const ready = await readAnalysisView(directory, source);
    expect({
      status: ready.status,
      reason: ready.reason,
      result: ready.result?.analysis_id,
      last_attempt: ready.last_attempt,
    }).toStrictEqual({
      status: 'ready',
      reason: null,
      result: successful.analysis_id,
      last_attempt: { analysis_id: successful.analysis_id, status: 'completed' },
    });

    const failed = record('error');
    await saveAnalysisRecord(directory, failed);
    const afterFailure = await readAnalysisView(directory, source);
    expect({
      status: afterFailure.status,
      result: afterFailure.result?.analysis_id,
      last_attempt: afterFailure.last_attempt,
      reason: afterFailure.reason,
    }).toStrictEqual({
      status: 'ready',
      result: successful.analysis_id,
      last_attempt: { analysis_id: failed.analysis_id, status: 'error' },
      reason: 'Showing the last matching successful analysis; the newer attempt did not complete.',
    });

    expect((await readAnalysisView(directory, 'b'.repeat(64))).status).toStrictEqual('stale');

    const changedSettings = record('completed', { settings_sha256: 'c'.repeat(64) });
    await saveAnalysisRecord(directory, changedSettings);
    expect(await readAnalysisView(directory, source)).toStrictEqual({
      status: 'stale',
      reason: 'Evidence or analyst settings changed. Analyze the saved execution again.',
      result: null,
      last_attempt: { analysis_id: changedSettings.analysis_id, status: 'completed' },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

type ReadExecution = () => Promise<{ analysis?: { status: string } | undefined } | undefined>;

const expectStatus = async (read: ReadExecution, status: string) => {
  const execution = await read();
  expect(execution?.analysis?.status).toStrictEqual(status);
};

const expectStaleWhileChanged = async (
  read: ReadExecution,
  path: string,
  change: (original: Buffer) => Buffer,
) => {
  const original = await readFile(path);
  await writeFile(path, change(original));
  await expectStatus(read, 'stale');
  await writeFile(path, original);
  await expectStatus(read, 'ready');
};

test('retained document and trajectory changes make a matching analysis stale through readResults', async () => {
  const home = await mkdtemp(join(tmpdir(), 'malm-analysis-retained-'));
  vi.stubEnv('MALM_HOME', home);
  try {
    const fixture = await createReviewFixture(home);
    const read = async () => {
      const results = await readResults(fixture.config.evaluation_id, {
        execution_id: fixture.executionId,
      });
      return results.executions[0];
    };
    const beforeAnalysis = await read();
    expect.assert(beforeAnalysis);
    expect.assert(beforeAnalysis.analysis_source_sha256);
    await saveAnalysisRecord(
      fixture.directory,
      record('completed', { source_sha256: beforeAnalysis.analysis_source_sha256 }),
    );
    await expectStatus(read, 'ready');

    await expectStaleWhileChanged(
      read,
      join(fixture.directory, 'evidence/harbor/invoice-case-0/steps/task/artifacts/manifest.json'),
      () => Buffer.from(JSON.stringify([{ document: 'changed' }])),
    );
    await expectStaleWhileChanged(
      read,
      join(fixture.directory, 'evidence/harbor/invoice-case-0/steps/task/agent/trajectory.json'),
      (original) => Buffer.from(original.toString('utf8').replace('EUR 100.', 'EUR 200.')),
    );
  } finally {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
});
