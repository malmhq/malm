ALTER TABLE "malm"."attempts" DROP CONSTRAINT "attempts_controller_epoch_check";--> statement-breakpoint
ALTER TABLE "malm"."attempts" DROP CONSTRAINT "attempts_controller_owner_check";--> statement-breakpoint
DROP INDEX "malm"."attempts_lease";--> statement-breakpoint
ALTER TABLE "malm"."attempts" DROP COLUMN "controller_epoch";--> statement-breakpoint
ALTER TABLE "malm"."attempts" DROP COLUMN "lease_expires_at";--> statement-breakpoint
ALTER TABLE "malm"."analyses" DROP COLUMN "lease_expires_at";--> statement-breakpoint
DROP FUNCTION malm.controller_held_attempts(uuid);--> statement-breakpoint
DROP FUNCTION malm.pending_controller_expired_executions(integer);--> statement-breakpoint
-- A job's mark is stale when its controller no longer holds the session advisory lock
-- `malm-controller:<id>` that every controller takes for its whole life.
CREATE FUNCTION malm.pending_controller_stale_attempts(wanted_limit integer)
RETURNS TABLE(org_id uuid, execution_id uuid, trial_id text, attempt integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT a.org_id,a.execution_id,a.trial_id,a.attempt FROM malm.attempts a WHERE a.controller_id IS NOT NULL AND a.released_at IS NULL AND a.status NOT IN ('completed','failed','cancelled') AND NOT EXISTS (SELECT 1 FROM pg_locks l WHERE l.locktype='advisory' AND l.objsubid=1 AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('malm-controller:' || a.controller_id::text, 0)) ORDER BY a.org_id,a.execution_id,a.trial_id,a.attempt LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;--> statement-breakpoint
ALTER FUNCTION malm.pending_controller_stale_attempts(integer) OWNER TO malm_discovery;--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.pending_controller_stale_attempts(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.pending_controller_stale_attempts(integer) TO malm_controller;
