import { prepareReviewEvidence, prepareTrialReviewEvidence } from '../prepare-review-evidence.ts';
import type { HostRequest } from './host-request.schema.ts';

export const captureTaskSnapshot = async ({
  selection,
  secrets,
  redact,
  signal,
  event,
  trialId,
}: {
  selection: Parameters<typeof prepareReviewEvidence>[0]['selection'];
  secrets: string[];
  redact: (value: string) => string;
  signal: AbortSignal;
  event: Extract<HostRequest, { event: 'task_evidence_ready' }>;
  trialId: string;
}) => {
  const prepared =
    event.outcome === 'cancelled'
      ? []
      : await prepareReviewEvidence({
          selection,
          secrets,
          redact,
          signal,
          taskExecutionId: event.harbor_trial_id,
        });
  const snapshot =
    prepared[0]?.snapshot ??
    (
      await prepareTrialReviewEvidence({
        runDirectory: selection.directory,
        trialId,
        secrets,
        taskExecutionId: event.harbor_trial_id,
      })
    ).snapshot;
  return { prepared, snapshot };
};
