import type { AnalysisFact, EvaluationTakeaway } from '@malm/eval-contracts';
import { summarizeScenarioResults } from '../../../grading/shared/summarize-scenario-results.ts';
import type { AnalysisTrial } from './packet.schema.ts';

/** Derive scoped metrics from one selected result per scheduled trial. */
export const buildAnalysisFacts = (trials: AnalysisTrial[]): AnalysisFact[] => {
  const scopes = [
    { label: 'All trials', trials },
    ...[...new Set(trials.map((trial) => trial.scenario_id))].sort().map((scenario) => ({
      label: scenario,
      trials: trials.filter((trial) => trial.scenario_id === scenario),
    })),
  ];
  return scopes.flatMap((scope, index) => {
    if (!scope.trials.length) {
      return [];
    }
    const summary = summarizeScenarioResults(scope.trials);
    return (['passed', 'failed', 'ungradable', 'error', 'not_graded'] as const).map((outcome) => {
      const count = outcome === 'error' ? summary.errors : summary[outcome];
      const label = outcome === 'error' ? 'execution errors' : outcome.replaceAll('_', ' ');
      return {
        id: `fact-${String(index)}-${outcome}`,
        outcome,
        count,
        total: summary.total,
        graded: summary.graded,
        trial_ids: scope.trials.map((trial) => trial.trial_id).sort(),
        label: `${scope.label}: ${String(count)} of ${String(summary.total)} trials ${label}; ${String(summary.graded)} graded.`,
      };
    });
  });
};

const describeSummary = (
  summary: ReturnType<typeof summarizeScenarioResults>,
): Pick<EvaluationTakeaway, 'text' | 'outcome'> => {
  const { total, graded, failed } = summary;
  if (total === 0) {
    return { text: 'No trials recorded.', outcome: 'incomplete' };
  }
  if (graded !== total) {
    return {
      text: `${String(graded)} of ${String(total)} trials graded; ${String(total - graded)} unresolved.`,
      outcome: 'incomplete',
    };
  }
  return failed
    ? { text: `${String(failed)} of ${String(graded)} graded trials failed.`, outcome: 'failed' }
    : { text: `All ${String(graded)} graded trials passed.`, outcome: 'passed' };
};

/** A useful summary remains available without running an analyst. */
export const buildAnalysisTakeaway = (trials: AnalysisTrial[]): EvaluationTakeaway => ({
  ...describeSummary(summarizeScenarioResults(trials)),
  trial_ids: trials.map((trial) => trial.trial_id).sort(),
});
