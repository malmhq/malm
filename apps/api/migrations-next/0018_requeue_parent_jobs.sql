-- A job's mark is stale when its controller no longer holds the session advisory lock
-- `malm-controller:<id>`. Parent actions, automatic reviews and analyses follow the same rule as
-- trial attempts: stopped by label, reset in place and run again from the start.
CREATE FUNCTION malm.controller_lock_held(wanted_controller uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT EXISTS (SELECT 1 FROM pg_locks l WHERE l.locktype='advisory' AND l.objsubid=1 AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('malm-controller:' || wanted_controller::text, 0)) $$;--> statement-breakpoint
ALTER FUNCTION malm.controller_lock_held(uuid) OWNER TO malm_discovery;--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.controller_lock_held(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.controller_lock_held(uuid) TO malm_controller;--> statement-breakpoint
DROP FUNCTION malm.pending_controller_action_recoveries(uuid, uuid, integer);--> statement-breakpoint
CREATE FUNCTION malm.pending_controller_stale_actions(wanted_controller uuid, wanted_limit integer)
RETURNS TABLE(org_id uuid, execution_id uuid, trial_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT stale.org_id,stale.execution_id,stale.trial_id FROM (
  SELECT e.org_id,e.id AS execution_id,NULL::text AS trial_id FROM malm.execution_states s JOIN malm.executions e ON e.org_id=s.org_id AND e.id=s.execution_id WHERE s.action IS NOT NULL AND s.action->'scope'->>'request_id'=e.current_request_id::text AND s.action->>'phase'<>'trials' AND s.action->>'state'<>'finished' AND NOT (s.action->>'phase'='report' AND s.action->>'state'='unknown' AND e.status IN ('completed','failed','cancelled')) AND (s.action->'scope'->>'controller_id'=wanted_controller::text OR NOT malm.controller_lock_held((s.action->'scope'->>'controller_id')::uuid))
  UNION ALL
  SELECT t.org_id,t.execution_id,t.trial_id FROM malm.trial_actions t WHERE t.automatic_action IS NOT NULL AND (t.automatic_action->'scope'->>'controller_id'=wanted_controller::text OR NOT malm.controller_lock_held((t.automatic_action->'scope'->>'controller_id')::uuid))
 ) stale ORDER BY stale.org_id,stale.execution_id,stale.trial_id LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;--> statement-breakpoint
ALTER FUNCTION malm.pending_controller_stale_actions(uuid, integer) OWNER TO malm_discovery;--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.pending_controller_stale_actions(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.pending_controller_stale_actions(uuid, integer) TO malm_controller;--> statement-breakpoint
DROP FUNCTION malm.pending_controller_analyses(uuid, integer);--> statement-breakpoint
CREATE FUNCTION malm.pending_controller_analyses(wanted_limit integer)
RETURNS TABLE(org_id uuid, analysis_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT a.org_id,a.id FROM malm.analyses a WHERE a.status='queued' AND a.controller_id IS NULL AND EXISTS (SELECT 1 FROM malm.organizations o WHERE o.id=a.org_id AND o.status='active') ORDER BY a.created_at,a.id LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;--> statement-breakpoint
ALTER FUNCTION malm.pending_controller_analyses(integer) OWNER TO malm_discovery;--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.pending_controller_analyses(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.pending_controller_analyses(integer) TO malm_controller;--> statement-breakpoint
CREATE FUNCTION malm.pending_controller_stale_analyses(wanted_controller uuid, wanted_limit integer)
RETURNS TABLE(org_id uuid, analysis_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT a.org_id,a.id FROM malm.analyses a WHERE a.controller_id IS NOT NULL AND a.released_at IS NULL AND (a.controller_id=wanted_controller OR NOT malm.controller_lock_held(a.controller_id)) ORDER BY a.org_id,a.id LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;--> statement-breakpoint
ALTER FUNCTION malm.pending_controller_stale_analyses(uuid, integer) OWNER TO malm_discovery;--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.pending_controller_stale_analyses(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.pending_controller_stale_analyses(uuid, integer) TO malm_controller;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION malm.pending_controller_reviews(wanted_controller uuid, excluded_executions uuid[], excluded_reviews text[], wanted_limit integer)
RETURNS TABLE(org_id uuid, execution_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT DISTINCT e.org_id,e.id FROM malm.trial_actions t JOIN malm.executions e ON e.org_id=t.org_id AND e.id=t.execution_id JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=t.request_id JOIN malm.attempts a ON a.org_id=t.org_id AND a.execution_id=t.execution_id AND a.trial_id=t.trial_id AND a.attempt=t.attempt AND a.request_id=t.request_id WHERE (a.controller_id=wanted_controller OR NOT malm.controller_lock_held(a.controller_id)) AND e.id <> ALL(excluded_executions) AND (e.id::text||':'||t.trial_id) <> ALL(excluded_reviews) AND a.released_at IS NOT NULL AND t.native_checkpoint=a.checkpoint AND r.id=e.current_request_id AND r.kind IN ('submit','rerun') AND t.automatic_action IS NULL AND t.state='queued' ORDER BY e.org_id,e.id LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION malm.pending_controller_reports(wanted_controller uuid, wanted_limit integer)
RETURNS TABLE(org_id uuid, execution_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT e.org_id,e.id FROM malm.executions e JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id LEFT JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id WHERE jsonb_typeof(e.selection->'manifest')='object' AND NOT EXISTS(SELECT 1 FROM malm.trial_actions t WHERE t.org_id=e.org_id AND t.execution_id=e.id AND (t.automatic_action IS NOT NULL OR (t.request_id=e.current_request_id AND t.state IN ('queued','requested')))) AND ((s.action IS NOT NULL AND s.action->'scope'->>'request_id'=e.current_request_id::text AND (s.action->'scope'->>'controller_id'=wanted_controller::text OR NOT malm.controller_lock_held((s.action->'scope'->>'controller_id')::uuid)) AND s.action->>'state'='finished' AND s.action->>'phase' IN ('trials','saved','preparation')) OR ((s.action IS NULL OR s.action->'scope'->>'request_id'<>e.current_request_id::text) AND ((s.preparation IS NULL AND e.cancel_requested_at IS NOT NULL) OR r.kind='rerun'))) AND e.status IN ('completed','failed','cancelled','unknown','finalizing','stopping') AND NOT malm.report_attempts_held(e.org_id,e.id) ORDER BY e.updated_at,e.id LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;
--> statement-breakpoint
ALTER TABLE "malm"."trial_actions" DROP COLUMN "reviewer";--> statement-breakpoint
ALTER TABLE "malm"."analyses" DROP COLUMN "reviewer";--> statement-breakpoint
ALTER TABLE "malm"."analyses" DROP CONSTRAINT "analyses_status_check";--> statement-breakpoint
ALTER TABLE "malm"."analyses" ADD CONSTRAINT "analyses_status_check" CHECK (status IN ('queued', 'preparing', 'running', 'completed', 'error', 'cancelled'));
--> statement-breakpoint
DROP FUNCTION malm.pending_controller_cleanup_executions(uuid, integer);--> statement-breakpoint
ALTER TABLE "malm"."execution_states" DROP COLUMN "prepared_image";
