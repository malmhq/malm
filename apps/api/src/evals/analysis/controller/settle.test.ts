import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { publishAnalysis } from './settle.ts';
import { partialAnalystResultSchema, partialJobSchema } from './settle.fixture.schema.ts';

const host = vi.hoisted(() => ({
  finishAnalysis: vi.fn<(...args: unknown[]) => Promise<void>>(),
  error: vi.fn<(...args: unknown[]) => void>(),
}));
const ids = {
  org_id: 'org',
  evaluation_id: 'evaluation',
  execution_id: 'execution',
  analysis_id: 'analysis',
  source_request_id: 'request',
  source_sha256: 'a'.repeat(64),
  settings_sha256: 'b'.repeat(64),
  input_sha256: 'c'.repeat(64),
};

vi.mock('../controller.ts', () => ({
  finishAnalysis: host.finishAnalysis,
  grantAnalysisTransfer: vi.fn(),
}));
vi.mock('./output.ts', () => ({ publishAnalysisOutput: () => Promise.resolve('output-ref') }));
vi.mock('../../../observability/logger.ts', () => ({ controllerLogger: { error: host.error } }));
vi.mock('./job.ts', () => ({
  currentAnalysis: () =>
    Promise.resolve({ cancel_requested_at: null, input_sha256: ids.input_sha256 }),
}));
vi.mock('@malm/eval-contracts', async (original) => ({
  ...(await original<object>()),
  analysisCheckpointSchema: { parse: (value: unknown) => value },
  savedAnalysisSchema: { parse: (value: unknown) => value },
}));

test('a failed analysis keeps the analyst cause on the row and out of the log', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-settle-'));
  const output = join(directory, 'output');
  await mkdir(output);
  await writeFile(
    join(output, 'analysis.json'),
    JSON.stringify({ status: 'error', message: 'Analysis failed. Cause: pull failed' }),
  );
  // Partial fixtures: only the fields publishAnalysis reads.
  const job = partialJobSchema.parse({
    directory,
    row: {
      id: ids.analysis_id,
      org_id: ids.org_id,
      evaluation_id: ids.evaluation_id,
      execution_id: ids.execution_id,
      settings_sha256: ids.settings_sha256,
    },
    identity: { request_id: ids.source_request_id, sha256: ids.source_sha256 },
    config: { S3_BUCKET: 'bucket' },
    scope: {},
    pool: {},
  });
  const result = partialAnalystResultSchema.parse({
    directory: output,
    manifest: { ...ids, status: 'error' },
  });
  await publishAnalysis(job, result);
  expect(host.finishAnalysis).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
    status: 'error',
    output: 'output-ref',
    message: 'Analysis failed. Cause: pull failed',
  });
  expect(host.error.mock.calls[0]).toStrictEqual([
    {
      event: 'controller_analysis',
      state: 'failed',
      code: 'ANALYSIS_FAILED',
      hint: 'Read the analysis message on the execution status; private diagnostics hold the analyst log.',
      analysis_id: 'analysis',
      execution_id: 'execution',
      organization_id: 'org',
    },
  ]);
});
