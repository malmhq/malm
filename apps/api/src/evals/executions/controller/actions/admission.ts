import type { Transaction } from '../../../../database/connection.ts';
import { type Actor } from '@malm/contracts';
import type { SecretCipher } from '../../../../secrets/encryption.ts';
import type { executionGradeRequestSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { recordAdmittedExecution } from '../../records.ts';
import { acceptControllerAction } from '../../saved/accept.ts';
import { savedAdmissionOutcomeSchema } from '../../saved/saved.schema.ts';
import { executionRequestRetired } from '../../execution-errors.ts';

/** The request a saved action admits, scoped to one execution. */
export type SavedActionInput = {
  org: string;
  evaluation: string;
  execution: string;
  body: z.infer<typeof executionGradeRequestSchema>;
  hash: string;
  actor: Actor;
  traceparent?: string | undefined;
  cipher?: SecretCipher | undefined;
};

/** Admit one saved grade, render or review in the caller's transaction. */
export const admitControllerSavedAction = async (
  action: 'grade' | 'render' | 'judge',
  client: Transaction,
  input: SavedActionInput,
) => {
  const outcome = savedAdmissionOutcomeSchema.parse({
    outcome: await acceptControllerAction(client, { action, ...input }),
  }).outcome;
  if (outcome === 'retired') {
    throw executionRequestRetired('Read this historical request instead of replaying it.');
  }
  return recordAdmittedExecution(client, {
    org_id: input.org,
    evaluation_id: input.evaluation,
    execution_id: input.execution,
  });
};
