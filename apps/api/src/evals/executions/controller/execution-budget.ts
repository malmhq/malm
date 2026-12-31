import type { Database, Transaction } from '../../../database/connection.ts';
import type { ControllerScope } from '@malm/eval-contracts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { claimTrialAttempt, readTrialCapacity } from './ownership.ts';

/** Without this check, a full execution would still move in the admission order. */
const trialSlotsFull = async (
  client: Transaction,
  { org_id, execution_id }: { org_id: string; execution_id: string },
) => {
  const capacity = await readTrialCapacity(client, { org_id, execution_id });
  return capacity.execution_held >= capacity.execution_capacity;
};

/** Claim a queued trial only while its execution has a free slot. */
export const claimTrialWithinBudget = async (pool: Database, claim: ControllerScope) => {
  const full = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, claim.org_id);
    return trialSlotsFull(client, claim);
  });
  return full ? null : claimTrialAttempt(pool, claim);
};
