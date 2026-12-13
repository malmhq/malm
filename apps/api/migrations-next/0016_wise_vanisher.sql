ALTER TABLE "malm"."model_price_syncs" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."model_prices" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY "model_grants_controller" ON "malm"."model_grants" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_grants" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_price_syncs" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_prices" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_tenant" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_gateway" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_gateway_insert" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_gateway_update" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_calls" CASCADE;--> statement-breakpoint
ALTER TABLE "malm"."sandbox_selections" ALTER COLUMN "provider" SET DEFAULT 'docker';--> statement-breakpoint
DROP POLICY "organizations_gateway" ON "malm"."organizations" CASCADE;--> statement-breakpoint
DROP POLICY "organizations_gateway_lock" ON "malm"."organizations" CASCADE;--> statement-breakpoint
DROP POLICY "executions_gateway" ON "malm"."executions" CASCADE;--> statement-breakpoint
DROP POLICY "executions_gateway_update" ON "malm"."executions" CASCADE;--> statement-breakpoint
DROP POLICY "execution_requests_gateway" ON "malm"."execution_requests" CASCADE;--> statement-breakpoint
DROP POLICY "execution_states_gateway" ON "malm"."execution_states" CASCADE;--> statement-breakpoint
DROP POLICY "attempts_gateway" ON "malm"."attempts" CASCADE;--> statement-breakpoint
DROP POLICY "attempts_gateway_update" ON "malm"."attempts" CASCADE;--> statement-breakpoint
DROP POLICY "trial_actions_gateway_select" ON "malm"."trial_actions" CASCADE;--> statement-breakpoint
DROP POLICY "trial_actions_gateway_update" ON "malm"."trial_actions" CASCADE;--> statement-breakpoint
DROP POLICY "analyses_gateway" ON "malm"."analyses" CASCADE;--> statement-breakpoint
DROP POLICY "analyses_gateway_update" ON "malm"."analyses" CASCADE;--> statement-breakpoint
DROP FUNCTION IF EXISTS malm.resolve_model_grant(text);--> statement-breakpoint
DROP OWNED BY malm_gateway;--> statement-breakpoint
DROP ROLE IF EXISTS malm_gateway;
