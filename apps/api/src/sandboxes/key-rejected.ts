import { sql } from 'drizzle-orm';
import { sandboxProviderKeyRejectedCause } from '@malm/eval-contracts';
import type { Database, Transaction } from '../database/connection.ts';

/**
 * Whether the newest run since the key and the choice were saved failed because the provider
 * rejected the key. A run that got a sandbox proves the key works; one still waiting, or
 * cancelled without a sandbox, says nothing.
 * shortcut: a retry of a run started before the save is not seen; date attempts if that matters.
 */
export const keyRejected = async (db: Transaction | Database, orgId: string) => {
  const code = sandboxProviderKeyRejectedCause.code;
  const { rows } = await db.execute(sql`
    WITH saved AS (
      SELECT GREATEST(selected.updated_at, secret.updated_at) AS saved_at
      FROM malm.sandbox_selections selected
      JOIN malm.secrets secret ON secret.org_id = selected.org_id AND secret.id = selected.secret_id
      WHERE selected.org_id = ${orgId}::uuid
    ), runs AS (
      SELECT run.created_at, run.status,
        EXISTS (SELECT 1 FROM malm.attempts a
          WHERE a.org_id = run.org_id AND a.execution_id = run.id AND a.sandbox IS NOT NULL) AS sandboxed,
        EXISTS (SELECT 1 FROM malm.attempts a
          WHERE a.org_id = run.org_id AND a.execution_id = run.id
            AND a.failure->'cause'->>'code' = ${code})
        OR EXISTS (SELECT 1 FROM malm.execution_states state
          WHERE state.org_id = run.org_id AND state.execution_id = run.id
            AND state.action->'failure_cause'->>'code' = ${code}) AS refused
      FROM malm.executions run, saved
      WHERE run.org_id = ${orgId}::uuid AND run.created_at > saved.saved_at
    )
    SELECT refused AND NOT sandboxed AS rejected FROM runs
    WHERE sandboxed OR status IN ('completed', 'failed')
    ORDER BY created_at DESC LIMIT 1`);
  return rows[0]?.['rejected'] === true;
};
