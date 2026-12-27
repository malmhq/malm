import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import {
  analysisMeasurementSchema,
  median,
  type analysisPatternSchema,
  type AnalystOutput,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { AnalysisObservation } from './packet.schema.ts';

type Pattern = z.infer<typeof analysisPatternSchema>;
type Measurement = z.infer<typeof analysisMeasurementSchema>;
type Step = NonNullable<AnalysisObservation['trace']>['steps'][number];
type ToolCall = Step['tool_calls'][number];

const coverage = (trials: AnalysisObservation[]) => {
  const complete = trials.filter((entry) => entry.trace && !entry.trace.truncated).length;
  const partial = trials.filter((entry) => entry.trace?.truncated).length;
  return { complete, partial, missing: trials.length - complete - partial };
};

const medianMeasurements = (
  trials: AnalysisObservation[],
  shared: object,
  executionIndex: number,
): object[] => {
  const calls = trials
    .filter((entry) => entry.trace)
    .map(
      (entry) => entry.trace?.steps.reduce((total, step) => total + step.tool_calls.length, 0) ?? 0,
    );
  const durations = trials.flatMap((entry) =>
    entry.duration_seconds === null ? [] : [entry.duration_seconds],
  );
  const rows: [string, number[], string][] = [
    ['tool_calls', calls, 'Median recorded tool calls'],
    ['duration_seconds', durations, 'Median recorded trial duration (seconds)'],
  ];
  return rows.map(([kind, values, label]) => ({
    ...shared,
    id: `measurement-${String(executionIndex)}-${kind}`,
    kind,
    label,
    value: median(values),
    sample_size: values.length,
  }));
};

const scenarioMeasurements = (trials: AnalysisObservation[], executionIndex: number) => {
  const scenarios = [...Map.groupBy(trials, (entry) => entry.scenario_id)];
  if (scenarios.length <= 1) {
    return [];
  }
  return scenarios.flatMap(([scenarioId, scenarioTrials], scenarioIndex) =>
    measureAnalysis(scenarioTrials).map((item) => ({
      ...item,
      id: `measurement-${String(executionIndex)}-scenario-${String(scenarioIndex)}-${item.kind}`,
      scenario_id: scenarioId,
      run_label: `${item.run_label} / ${scenarioId}`,
    })),
  );
};

const outputMentions = (outputs: { content?: { value: string } | null }[], match: string) =>
  outputs.some((output) => output.content?.value.includes(match));

const callMatches = (call: ToolCall, pattern: Pattern) => {
  if (pattern.field === 'tool_name') {
    return call.name === pattern.match;
  }
  if (pattern.field === 'tool_input') {
    return call.input.value.includes(pattern.match);
  }
  return outputMentions(call.outputs, pattern.match);
};

const stepMatches = (step: Step, pattern: Pattern) =>
  step.tool_calls.some((call) => callMatches(call, pattern)) ||
  (pattern.field === 'tool_output' && outputMentions(step.outputs, pattern.match));

const patternLabels = {
  tool_name: 'Tool calls named',
  tool_input: 'Tool inputs containing',
  tool_output: 'Tool outputs containing',
} as const;

interface Base {
  shared: { execution_id: string };
  executionIndex: number;
}

const patternMeasurement = (
  pattern: Pattern,
  trials: AnalysisObservation[],
  { shared, executionIndex }: Base,
): object | null => {
  if (!trials.length) {
    return null;
  }
  const scoped = coverage(trials);
  const matched = trials.filter((entry) =>
    entry.trace?.steps.some((step) => stepMatches(step, pattern)),
  );
  return {
    ...shared,
    id: `${pattern.id}-execution-${String(executionIndex)}`,
    pattern_id: pattern.id,
    kind: 'pattern',
    label: `${patternLabels[pattern.field]} ${JSON.stringify(pattern.match)}${pattern.scenario_ids ? ` (scenarios: ${pattern.scenario_ids.join(', ')})` : ''}`,
    value: matched.length,
    sample_size: scoped.complete + scoped.partial,
    total_trials: trials.length,
    complete_trials: scoped.complete,
    partial_trials: scoped.partial,
    missing_trials: scoped.missing,
    matched_trial_ids: matched.map((entry) => entry.source_trial_id),
  };
};

const patternMeasurements = (patterns: Pattern[], trials: AnalysisObservation[], base: Base) =>
  patterns
    .filter(
      (pattern) =>
        !pattern.execution_ids || pattern.execution_ids.includes(base.shared.execution_id),
    )
    .map((pattern) =>
      patternMeasurement(
        pattern,
        trials.filter(
          (entry) => !pattern.scenario_ids || pattern.scenario_ids.includes(entry.scenario_id),
        ),
        base,
      ),
    )
    .filter((item) => item !== null);

/** Exact recorded events and literal mentions are different measurements, never model-supplied counts. */
export const measureAnalysis = (
  observations: AnalysisObservation[],
  patterns: Pattern[] = [],
): Measurement[] => {
  const measurements: object[] = [];
  for (const [executionIndex, [executionId, trials]] of [
    ...Map.groupBy(observations, (entry) => entry.execution_id),
  ].entries()) {
    const counts = coverage(trials);
    const shared = {
      execution_id: executionId,
      run_label: trials[0]?.run_label ?? executionId,
      total_trials: trials.length,
      complete_trials: counts.complete,
      partial_trials: counts.partial,
      missing_trials: counts.missing,
      matched_trial_ids: [],
    };
    measurements.push(
      ...medianMeasurements(trials, shared, executionIndex),
      ...scenarioMeasurements(trials, executionIndex),
      ...patternMeasurements(patterns, trials, { shared, executionIndex }),
    );
  }
  return measurements.map((item) => analysisMeasurementSchema.parse(item));
};

const hasKnownScope = (pattern: Pattern, observations: AnalysisObservation[]) =>
  (pattern.execution_ids ?? []).every((id) =>
    observations.some((entry) => entry.execution_id === id),
  ) &&
  (pattern.scenario_ids ?? []).every((id) =>
    observations.some((entry) => entry.scenario_id === id),
  );

type Finding = AnalystOutput['findings'][number];

const unlinked = 'A link to a measurement or pattern that does not exist was removed.';

const linkCount = (finding: Finding) =>
  [...(finding.pattern_ids ?? []), ...(finding.measurement_ids ?? [])].length;

const withKnownReferences = (
  finding: Finding,
  patterns: Pattern[],
  measurements: Measurement[],
): Finding => {
  const known = (ids: string[], items: { id: string }[]) =>
    ids.filter((id) => items.some((item) => item.id === id));
  const kept = {
    ...finding,
    ...(finding.pattern_ids ? { pattern_ids: known(finding.pattern_ids, patterns) } : {}),
    ...(finding.measurement_ids
      ? { measurement_ids: known(finding.measurement_ids, measurements) }
      : {}),
  };
  return linkCount(kept) === linkCount(finding)
    ? finding
    : { ...kept, limitations: [...finding.limitations, unlinked] };
};

/**
 * A pattern or link the recorded interactions cannot back is removed, never published. The
 * analyst writes these IDs freely, so one wrong ID must not cost the other findings.
 */
export const validateMeasurementReferences = (
  output: AnalystOutput,
  observations: AnalysisObservation[],
) => {
  const patterns = output.patterns ?? [];
  if (new Set(patterns.map((item) => item.id)).size !== patterns.length) {
    throw new EvaluationError(resultsErrors.patternIdDuplicate());
  }
  const scoped = patterns.filter((pattern) => hasKnownScope(pattern, observations));
  const candidates = measureAnalysis(observations, scoped);
  const matched = scoped.filter((pattern) =>
    candidates.some((item) => item.pattern_id === pattern.id && (item.value ?? 0) > 0),
  );
  const measurements = candidates.filter(
    (item) => !item.pattern_id || matched.some((pattern) => pattern.id === item.pattern_id),
  );
  return {
    output: {
      ...output,
      findings: output.findings.map((finding) =>
        withKnownReferences(finding, matched, measurements),
      ),
      ...(output.patterns ? { patterns: matched } : {}),
    },
    measurements,
  };
};
