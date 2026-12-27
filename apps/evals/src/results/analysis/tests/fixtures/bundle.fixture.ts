import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createReviewFixture } from '../../../../review/review.fixture.ts';
import { readResults } from '../../../read-results.ts';
import { toEvaluationResultsArtifact } from '../../../artifacts/evaluation/evaluation-results.ts';
import { prepareTraceArtifacts } from '../../../artifacts/evaluation/prepare-trace-artifacts.ts';
import { prepareBundleAnalysis } from '../../bundles/prepare.ts';

/** One complete exported bundle of the review fixture, ready for an analyst. */
export const prepareSingleBundle = async (root: string) => {
  const fixture = await createReviewFixture(join(root, 'home'));
  const results = await readResults(fixture.config.evaluation_id, {
    execution_id: fixture.executionId,
  });
  const traces = await prepareTraceArtifacts(results, '2026-10-30T00:00:00Z', { complete: true });
  const artifact = toEvaluationResultsArtifact(results, '2026-10-30T00:00:00Z', {
    tracePaths: new Map(traces.map((item) => [item.trace.trial_id, item.path])),
  });
  const directory = join(root, 'source');
  await mkdir(join(directory, 'traces'), { recursive: true });
  await writeFile(
    join(directory, 'results.json'),
    JSON.stringify({ ...artifact, schema_version: '0.4.0' }),
  );
  for (const trace of traces) {
    await writeFile(join(directory, trace.path), JSON.stringify(trace.trace));
  }
  return prepareBundleAnalysis([directory]);
};
