import { sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../../../database/connection.ts';
import { ApiError, sameJson } from '@malm/contracts';
import { controllerActionClaimSchema } from '@malm/eval-contracts';
import type { controllerExecutionActionSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { controllerActionWorkRowSchema } from './actions.schema.ts';
import { scopeControllerConnections } from '../credential-gates.ts';
import {
  controllerPreparationCredentialsLive,
  type ControllerPreparationCredentialPolicy,
} from '../credential-gates.ts';

type Scope = z.infer<typeof controllerActionClaimSchema>;
type Action = z.infer<typeof controllerExecutionActionSchema>;
type WorkRow = z.infer<typeof controllerActionWorkRowSchema>;
export const staleControllerAction = () =>
  new ApiError(409, 'EXECUTION_ACTION_STALE', 'Execution action ownership changed.');

export const lockControllerActionWork = async (
  client: Transaction,
  scope: Scope,
  trial?: string,
) => {
  await client.execute(sql`SELECT id FROM malm.organizations WHERE id=${scope.org_id} FOR SHARE`);
  // Lock first so the read below takes a fresh snapshot: a waiter on `FOR UPDATE OF e` would
  // otherwise re-check only the execution row and keep the stale action state it joined.
  await client.execute(
    sql`SELECT id FROM malm.executions WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid FOR UPDATE`,
  );
  const result = await client.execute(
    sql`SELECT e.org_id,e.evaluation_id,e.id AS execution_id,e.config AS config,e.review_agents,e.plan AS plan,e.inputs AS input_manifest,r.request AS work_request,e.selection->'manifest' AS selection_manifest,e.materialized_count,e.is_materialized AS materialization_complete,r.resources AS resources,s.action AS controller_action,(SELECT jsonb_build_object('trial_id',t.trial_id,'action',t.automatic_action) FROM malm.trial_actions t WHERE t.org_id=e.org_id AND t.execution_id=e.id AND t.automatic_action IS NOT NULL AND (${trial ?? null}::text IS NULL OR t.trial_id=${trial ?? null}) ORDER BY t.created_at,t.trial_id LIMIT 1) AS automatic_review_owner,s.preparation,s.prepared_image,e.status,COALESCE(s.reserved_bytes,0) AS output_reserved_bytes,COALESCE(s.reserved_operations,0) AS output_reserved_operations,e.cancel_requested_at IS NOT NULL AS cancelled,o.status='active' AS organization_live FROM malm.executions e JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id JOIN malm.organizations o ON o.id=e.org_id LEFT JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id WHERE e.org_id=${scope.org_id}::uuid AND e.evaluation_id=${scope.evaluation_id}::uuid AND e.id=${scope.execution_id}::uuid AND e.current_request_id=${scope.request_id}::uuid AND (r.request->>'action_revision')::int=${scope.action_revision} FOR UPDATE OF e`,
  );
  if (!result.rows.length) {
    throw staleControllerAction();
  }
  const row = controllerActionWorkRowSchema.parse(result.rows[0]);
  // A new current request starts clean: the previous request's action is historical and
  // must not block or be recovered for this one. The controller owns this column, so it
  // clears it here instead of making the API role write controller state.
  if (row.controller_action && row.controller_action.scope.request_id !== scope.request_id) {
    await client.execute(
      sql`UPDATE malm.execution_states SET action=NULL,updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND action->'scope'->>'request_id'<>${scope.request_id}`,
    );
    row.controller_action = null;
  }
  return row;
};

/** A held action may act only while its organization is live and it is not cancelled. */
export const controllerActionEligible = (row: WorkRow, action: Action) =>
  row.organization_live && !row.cancelled && action.state !== 'unknown';

export const withControllerAction = <T>(
  pool: Database,
  value: Scope,
  work: (client: Transaction, row: WorkRow, action: Action) => Promise<T>,
) => {
  const scope = controllerActionClaimSchema.parse(value);
  return pool.transaction(async (client) => {
    await scopeControllerConnections(client, scope.org_id);
    const row = await lockControllerActionWork(client, scope);
    const action = row.controller_action;
    if (!action || !sameJson(action.scope, scope)) {
      throw staleControllerAction();
    }
    return work(client, row, action);
  });
};

export const pendingControllerPreparations = async (pool: Database, controllerId: string) => {
  const candidates = await pool.execute(
    sql`SELECT * FROM malm.pending_controller_preparations(32)`,
  );
  const rows = await Promise.all(
    candidates.rows.map(async (candidate) => {
      const orgId = String(candidate['org_id']);
      const executionId = String(candidate['execution_id']);
      return pool.transaction(async (client) => {
        await scopeControllerConnections(client, orgId);
        return client.execute(sql`SELECT e.org_id,e.evaluation_id,e.id AS execution_id,r.id AS request_id,
        ${controllerId}::uuid AS controller_id,(r.request->>'action_revision')::int AS action_revision
        FROM malm.executions e JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
        JOIN malm.organizations o ON o.id=e.org_id LEFT JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id
        WHERE e.org_id=${orgId}::uuid AND e.id=${executionId}::uuid AND s.preparation IS NULL
          AND (s.action IS NULL OR s.action->'scope'->>'request_id'<>r.id::text)
          AND r.kind='submit' AND e.status IN ('queued','preparing') AND e.cancel_requested_at IS NULL AND o.status='active'`);
      });
    }),
  );
  return controllerActionClaimSchema.array().parse(rows.flatMap((result) => result.rows));
};

export const readControllerActionWork = (pool: Database, scope: Scope) =>
  withControllerAction(pool, scope, (_client, row, action) =>
    Promise.resolve({
      ...row,
      controller_action: action,
      eligible: controllerActionEligible(row, action),
    }),
  );

export const checkControllerAction = (
  pool: Database,
  scope: Scope,
  credentialPolicy: readonly ControllerPreparationCredentialPolicy[] = [],
) =>
  withControllerAction(pool, scope, async (client, row, action) => {
    if (
      !controllerActionEligible(row, action) ||
      (action.phase === 'preparation' &&
        !(await controllerPreparationCredentialsLive(client, scope.org_id, {
          config: row.config,
          policy: credentialPolicy,
        })))
    ) {
      return false;
    }
    return true;
  });
