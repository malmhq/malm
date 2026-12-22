import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import { passRate } from '@malm/eval-contracts';
import type { ScenarioResult } from './scenario-result.ts';

/** Each scheduled scenario × agent × repetition has equal weight. */
export const summarizeScenarioResults = (
  trials: Array<{ execution_id: string; trial_id: string; result: ScenarioResult }>,
) => {
  const identities = new Set<string>();
  const counts = {
    passed: 0,
    failed: 0,
    ungradable: 0,
    errors: 0,
    not_graded: 0,
    total: trials.length,
  };
  for (const trial of trials) {
    const identity = JSON.stringify([trial.execution_id, trial.trial_id]);
    if (identities.has(identity)) {
      throw new EvaluationError(gradingErrors.trialAppearsTwice(trial.trial_id));
    }
    identities.add(identity);
    if (trial.result === 'error') {
      counts.errors += 1;
    } else {
      counts[trial.result] += 1;
    }
  }
  const graded = counts.passed + counts.failed;
  const rate = passRate(counts.passed, counts.total);
  return {
    ...counts,
    graded,
    // No grade, no rate; once anything is graded, every trial counts.
    pass_rate: graded && rate !== null ? rate * 100 : null,
    coverage: counts.total ? (graded / counts.total) * 100 : null,
  };
};
