import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import { v4 as randomUUID } from 'uuid';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { EvalExecutionRecord, TrialRecord, CheckFinding } from '@malm/eval-contracts';
import { parseJson, type JsonValue } from '@malm/contracts';
import { taskEvidenceHandoffSchema, TRIAL_CHECK_TEXT_MAX_CHARS } from '@malm/eval-contracts';
import { verifyReviewEvidence } from '../review/validate-review.ts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { readGradingEvidence } from '../../evidence/read-grade-evidence.ts';
import { gradeTrial } from '../grade-trial.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { createTraceValueRedactor } from '../../results/trace/redact-trace-value.ts';
import { shownAttempt } from '../shared/attempt-trace.ts';
import { frozenChecksSchema, gradedAttemptsSchema } from './frozen-checks.schema.ts';

type FreezeInput = {
  directory: string;
  run: EvalExecutionRecord;
  trial: TrialRecord;
  snapshot: { directory: string; sha256: string };
  outputPath: string;
  redact: (value: string) => string;
};
type Manifest = Awaited<ReturnType<typeof verifyReviewEvidence>>;
type Evidence = CheckFinding['evidence'][number];

const safeTarget = (view: string, originalPath: string): string => {
  const target = resolve(view, originalPath);
  const path = relative(view, target);
  if (!path || isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) {
    throw new EvaluationError(gradingErrors.frozenSourcePathUnsafe());
  }
  return target;
};

/** Recreate one retained source under the grading view, checking its captured digest. */
const restoreSource = async (
  input: FreezeInput,
  view: string,
  source: Manifest['sources'][number],
): Promise<void> => {
  // An empty directory is retained as an unavailable source, not as a file.
  // Recreate it: an empty recorder set and an empty collected workspace are
  // facts that grading must distinguish from missing evidence.
  const empty =
    source.status === 'unavailable' && source.reason === 'The retained directory is empty.';
  if ((source.status !== 'available' && !empty) || source.role === 'task') {
    return;
  }
  const target = safeTarget(view, source.original.path);
  if (source.status !== 'available') {
    await mkdir(target, { recursive: true, mode: 0o700 });
    return;
  }
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const original = await readFile(await resolveEvidencePath(input.directory, source.original.path));
  if (evidenceDigest(original) !== source.original_sha256) {
    throw new EvaluationError(gradingErrors.checkEvidenceChanged());
  }
  await writeFile(target, original, { flag: 'wx', mode: 0o600 });
};

const readHandoff = async (view: string, harbor: string, input: FreezeInput) => {
  const handoff = taskEvidenceHandoffSchema.parse(
    parseJson(
      await readFile(
        await resolveEvidencePath(view, join(harbor, 'steps/task/malm-outcome.json')),
        'utf8',
      ),
    ),
  );
  if (
    handoff.task_execution_id !== input.trial.harbor_trial_id ||
    handoff.trial_id !== input.trial.trial_id ||
    handoff.execution_id !== input.run.execution_id
  ) {
    throw new EvaluationError(gradingErrors.frozenChecksWrongExecution());
  }
  return handoff;
};

/** Point each evidence reference at the retained snapshot instead of the live run directory. */
const rebaseEvidence = (
  input: FreezeInput,
  manifest: Manifest,
  observations: Awaited<ReturnType<typeof readGradingEvidence>>,
): void => {
  const sources = new Map(
    manifest.sources.map((source, index) => [source.original.path, { source, index }]),
  );
  const reference = (ref: Evidence): Evidence => {
    const retained = sources.get(ref.path);
    return retained?.source.status === 'available'
      ? {
          ...ref,
          path: join(relative(input.directory, input.snapshot.directory), retained.source.path),
        }
      : {
          path: join(relative(input.directory, input.snapshot.directory), 'manifest.json'),
          pointer: retained ? `/sources/${String(retained.index)}` : '/sources',
        };
  };
  for (const call of [
    ...observations.shell,
    ...observations.cli,
    ...observations.mcp,
    ...(observations.native_tools ?? []),
  ]) {
    call.evidence = call.evidence.map(reference);
    for (const ordering of call.ordering ?? []) {
      ordering.evidence = ordering.evidence.map(reference);
    }
  }
  for (const skill of observations.skills ?? []) {
    skill.evidence = skill.evidence.map(reference);
  }
  for (const file of observations.files) {
    file.evidence = file.evidence.map(reference);
  }
  observations.call_count_evidence = observations.call_count_evidence.map(reference);
};

const gradeFrozen = (
  input: FreezeInput,
  evidence: {
    manifest: Manifest;
    handoff: Awaited<ReturnType<typeof readHandoff>>;
    observations: Awaited<ReturnType<typeof readGradingEvidence>>;
  },
) => {
  const { manifest, handoff, observations } = evidence;
  const scenario = input.run.config.scenarios.find((entry) => entry.id === input.trial.scenario_id);
  if (!scenario) {
    throw new EvaluationError(gradingErrors.savedScenarioMissing());
  }
  return frozenChecksSchema.parse({
    version: 1,
    task_execution_id: handoff.task_execution_id,
    task_outcome: handoff.outcome,
    evidence_sha256: input.snapshot.sha256,
    checks: gradeTrial({
      executionId: input.run.execution_id,
      trialId: input.trial.trial_id,
      scenario,
      observations,
    }).grade.checks,
    limitations: [
      ...new Set([
        ...manifest.limitations,
        ...observations.limitations,
        ...observations.files.flatMap((file) => (file.limitation ? [file.limitation] : [])),
      ]),
    ],
  });
};

const boundOutput = (output: JsonValue) => {
  const text = createTraceValueRedactor([])(output);
  return text.length > TRIAL_CHECK_TEXT_MAX_CHARS
    ? `${text.slice(0, TRIAL_CHECK_TEXT_MAX_CHARS)}\n[Cut here. The full output is in the retained trace.]`
    : output;
};

/** The snapshot holds every full output, and a grade over 1 MiB is refused. So the grade
 * keeps output only for the attempt a reader is shown, cut to what the report displays. */
const boundOutputs = (observation: JsonValue): JsonValue => {
  const graded = gradedAttemptsSchema.safeParse(observation);
  if (!graded.success) {
    return observation;
  }
  const { attempts } = graded.data;
  const shown = shownAttempt(attempts);
  return {
    ...graded.data,
    attempts: attempts.map((attempt, index) => {
      const { output, ...rest } = attempt.observation;
      return {
        ...attempt,
        observation:
          index === shown && output !== undefined ? { ...rest, output: boundOutput(output) } : rest,
      };
    }),
  };
};

/** Requirements and check identifiers are compared with the saved scenario
 * after freezing, so only the free text a credential can reach is redacted. */
const redactFrozen = (frozen: ReturnType<typeof gradeFrozen>, redact: FreezeInput['redact']) =>
  frozenChecksSchema.parse({
    ...frozen,
    checks: {
      ...frozen.checks,
      findings: frozen.checks.findings.map((finding) => ({
        ...finding,
        observation: boundOutputs(parseJson(redact(JSON.stringify(finding.observation)))),
        explanation: redact(finding.explanation),
        ...('error' in finding
          ? {
              error: {
                ...finding.error,
                message: redact(finding.error.message),
                hint: redact(finding.error.hint),
              },
            }
          : {}),
      })),
    },
    limitations: frozen.limitations.map((limitation) => redact(limitation)),
  });

const writeSealed = async (outputPath: string, safe: ReturnType<typeof redactFrozen>) => {
  const body = JSON.stringify(safe, null, 2) + '\n';
  const pending = `${outputPath}.${randomUUID()}.pending`;
  await mkdir(dirname(outputPath), { recursive: true, mode: 0o700 });
  await writeFile(pending, body, { flag: 'wx', mode: 0o600 });
  await rename(pending, outputPath);
  return body;
};

/** Grade captured original bytes before sanitization, then seal safe findings against their snapshot. */
export const freezeIndependentChecks = async (input: FreezeInput) => {
  const manifest = await verifyReviewEvidence(input.snapshot.directory, input.snapshot.sha256);
  if (
    manifest.execution_id !== input.run.execution_id ||
    manifest.trial_id !== input.trial.trial_id ||
    !input.trial.harbor_directory
  ) {
    throw new EvaluationError(gradingErrors.frozenEvidenceOtherTrial());
  }
  const view = await mkdtemp(join(tmpdir(), 'malm-frozen-checks-'));
  try {
    for (const source of manifest.sources) {
      await restoreSource(input, view, source);
    }
    const harbor = relative(input.directory, input.trial.harbor_directory);
    const handoff = await readHandoff(view, harbor, input);
    const observations = await readGradingEvidence(view, input.run, {
      ...input.trial,
      status: handoff.outcome,
      harbor_directory: join(view, harbor),
    });
    if (handoff.capture_gaps.length) {
      observations.call_coverage = 'partial';
    }
    rebaseEvidence(input, manifest, observations);
    const frozen = gradeFrozen(input, { manifest, handoff, observations });
    await verifyReviewEvidence(input.snapshot.directory, input.snapshot.sha256);
    const body = await writeSealed(input.outputPath, redactFrozen(frozen, input.redact));
    return { path: relative(input.directory, input.outputPath), sha256: evidenceDigest(body) };
  } finally {
    await rm(view, { recursive: true, force: true });
  }
};
