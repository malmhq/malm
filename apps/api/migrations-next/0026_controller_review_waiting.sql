-- Age of the oldest automatic review waiting to start, across organizations;
-- only the aggregate leaves this function. Mirrors pending_controller_reviews.
CREATE FUNCTION malm.controller_review_waiting()
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT coalesce(floor(extract(epoch FROM now() - min(t.created_at))),0)::int FROM malm.trial_actions t JOIN malm.executions e ON e.org_id=t.org_id AND e.id=t.execution_id JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=t.request_id JOIN malm.attempts a ON a.org_id=t.org_id AND a.execution_id=t.execution_id AND a.trial_id=t.trial_id AND a.attempt=t.attempt AND a.request_id=t.request_id WHERE a.released_at IS NOT NULL AND t.native_checkpoint=a.checkpoint AND r.id=e.current_request_id AND r.kind IN ('submit','rerun') AND t.automatic_action IS NULL AND t.state='queued' $$;
--> statement-breakpoint
ALTER FUNCTION malm.controller_review_waiting() OWNER TO malm_discovery;
--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.controller_review_waiting() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.controller_review_waiting() TO malm_controller;
