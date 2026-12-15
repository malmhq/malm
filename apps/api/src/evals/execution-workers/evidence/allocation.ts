import type { z } from 'zod';
import { ApiError } from '@malm/contracts';
import type { workerCaptureManifestSchema } from '@malm/eval-contracts';
import type { workerExecutionRowSchema } from '../worker.schema.ts';

export const capturePrefix = (
  row: Pick<z.infer<typeof workerExecutionRowSchema>, 'org_id' | 'evaluation_id' | 'id'>,
) => `orgs/${row.org_id}/evaluations/${row.evaluation_id}/executions/${row.id}`;
type SelectedTrials = z.infer<typeof workerExecutionRowSchema>['selected_trials'];

const isGradeFile = (path: string) => /^(?:grades|judgments)\/[^/]+\//u.test(path);
const isExecutionFile = (path: string) =>
  /^(?:execution\.json$|execution\/|evidence\/|results\/|runtime\.json$)/u.test(path);

const fileOutsideSelection = (path: string, selected: SelectedTrials) => {
  const match = /^trials\/([^/]+)\/attempts\/([1-9][0-9]*)\//u.exec(path);
  if (match) {
    return !selected.some(
      (trial) => trial.trial_id === match[1] && String(trial.attempt) === match[2],
    );
  }
  if (isGradeFile(path)) {
    return !selected.some((trial) => path.split('/')[1] === trial.trial_id);
  }
  return !isExecutionFile(path);
};

export const validateNativeFileScope = (
  manifest: Pick<z.infer<typeof workerCaptureManifestSchema>, 'files'>,
  selected: SelectedTrials,
) => {
  for (const file of manifest.files) {
    if (fileOutsideSelection(file.path, selected)) {
      throw new ApiError(
        409,
        'TRIAL_CHECKPOINT_SCOPE_INVALID',
        'Checkpoint file is outside selected work.',
      );
    }
  }
};
