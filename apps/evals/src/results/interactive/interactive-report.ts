import { EvaluationError } from '../../execution/errors.ts';
import { resultsErrors } from '../errors.ts';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { z } from 'zod';
import { parseJson } from '@malm/contracts';
import {
  countToolCalls,
  gradeSchema,
  type controllerReportInvocationSchema,
  evaluationTraceArtifactSchema,
  reviewEvidenceManifestSchema,
  type EvaluationTraceArtifact,
} from '@malm/eval-contracts';
import { readResults, type EvaluationResults } from '../read-results.ts';
import { renderHtmlReport } from '../html/render-html-report.ts';
import type { RetainedTaskUsage } from '../html/components/render-trial-summary.ts';
import { prepareTraceArtifacts } from '../artifacts/evaluation/prepare-trace-artifacts.ts';
import { toEvaluationTraceArtifact } from '../artifacts/evaluation/evaluation-trace.ts';
import { harborTrajectorySchema } from '../../evidence/harbor/schemas/trajectory.schema.ts';
import { harborEvidenceLayout } from '../../evidence/harbor/evidence-layout.ts';
import { readDebrief } from '../../evidence/debrief/read-debrief.ts';
import { summarizeScenarioResults } from '../../grading/shared/summarize-scenario-results.ts';
import { toEvaluationResultsArtifact } from '../artifacts/evaluation/evaluation-results.ts';
import { buildAnalysisTakeaway } from '../analysis/input/facts.ts';

import { hasNoEvidence, readNoEvidenceEntry } from './no-evidence.ts';
import { retainedCheckpointSchema, metricsSchema } from './interactive-report.schema.ts';

type Summary = z.infer<typeof controllerReportInvocationSchema>['summary'];
type Execution = EvaluationResults['executions'][number];
type TrialEntry = Execution['trials'][number];
type Checkpoint = z.infer<typeof retainedCheckpointSchema>;
type Attempt = Awaited<ReturnType<typeof readCheckpoint>>['attempt'];

type Collected = {
  traces: EvaluationTraceArtifact[];
  usage: Map<string, RetainedTaskUsage>;
  toolCalls: Map<string, number>;
  trials: TrialEntry[];
  results: EvaluationResults | undefined;
  generatedAt: string;
};

type Retained = {
  directory: string;
  checkpoint: Checkpoint;
  attempt: Attempt;
  entry: TrialEntry;
  execution: Execution;
};

const read = async (path: string) => parseJson(await readFile(path, 'utf8'));

type FrozenIdentity = Pick<
  Summary,
  'org_id' | 'evaluation_id' | 'execution_id' | 'config_sha256'
> & {
  redaction_checked?: boolean | undefined;
};

const matchesFrozenExecution = (native: FrozenIdentity, summary: Summary) =>
  native.redaction_checked &&
  native.org_id === summary.org_id &&
  native.evaluation_id === summary.evaluation_id &&
  native.execution_id === summary.execution_id &&
  native.config_sha256 === summary.config_sha256;

const readCheckpoint = async (trialDirectory: string, summary: Summary) => {
  const checkpoint = retainedCheckpointSchema.parse(
    await read(join(trialDirectory, 'checkpoint.json')),
  );
  const native = 'source' in checkpoint ? checkpoint.source : checkpoint;
  const attempt = 'source' in checkpoint ? checkpoint.attempt : checkpoint.attempts[0];
  if (!attempt || !matchesFrozenExecution(native, summary)) {
    throw new EvaluationError(resultsErrors.reportEvidenceDiffersFrozen());
  }
  return { checkpoint, attempt };
};

const readAttemptView = async (summary: Summary, trialDirectory: string, attempt: Attempt) => {
  const grade = attempt.grade
    ? gradeSchema.parse(await read(join(trialDirectory, attempt.grade)))
    : null;
  return readResults(
    summary.evaluation_id,
    { execution_id: summary.execution_id },
    {
      executionDirectory: trialDirectory,
      revisions: [
        {
          trial_id: attempt.trial_id,
          attempt: attempt.attempt,
          grade_id: grade?.grade_id ?? null,
          ...(attempt.judge_state ? { judge_state: attempt.judge_state } : {}),
        },
      ],
    },
  );
};

const readSelectedTrial = async (summary: Summary, trialDirectory: string, attempt: Attempt) => {
  const view = await readAttemptView(summary, trialDirectory, attempt);
  const execution = view.executions[0];
  const entry = execution?.trials[0];
  if (execution?.trials.length !== 1 || entry?.trial.trial_id !== attempt.trial_id) {
    throw new EvaluationError(resultsErrors.reportEvidenceDiffersTrial());
  }
  return { view, execution, entry };
};

const collectTraceFile = async (retained: Retained, collected: Collected) => {
  const { directory, checkpoint, attempt } = retained;
  const traceFile = checkpoint.files.find(
    (file) =>
      file.path.startsWith('results/revisions/') &&
      file.path.endsWith(`/traces/${attempt.trial_id}.json`),
  );
  if (traceFile) {
    collected.traces.push(
      evaluationTraceArtifactSchema.parse(await read(join(directory, traceFile.path))),
    );
  }
  return traceFile;
};

/** The trajectory path in the checkpoint, only when its hash is verified. */
const verifiedTrajectoryPath = async (retained: Retained) => {
  const { directory, checkpoint, entry } = retained;
  const evidence = entry.grade?.basis?.evidence;
  if (
    !evidence ||
    !checkpoint.files.some((file) => file.path === `${evidence.path}/manifest.json`)
  ) {
    return null;
  }
  const manifest = reviewEvidenceManifestSchema.parse(
    await read(join(directory, evidence.path, 'manifest.json')),
  );
  const source = manifest.sources.find(
    (file) =>
      file.status === 'available' &&
      file.role === 'trajectory' &&
      file.original.path.endsWith('/steps/task/agent/trajectory.json'),
  );
  if (source?.status !== 'available') {
    return null;
  }
  const path = `${evidence.path}/${source.path}`;
  const verified = checkpoint.files.some(
    (file) => file.path === path && file.sha256 === source.sha256,
  );
  return verified ? path : null;
};

const collectDerivedTrace = (
  trajectory: unknown,
  retained: Retained,
  context: { summary: Summary; collected: Collected },
) => {
  const { summary, collected } = context;
  const { attempt, entry, execution } = retained;
  const parsed = harborTrajectorySchema.safeParse(trajectory);
  if (parsed.success) {
    collected.traces.push(
      toEvaluationTraceArtifact(parsed.data, {
        generatedAt: collected.generatedAt,
        evaluationId: summary.evaluation_id,
        executionId: summary.execution_id,
        trialId: attempt.trial_id,
        attempt: attempt.attempt,
        scenarioId: entry.scenario.id,
        secrets: [],
        workingDirectory: execution.runtime.working_directory,
      }),
    );
  }
};

const collectUsage = (trajectory: unknown, trialId: string, collected: Collected) => {
  const metrics = metricsSchema.safeParse(trajectory).data?.final_metrics;
  if (metrics) {
    collected.usage.set(trialId, {
      input_tokens: metrics.total_prompt_tokens,
      cache_tokens: metrics.total_cached_tokens ?? null,
      output_tokens: metrics.total_completion_tokens,
    });
  }
};

const collectToolCalls = (trajectory: unknown, trialId: string, collected: Collected) => {
  const steps = harborTrajectorySchema.safeParse(trajectory).data?.steps;
  if (steps) {
    collected.toolCalls.set(trialId, countToolCalls(steps));
  }
};

const collectTrajectory = async (
  retained: Retained,
  hasTraceFile: boolean,
  context: { summary: Summary; collected: Collected },
) => {
  const path = await verifiedTrajectoryPath(retained);
  if (!path) {
    return;
  }
  const trajectory = await read(join(retained.directory, path));
  if (!hasTraceFile) {
    collectDerivedTrace(trajectory, retained, context);
  }
  collectUsage(trajectory, retained.attempt.trial_id, context.collected);
  collectToolCalls(trajectory, retained.attempt.trial_id, context.collected);
};

/** The retained trial record still names its capture-time directory, so read the debrief from the retained files. */
const collectDebrief = async (retained: Retained) => {
  const { directory, checkpoint, attempt, entry } = retained;
  const path = join(
    dirname(attempt.record),
    'evidence/harbor',
    `${attempt.trial_id}__a${String(attempt.attempt)}`,
    harborEvidenceLayout.debriefTrajectory,
  );
  if (!checkpoint.files.some((file) => file.path === path)) {
    return;
  }
  const trajectory = harborTrajectorySchema.safeParse(await read(join(directory, path)));
  if (trajectory.success) {
    entry.evidence.debrief = readDebrief({ status: 'available', path, data: trajectory.data });
  }
};

const collectTrial = async (trialDirectory: string, summary: Summary, collected: Collected) => {
  const { checkpoint, attempt } = await readCheckpoint(trialDirectory, summary);
  const { view, execution, entry } = await readSelectedTrial(summary, trialDirectory, attempt);
  collected.results ??= view;
  collected.trials.push(entry);
  if ((await readdir(trialDirectory)).includes('judge-failed')) {
    entry.judging.status = 'error';
    entry.judging.message = 'Independent review failed before a new grade could be saved.';
  }
  const retained = { directory: trialDirectory, checkpoint, attempt, entry, execution };
  const traceFile = await collectTraceFile(retained, collected);
  await collectTrajectory(retained, Boolean(traceFile), { summary, collected });
  await collectDebrief(retained);
};

const applySelection = (collected: Collected, summary: Summary) => {
  const { results, trials } = collected;
  const execution = results?.executions[0];
  if (
    !results ||
    !execution ||
    trials.length !== summary.progress.total ||
    summary.status === 'unknown'
  ) {
    throw new EvaluationError(resultsErrors.reportNeedsCompleteSelection());
  }
  const outcomes = trials.map(({ trial, result }) => ({ ...trial, result }));
  execution.status = summary.status;
  execution.trials = trials;
  execution.summary = summarizeScenarioResults(outcomes);
  execution.takeaway = buildAnalysisTakeaway(outcomes);
  execution.agents.forEach((agent, index) => {
    agent.summary = summarizeScenarioResults(
      outcomes.filter((trial) => trial.coding_agent_index === index),
    );
  });
  return results;
};

/** Render the report, the whole-run results document and one trace per trial that has one, only from the controller's staged, hash-verified evidence. */
export const renderInteractiveControllerReport = async (directory: string, summary: Summary) => {
  const root = join(directory, 'evidence');
  const ordinals = (await readdir(root)).sort((a, b) => Number(a) - Number(b));
  const collected: Collected = {
    traces: [],
    usage: new Map(),
    toolCalls: new Map(),
    trials: [],
    results: undefined,
    generatedAt: new Date().toISOString(),
  };
  const noEvidence: number[] = [];
  for (const ordinal of ordinals) {
    if (await hasNoEvidence(join(root, ordinal))) {
      noEvidence.push(Number(ordinal));
    } else {
      await collectTrial(join(root, ordinal), summary, collected);
    }
  }
  // Ascending inserts restore each one's selected position.
  for (const ordinal of noEvidence) {
    collected.trials.splice(ordinal, 0, await readNoEvidenceEntry(join(root, String(ordinal))));
  }
  const results = applySelection(collected, summary);
  const { generatedAt } = collected;
  const artifacts = await prepareTraceArtifacts(results, generatedAt, {
    secrets: [],
    retainedTraces: collected.traces,
  });
  const html = await renderHtmlReport(results, generatedAt, {
    secrets: [],
    retainedTraces: artifacts.map((entry) => entry.trace),
    retainedUsage: collected.usage,
    toolCalls: collected.toolCalls,
  });
  const document = toEvaluationResultsArtifact(results, generatedAt, {
    tracePaths: new Map(artifacts.map(({ trace, path }) => [trace.trial_id, path])),
    traces: artifacts.map(({ trace }) => trace),
  });
  return { html, results: document, traces: artifacts };
};
