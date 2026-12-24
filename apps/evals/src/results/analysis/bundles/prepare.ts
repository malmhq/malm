import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import { InvariantError, isJsonObject, parseJson } from '@malm/contracts';
import { readFile } from 'node:fs/promises';
import { type AnalysisEvidence, type AnalysisFact, type SavedAnalysis } from '@malm/eval-contracts';
import { resolveEvidencePath } from '../../../evidence/utils/read-evidence-file.ts';
import { createDiagnosticRedactor } from '../../../evidence/utils/diagnostic-redactor.ts';
import { analysisHash } from '../settings.ts';
import {
  analysisPacketSchema,
  analysisBundleSchema,
  analysisTraceSchema,
  type AnalysisObservation,
} from '../input/packet.schema.ts';
import { buildAnalysisFacts } from '../input/facts.ts';
import { archiveAnalysisPacket } from '../input/archive.ts';
import { measureAnalysis } from '../input/measurements.ts';
import { redactAnalysisSource, redactAnalysisTrace } from '../redaction.ts';

type Redact = ReturnType<typeof createDiagnosticRedactor>;
type Source = ReturnType<typeof redactAnalysisSource>;
type Trial = Source['trials'][number];
type EvidenceKind = 'check' | 'review' | 'feedback' | 'trace' | 'result';
type Add = (kind: EvidenceKind, locator: string, value: string) => void;

interface State {
  redact: Redact;
  evidence: AnalysisEvidence[];
  observations: AnalysisObservation[];
  sources: NonNullable<SavedAnalysis['sources']>;
  artifacts: Source[];
  omissions: string[];
  facts: AnalysisFact[];
  criteria: { trial_id: string; requirements: never[]; expectations: never[] }[];
}

interface Scope {
  state: State;
  directory: string;
  source: Source;
  evaluationId: string;
}

const supportOf = (kind: EvidenceKind) =>
  kind === 'trace'
    ? ('interaction' as const)
    : kind === 'feedback'
      ? ('agent_reported' as const)
      : ('recorded_result' as const);

const evidenceAdder =
  (state: State, trialId: string): Add =>
  (kind, locator, value) => {
    const full = state.redact(value);
    const support = supportOf(kind);
    for (let offset = 0; offset < Math.max(1, full.length); offset += 3800) {
      state.evidence.push({
        id: `${support}-${String(state.evidence.length + 1)}`,
        trial_id: trialId,
        grade_id: null,
        kind,
        locator: full.length > 3800 ? `${locator}/chars/${String(offset)}` : locator,
        support,
        source_sha256: analysisHash(full),
        excerpt: full.slice(offset, offset + 3800).toWellFormed(),
        truncated: full.length > 3800,
      });
    }
  };

const recordTrialEvidence = (add: Add, trial: Trial) => {
  add(
    'result',
    'recorded-outcome',
    JSON.stringify({
      result: trial.result,
      execution_status: trial.execution_status,
      grade_status: trial.grade_status,
      review_attribution: [...new Set(trial.reviews.map((review) => review.attribution))],
      note: 'Original exported score, not proof of an interface defect or an independent review.',
    }),
  );
  for (const item of trial.findings) {
    add('check', item.requirement_id, JSON.stringify(item));
  }
  for (const item of trial.reviews) {
    add(
      item.attribution === 'agent_self_review' ? 'feedback' : 'review',
      item.expectation_id,
      JSON.stringify(item),
    );
  }
  for (const kind of ['friction', 'helpful'] as const) {
    trial.feedback?.[kind].forEach((item, number) => {
      add('feedback', `${kind}/${String(number)}`, JSON.stringify(item));
    });
  }
};

const traceMatches = (
  scope: Scope,
  trial: Trial,
  trace: NonNullable<AnalysisObservation['trace']>,
) =>
  trace.execution_id === scope.source.execution_id &&
  trace.trial_id === trial.trial_id &&
  trace.attempt === trial.attempt &&
  trace.scenario_id === trial.scenario_id &&
  trace.evaluation_id === scope.evaluationId;

const readTrace = async (scope: Scope, trial: Trial, trialId: string) => {
  if (trial.trace.status !== 'available') {
    return null;
  }
  const { state, directory } = scope;
  let trace: AnalysisObservation['trace'] = null;
  try {
    trace = redactAnalysisTrace(
      analysisTraceSchema.parse(
        parseJson(await readFile(await resolveEvidencePath(directory, trial.trace.path), 'utf8')),
      ),
      state.redact,
    );
  } catch {
    state.omissions.push(`${trialId}: declared trace is missing, unsafe or invalid.`);
  }
  if (trace && !traceMatches(scope, trial, trace)) {
    throw new EvaluationError(resultsErrors.traceIdentityMismatch());
  }
  return trace;
};

const durationSeconds = (trial: Trial) => {
  const duration =
    trial.started_at && trial.finished_at
      ? (Date.parse(trial.finished_at) - Date.parse(trial.started_at)) / 1000
      : null;
  return duration !== null && duration >= 0 && Number.isFinite(duration) ? duration : null;
};

const prepareTrial = async (scope: Scope, trial: Trial) => {
  const { state, source } = scope;
  const trialId = `trial-${analysisHash(`${source.execution_id}/${trial.trial_id}/${String(trial.attempt)}`).slice(0, 32)}`;
  const add = evidenceAdder(state, trialId);
  recordTrialEvidence(add, trial);
  const trace = await readTrace(scope, trial, trialId);
  if (!trace || trace.truncated) {
    state.omissions.push(
      `${trialId}: trace coverage is ${trace ? 'partial' : 'unavailable'}; absence claims are unsupported.`,
    );
  }
  for (const step of trace?.steps ?? []) {
    add('trace', `step/${String(step.step_id)}`, JSON.stringify(step));
  }
  state.observations.push({
    trial_id: trialId,
    source_trial_id: trial.trial_id,
    source_attempt: trial.attempt,
    scenario_id: trial.scenario_id,
    result: trial.result,
    execution_id: source.execution_id,
    run_label: `${source.candidate.name} / ${source.interface} / ${source.execution_id}`,
    duration_seconds: durationSeconds(trial),
    trace,
    evidence_ids: state.evidence
      .filter((item) => item.trial_id === trialId && item.kind === 'trace')
      .map((item) => item.id),
  });
  state.criteria.push({ trial_id: trialId, requirements: [], expectations: [] });
  return {
    trial_id: trialId,
    execution_id: source.execution_id,
    scenario_id: trial.scenario_id,
    result: trial.result,
  };
};

const supportedVersions = new Set(['0.2.0', '0.3.0', '0.4.0']);

const readBundle = async (directory: string, redact: Redact) => {
  const bytes = await readFile(await resolveEvidencePath(directory, 'results.json'), 'utf8');
  const raw = parseJson(bytes);
  if (
    !isJsonObject(raw) ||
    typeof raw['schema_version'] !== 'string' ||
    !supportedVersions.has(raw['schema_version'])
  ) {
    throw new EvaluationError(resultsErrors.resultSchemaUnsupported());
  }
  const artifact = analysisBundleSchema.parse(raw);
  return {
    bytes,
    originalVersion: raw['schema_version'],
    artifact,
    source: redactAnalysisSource(artifact.execution, redact),
  };
};

const describeSource = (
  state: State,
  bundle: Awaited<ReturnType<typeof readBundle>>,
): NonNullable<SavedAnalysis['sources']>[number] => {
  const { source, artifact, bytes, originalVersion } = bundle;
  const attributions = [
    ...new Set(source.trials.flatMap((trial) => trial.reviews.map((review) => review.attribution))),
  ].join(', ');
  return {
    execution_id: source.execution_id,
    evaluation_id: artifact.evaluation_id,
    interface: source.interface,
    candidate: `${source.candidate.name} ${source.candidate.version ?? ''}`.trim(),
    source_sha256: analysisHash(
      JSON.stringify({
        manifest_sha256: analysisHash(bytes),
        traces: state.observations
          .filter((item) => item.execution_id === source.execution_id)
          .map((item) => ({
            trial_id: item.source_trial_id,
            trace_sha256: analysisHash(JSON.stringify(item.trace)),
          })),
      }),
    ),
    grading_policy: `Original scores from export ${originalVersion}; review attribution: ${attributions || 'no reviews'}. Scores were not regraded; policies may differ.`,
  };
};

const prepareDirectory = async (state: State, directory: string, index: number) => {
  const bundle = await readBundle(directory, state.redact);
  const { source, artifact } = bundle;
  if (state.sources.some((entry) => entry.execution_id === source.execution_id)) {
    throw new EvaluationError(resultsErrors.sourceSelectedTwice());
  }
  state.artifacts.push(source);
  state.omissions.push(
    `${source.execution_id}: exported bundle does not contain the original authored requirements; use saved checks and reviews without inventing criteria.`,
  );
  const scope: Scope = { state, directory, source, evaluationId: artifact.evaluation_id };
  const trials = [];
  for (const trial of source.trials) {
    trials.push(await prepareTrial(scope, trial));
  }
  state.sources.push(describeSource(state, bundle));
  state.facts.push(
    ...buildAnalysisFacts(trials).map((fact) => ({
      ...fact,
      id: `execution-${String(index)}-${fact.id}`,
      label: `${source.candidate.name} / ${source.interface}: ${fact.label}`,
    })),
  );
};

/** Read immutable exports, retaining their original scores and grading provenance. */
export const prepareBundleAnalysis = async (directories: string[], secrets: string[] = []) => {
  if (!directories.length) {
    throw new EvaluationError(resultsErrors.bundleRequired());
  }
  const redact = createDiagnosticRedactor(secrets, 'structured');
  const state: State = {
    redact,
    evidence: [],
    observations: [],
    sources: [],
    artifacts: [],
    omissions: [],
    facts: [],
    criteria: [],
  };
  for (const [index, directory] of directories.entries()) {
    await prepareDirectory(state, directory, index);
  }
  const first = state.artifacts[0];
  if (!first) {
    throw new InvariantError('No bundle source was prepared.');
  }
  const { sources, observations } = state;
  const packet = analysisPacketSchema.parse({
    evaluation_id: 'saved-bundle-analysis',
    execution_id: first.execution_id,
    source_sha256: analysisHash(JSON.stringify({ sources, observations })),
    trial_ids: observations.map((item) => item.trial_id),
    source: first,
    criteria: state.criteria,
    facts: state.facts,
    evidence: state.evidence,
    observations,
    sources,
    measurements: measureAnalysis(observations),
    omissions: state.omissions,
  });
  const archive = archiveAnalysisPacket(packet);
  const sourceFile = archive.files.find((file) => file.path === 'sources/results.json');
  if (!sourceFile) {
    throw new EvaluationError(resultsErrors.sourceArchiveMissing());
  }
  sourceFile.text = JSON.stringify(state.artifacts);
  archive.bytes =
    Buffer.byteLength(archive.text) +
    archive.files.reduce((total, file) => total + Buffer.byteLength(file.text), 0);
  if (archive.bytes > 128 * 1024 * 1024) {
    throw new EvaluationError(resultsErrors.frozenArchiveOversized());
  }
  return { packet, ...archive, redact };
};
