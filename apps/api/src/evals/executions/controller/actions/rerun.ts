import type { Transaction } from '../../../../database/connection.ts';
import { ApiError } from '@malm/contracts';
import { recordAdmittedExecution } from '../../records.ts';
import { acceptControllerAction } from '../../saved/accept.ts';
import { savedAdmissionOutcomeSchema } from '../../saved/saved.schema.ts';
import type { SavedActionInput } from './admission.ts';

/** Admit the selected rerun and allocate only its explicit new attempts. */
export const admitControllerRerun = async (client: Transaction, input: SavedActionInput) => {
  const outcome = savedAdmissionOutcomeSchema.parse({
    outcome: await acceptControllerAction(client, { action: 'rerun', ...input }),
  }).outcome;
  if (outcome === 'retired') {
    throw new ApiError({
      status: 409,
      code: 'EXECUTION_REQUEST_RETIRED',
      message: 'This request is historical. Read its retained evidence.',
    });
  }
  return recordAdmittedExecution(client, {
    org_id: input.org,
    evaluation_id: input.evaluation,
    execution_id: input.execution,
  });
};
