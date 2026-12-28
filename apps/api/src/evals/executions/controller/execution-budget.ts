import { sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../../database/connection.ts';
import type { ControllerScope } from '@malm/eval-contracts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { controllerCapacitySchema } from './ownership.schema.ts';
import { claimTrialAttempt, savingBound, slotsHeld } from './ownership.ts';

/** Review `t` may still hold a sandbox; once its reviewer exits it is only publishing. */
const reviewing = sql`(t.automatic_action->'saved'->>'active')='true'`;

/** An execution's trials and automatic reviews share its `settings.concurrency`. */
export const executionBudgetFull = async (
  client: Transaction,
  { org_id, execution_id }: { org_id: string; execution_id: string },
) => {
  const capacity = controllerCapacitySchema.parse(
    (
      await client.execute(sql`SELECT
      (r.resources->>'concurrency')::numeric AS execution_capacity,
      ${slotsHeld}
      + (SELECT count(*) FILTER (WHERE ${reviewing}) + GREATEST(count(*) FILTER (WHERE NOT ${reviewing}) - ${savingBound}, 0)
        FROM malm.trial_actions t WHERE t.org_id=e.org_id AND t.execution_id=e.id AND t.automatic_action IS NOT NULL AND t.state IN ('queued','requested','unknown')) AS execution_held
      FROM malm.executions e JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id WHERE e.org_id=${org_id}::uuid AND e.id=${execution_id}::uuid`)
    ).rows[0],
  );
  return capacity.execution_held >= capacity.execution_capacity;
};

/** Claim a queued trial only while its execution has a free slot; reviews hold slots too. */
export const claimTrialWithinBudget = async (pool: Database, claim: ControllerScope) => {
  const full = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, claim.org_id);
    return executionBudgetFull(client, claim);
  });
  return full ? null : claimTrialAttempt(pool, claim);
};
