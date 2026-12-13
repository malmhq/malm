ALTER TABLE "malm"."attempts" DROP CONSTRAINT "attempts_controller_owner_check";--> statement-breakpoint
DROP INDEX "malm"."attempts_lease";--> statement-breakpoint
ALTER TABLE "malm"."attempts" DROP COLUMN "lease_expires_at";--> statement-breakpoint
ALTER TABLE "malm"."analyses" DROP COLUMN "lease_expires_at";--> statement-breakpoint
ALTER TABLE "malm"."attempts" ADD CONSTRAINT "attempts_controller_owner_check" CHECK ("malm"."attempts"."controller_id" IS NULL OR "malm"."attempts"."controller_epoch" > 0);
--> statement-breakpoint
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
--> statement-breakpoint
-- Parent actions no longer carry a lease; strip it from stored actions so they still parse.
UPDATE "malm"."execution_states" SET "action" = "action" - 'lease_expires_at' WHERE "action" ? 'lease_expires_at';--> statement-breakpoint
UPDATE "malm"."trial_actions" SET "automatic_action" = "automatic_action" - 'lease_expires_at' WHERE "automatic_action" ? 'lease_expires_at';--> statement-breakpoint
-- Stop proofs are gone: cleanup stops sandboxes by label and waits for no proof. Strip them from stored state so it still parses.
UPDATE "malm"."attempts" SET "capture" = "capture" - 'stop_proof' WHERE "capture" ? 'stop_proof';--> statement-breakpoint
UPDATE "malm"."attempts" SET "failure" = "failure" - 'proof' WHERE "failure"->>'protocol' = 'controller_interrupted_runtime_v1';--> statement-breakpoint
UPDATE "malm"."execution_states" SET "result_head" = "result_head" - 'stop_proof' WHERE "result_head" ? 'stop_proof';--> statement-breakpoint
UPDATE "malm"."execution_states" SET "action" = "action" - 'stop_proof' WHERE "action" ? 'stop_proof';--> statement-breakpoint
UPDATE "malm"."trial_actions" SET "reviewer" = "reviewer" - 'stop_proof' WHERE "reviewer" ? 'stop_proof';--> statement-breakpoint
UPDATE "malm"."analyses" SET "reviewer" = "reviewer" - 'stop_proof' WHERE "reviewer" ? 'stop_proof';
