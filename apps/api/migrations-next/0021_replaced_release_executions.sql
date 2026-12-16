-- An unfinished execution stays pinned to the sealed release that prepared it, through every requeue.
-- A new controller image finds the executions an upgrade stranded by that pin, not by who holds their attempts.
-- Its action says whether work is left, not its status: a single trial's status is final before its report
-- exists, and a published report may leave it 'unknown'. Without a selection manifest no report follows.
CREATE FUNCTION malm.pending_controller_replaced_executions(wanted_controller uuid, current_artifact text, after_execution uuid, wanted_limit integer)
RETURNS TABLE(org_id uuid, execution_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT e.org_id,e.id FROM malm.execution_states s JOIN malm.executions e ON e.org_id=s.org_id AND e.id=s.execution_id WHERE s.action->'scope'->>'request_id'=e.current_request_id::text AND s.action->'scope'->>'controller_id'=wanted_controller::text AND s.action->>'artifact_sha256'<>current_artifact AND NOT (s.action->>'phase'='report' AND (s.action->>'state'='finished' OR (s.action->>'state'='unknown' AND e.status IN ('completed','failed','cancelled')))) AND (e.status NOT IN ('completed','failed','cancelled') OR jsonb_typeof(e.selection->'manifest')='object') AND (after_execution IS NULL OR e.id>after_execution) ORDER BY e.id LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;--> statement-breakpoint
ALTER FUNCTION malm.pending_controller_replaced_executions(uuid, text, uuid, integer) OWNER TO malm_discovery;--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.pending_controller_replaced_executions(uuid, text, uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.pending_controller_replaced_executions(uuid, text, uuid, integer) TO malm_controller;
