import { dirname, join } from 'node:path';
import { harborTrajectorySchema } from '../../../../evidence/harbor/schemas/trajectory.schema.ts';
import { readDebrief } from '../../../../evidence/debrief/read-debrief.ts';
import { parseJson } from '@malm/contracts';
import type { ResultsTrial, TrialRecord, TrialSource } from './types.ts';

/** The agent's own debrief, when the attempt retained a readable one. */
export const readAgentFeedback = async (
  source: TrialSource,
  trial: TrialRecord,
): Promise<ResultsTrial['feedback']> => {
  const debriefPath = join(
    dirname(source.attempt.record),
    'evidence/harbor',
    trial.trial_id + '__a' + String(trial.attempt),
    'steps/debrief/agent/trajectory.json',
  );
  if (!source.inventory.some((file) => file.path === debriefPath)) {
    return null;
  }
  const parsed = harborTrajectorySchema.safeParse(
    parseJson((await source.read(debriefPath)).toString('utf8')),
  );
  if (!parsed.success) {
    return null;
  }
  const debrief = readDebrief({ status: 'available', path: debriefPath, data: parsed.data });
  if (debrief.status !== 'available' || !debrief.data.interface_usage) {
    return null;
  }
  return {
    attribution: 'agent_reported',
    interface_usage: debrief.data.interface_usage,
    friction: debrief.data.friction,
    helpful: debrief.data.helpful,
  };
};
