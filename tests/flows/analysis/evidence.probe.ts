import { chown, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareAnalysis } from '../../../apps/evals/src/results/analysis/preparation/prepare.ts';
import { parseJson, isJsonObject } from '@malm/contracts';
import { evaluationResultsArtifactSchema } from '@malm/eval-contracts';
import { analysisFixture } from './analysis.fixture.ts';
type Fixture = Awaited<ReturnType<typeof analysisFixture>>;
type Prepared = Awaited<ReturnType<typeof prepareAnalysis>>;
type Origin = Prepared['packet']['evidence'][number]['origin'];

const findEvidence = (prepared: Prepared, marker: string) =>
  prepared.packet.evidence.find((item) => item.excerpt.includes(marker));

const checkpointSha = (input: Fixture['input']) => input.trials[0]?.entry.checkpoint?.sha256;

const originMatches = (origin: Origin | undefined, fixture: Fixture, sha: string | undefined) =>
  origin?.org_id === fixture.org &&
  origin.execution_id === fixture.execution &&
  origin.evaluation_id === fixture.evaluation &&
  origin.trial_id === fixture.trial.trial_id &&
  origin.attempt === 2 &&
  origin.checkpoint_sha256 === sha;

const readReadyResults = async (fixture: Fixture) =>
  evaluationResultsArtifactSchema.parse(
    parseJson(
      (await readFile(join(fixture.readyInput.directory, 'projection', 'results.json'))).toString(
        'utf8',
      ),
    ),
  );

const hasFingerprint = (prepared: ReturnType<typeof parseJson>) => {
  const sha = isJsonObject(prepared) ? prepared['input_sha256'] : undefined;
  return typeof sha === 'string' && /^[a-f0-9]{64}$/u.test(sha);
};

const summarizeReady = async (root: string) => {
  const fixture = await analysisFixture(join(root, 'ready'));
  const ready = await prepareAnalysis(fixture.readyInput);
  const results = await readReadyResults(fixture);
  const origin = findEvidence(ready, 'RETAINED_GUIDE_MARKER')?.origin;
  return {
    sourcePinned: ready.packet.source_sha256 === fixture.readySelection.sha256,
    status: results.execution.status,
    coverage: ready.packet.omissions.includes(
      'Ready source: 1 of 1 selected trials; 0 not analyzed.',
    ),
    gradingPolicy: ready.packet.sources[0]?.grading_policy.includes('Ready-trial selection'),
    originPinned:
      originMatches(origin, fixture, checkpointSha(fixture.readyInput)) &&
      origin?.parent_request_id === fixture.readySource.scope.request_id,
  };
};

const summarizeFinalized = async ({
  fixture,
  prepared,
  document,
  originals,
}: {
  fixture: Fixture;
  prepared: Prepared;
  document: NonNullable<ReturnType<typeof findEvidence>>;
  originals: readonly Buffer[];
}) => {
  const observation = prepared.packet.observations[0];
  return {
    sourcePinned: prepared.packet.source_sha256 === fixture.source.checkpoint.sha256,
    attempt: observation?.source_attempt,
    originalTrial: observation?.source_trial_id === fixture.trial.trial_id,
    steps: observation?.trace?.steps.length,
    document: document.kind,
    originPinned: originMatches(document.origin, fixture, checkpointSha(fixture.input)),
    graded: prepared.packet.source.summary.graded,
    sourceUnchanged: (
      await Promise.all(fixture.files.map((file) => readFile(join(fixture.root, file.path))))
    ).every((bytes, index) => originals[index]?.equals(bytes) === true),
  };
};

const rejectsChangedBytes = async (fixture: Fixture) => {
  try {
    await prepareAnalysis(fixture.input);
  } catch (error) {
    return error instanceof Error && /bytes differ/u.test(error.message);
  }
  return false;
};

export const inspectAnalysisEvidence = async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-cloud-analysis-'));
  try {
    const fixture = await analysisFixture(root);
    const originals = await Promise.all(
      fixture.files.map((file) => readFile(join(fixture.root, file.path))),
    );
    const prepared = await prepareAnalysis(fixture.input);
    const hasTrace = prepared.packet.evidence.some((item) =>
      item.excerpt.includes('LATE_RECOVERY_MARKER'),
    );
    const document = findEvidence(prepared, 'RETAINED_GUIDE_MARKER');
    if (!hasTrace || !document) {
      throw new Error('Retained late trace and guide evidence are missing.');
    }
    const ready = await summarizeReady(root);
    const summary = await summarizeFinalized({ fixture, prepared, document, originals });
    await writeFile(join(fixture.root, fixture.guide.path), 'Changed retained document');
    return { ...summary, changedRejected: await rejectsChangedBytes(fixture), ready };
  } finally {
    await rm(root, { recursive: true });
  }
};

/** Runs the packaged offline preparation as the sealed uid against one fixture directory. */
const prepareSealed = async (
  location: { root: string; runtime: string },
  input: { directory: string },
  directory: string,
) => {
  const { root, runtime } = location;
  const fixtureRoot = join(root, directory);
  for (const entry of await readdir(fixtureRoot, { recursive: true, withFileTypes: true })) {
    await chown(join(entry.parentPath, entry.name), 2000, 2000);
  }
  await chown(fixtureRoot, 2000, 2000);
  const child = spawn(process.execPath, [join(runtime, 'dist/controller-analysis-prepare.js')], {
    uid: 2000,
    gid: 2000,
    env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: fixtureRoot },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '',
    stderr = '';
  child.stdout.on('data', (bytes: Buffer) => {
    stdout += bytes.toString();
  });
  child.stderr.on('data', (bytes: Buffer) => {
    stderr += bytes.toString();
  });
  child.stdin.end(JSON.stringify(input));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', reject);
  });
  if (code !== 0) {
    throw new Error('Sealed offline preparation failed: ' + stderr);
  }
  const prepared = parseJson(await readFile(join(fixtureRoot, 'prepared.json'), 'utf8'));
  return { code, output: stdout.trim(), prepared, fixtureRoot };
};

export const inspectSealedAnalysisPreparation = async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-sealed-analysis-'));
  // The sealed child runs as uid 2000 and cannot traverse mkdtemp's 0700 parent.
  await chown(root, 2000, 2000);
  const runtime = process.env['MALM_ANALYSIS_TEST_RUNTIME_DIR'] ?? '.local/eval-artifact';
  try {
    const fixture = await analysisFixture(join(root, 'finalized'));
    const finalized = await prepareSealed({ root, runtime }, fixture.input, 'finalized');
    const readyFixture = await analysisFixture(join(root, 'ready'));
    const ready = await prepareSealed({ root, runtime }, readyFixture.readyInput, 'ready');
    const readyResults = await readReadyResults(readyFixture);
    const asset = await readFile(
      join(runtime, 'dist/eval-runtime/results/html/report-app/report-views.js'),
      'utf8',
    );
    return {
      code: finalized.code,
      output: finalized.output,
      preparedOwner: (await stat(join(fixture.input.directory, 'prepared.json'))).uid,
      fingerprint: hasFingerprint(finalized.prepared),
      sealedViews: asset.includes('data-report-tab'),
      unchangedTrial: (
        await readFile(
          join(fixture.root, fixture.input.trials[0]?.source.attempts[0]?.record ?? ''),
          'utf8',
        )
      ).includes(fixture.trial.trial_id),
      ready: {
        code: ready.code,
        output: ready.output,
        sourcePinned: readyFixture.readySelection.sha256 === readyFixture.readyInput.source_sha256,
        partial: readyResults.execution.status === 'running',
        fingerprint: hasFingerprint(ready.prepared),
      },
    };
  } finally {
    await rm(root, { recursive: true });
  }
};
if (import.meta.main) {
  process.stdout.write(
    JSON.stringify(
      process.argv.includes('--packaged')
        ? await inspectSealedAnalysisPreparation()
        : await inspectAnalysisEvidence(),
    ) + '\n',
  );
}
